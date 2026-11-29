import { t } from '../../shared/i18n';
import type { JtagTransport } from './gowin-jtag';
import type { UsbControlSetup, WebUsbDevice } from './ftdi-webusb';

/** Altera USB-Blaster (FT245 + CPLD). On Windows the device must use the WinUSB driver. */
export const USB_BLASTER_FILTER = { vendorId: 0x09fb, productId: 0x6001 } as const;

// Pin byte (bit-bang mode). Shift mode: bit 7 set, bit 6 = read, bits 0-5 = byte count.
const TCK = 0x01;
const TMS = 0x02;
const NCE = 0x04;
const NCS = 0x08;
const TDI = 0x10;
const OE = 0x20;
const READ = 0x40;
const SHIFT = 0x80;
const DISABLED = NCE | NCS;
const IDLE = DISABLED | OE;
const MAX_SHIFT = 63;
const MAX_OUT = 4096;
const FTDI_RESET = 0x00;
const FTDI_SET_LATENCY = 0x09;

const openingDevices = new WeakSet<WebUsbDevice>();

type Step = { packet: Uint8Array; read: number; decode?: (bytes: Uint8Array) => number[] };

function clock(tms: number, tdi: number, read: boolean) {
  const pins = IDLE | (tms ? TMS : 0) | (tdi ? TDI : 0);
  return [pins, pins | TCK | (read ? READ : 0)];
}

/** Translate the MPSSE subset emitted by the Cyclone IV and Gowin sequencers.
 * USB-Blaster shifts LSB first, like MPSSE. TDO is sampled on the byte that raises TCK,
 * where it is stable from the previous falling edge. Reads return the MPSSE layout:
 * the first bit sampled ends up at bit (8 - count). */
export function translate(source: Uint8Array, packetSize = 64): Step[] {
  if (!source.length || source.length > 1024 * 1024)
    throw new Error(t('Некорректный размер команды JTAG.'));
  const steps: Step[] = [];
  let offset = 0;
  const need = (count: number) => {
    if (offset + count > source.length) throw new Error(t('Неполная команда JTAG.'));
  };
  const packBits = (bytes: Uint8Array, count: number) => [
    ([...bytes].reduce((acc, value, index) => acc | ((value & 1) << index), 0) << (8 - count)) &
      255,
  ];
  while (offset < source.length) {
    const opcode = source[offset++];
    if (opcode === 0x87) continue;
    if (opcode === 0x19 || opcode === 0x39) {
      need(2);
      const count = source[offset++] + (source[offset++] << 8) + 1;
      need(count);
      const reading = opcode === 0x39;
      steps.push({ packet: Uint8Array.of(IDLE), read: 0 }); // TMS and TCK low before shifting.
      const shiftSize = Math.min(MAX_SHIFT, packetSize - 1);
      for (let byte = 0; byte < count; byte += shiftSize) {
        const chunk = source.subarray(offset + byte, offset + Math.min(byte + shiftSize, count));
        steps.push({
          packet: Uint8Array.of(SHIFT | (reading ? READ : 0) | chunk.length, ...chunk),
          read: reading ? chunk.length : 0,
          decode: (bytes) => Array.from(bytes),
        });
      }
      offset += count;
    } else if (opcode === 0x1b || opcode === 0x3b) {
      need(2);
      const count = source[offset++] + 1;
      const value = source[offset++];
      if (count > 8) throw new Error(t('Некорректное число битов JTAG.'));
      const reading = opcode === 0x3b;
      const packet: number[] = [];
      for (let bit = 0; bit < count; bit++) packet.push(...clock(0, (value >>> bit) & 1, reading));
      steps.push({
        packet: Uint8Array.from(packet),
        read: reading ? count : 0,
        decode: (bytes) => packBits(bytes, count),
      });
    } else if (opcode === 0x4b || opcode === 0x6b) {
      need(2);
      const count = source[offset++] + 1;
      const value = source[offset++];
      if (count > 7) throw new Error(t('Некорректное число тактов TMS.'));
      const reading = opcode === 0x6b;
      const packet: number[] = [];
      for (let bit = 0; bit < count; bit++)
        packet.push(...clock((value >>> bit) & 1, (value >>> 7) & 1, reading));
      steps.push({
        packet: Uint8Array.from(packet),
        read: reading ? count : 0,
        decode: (bytes) => packBits(bytes, count),
      });
    } else
      throw new Error(
        t('Неподдерживаемая команда JTAG 0x{opcode}.', { opcode: opcode.toString(16) }),
      );
  }
  return steps;
}

export function discoverUsbBlaster(device: WebUsbDevice) {
  if (
    device.vendorId !== USB_BLASTER_FILTER.vendorId ||
    device.productId !== USB_BLASTER_FILTER.productId
  )
    throw new Error(t('Нужен адаптер USB-Blaster (09FB:6001).'));
  const found: {
    configuration: number;
    alternate: number;
    input: number;
    output: number;
    packetSize: number;
    outPacketSize: number;
  }[] = [];
  for (const config of device.configurations)
    for (const intf of config.interfaces.filter((item) => item.interfaceNumber === 0))
      for (const alt of intf.alternates) {
        const bulk = alt.endpoints.filter((ep) => ep.type === 'bulk');
        const input = bulk.filter((ep) => ep.direction === 'in');
        const output = bulk.filter((ep) => ep.direction === 'out');
        if (
          input.length === 1 &&
          output.length === 1 &&
          bulk.length === alt.endpoints.length &&
          input[0].packetSize >= 3 &&
          output[0].packetSize >= 2
        )
          found.push({
            configuration: config.configurationValue,
            alternate: alt.alternateSetting,
            input: input[0].endpointNumber,
            output: output[0].endpointNumber,
            packetSize: input[0].packetSize,
            outPacketSize: output[0].packetSize,
          });
      }
  if (found.length !== 1)
    throw new Error(
      t('Не найден интерфейс USB-Blaster. Проверьте, что для него установлен драйвер WinUSB.'),
    );
  return found[0];
}

export class UsbBlasterWebUsbTransport implements JtagTransport {
  private endpoints;
  private owned = false;
  private claimed = false;
  private verified = false;
  private failed = false;
  private timedOut = false;
  private busy = false;
  private used = false;
  private pending = new Uint8Array(0);
  private inbox: number[] = [];
  private timeoutMs: number;

  constructor(
    readonly device: WebUsbDevice,
    options: { timeoutMs?: number } = {},
  ) {
    this.endpoints = discoverUsbBlaster(device);
    this.timeoutMs = options.timeoutMs ?? 2000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 60_000)
      throw new Error(t('Некорректный таймаут USB-Blaster.'));
  }

  static async open(device: WebUsbDevice, options: { timeoutMs?: number } = {}) {
    const transport = new UsbBlasterWebUsbTransport(device, options);
    await transport.open();
    return transport;
  }

  private control(request: number, value: number): UsbControlSetup {
    return { requestType: 'vendor', recipient: 'device', request, value, index: 0 };
  }

  private async open() {
    if (this.used || this.device.opened || openingDevices.has(this.device))
      throw new Error(t('USB-сессия уже открыта. Выберите плату заново.'));
    this.used = true;
    this.busy = true;
    let probing = false;
    try {
      const opening = this.device.open();
      openingDevices.add(this.device);
      try {
        await this.timed(opening, t('открытие'));
      } catch (cause) {
        void opening
          .then(() => this.device.close())
          .catch(() => {})
          .finally(() => openingDevices.delete(this.device));
        throw cause;
      }
      openingDevices.delete(this.device);
      this.owned = true;
      if (this.device.configuration?.configurationValue !== this.endpoints.configuration)
        await this.timed(
          this.device.selectConfiguration(this.endpoints.configuration),
          t('конфигурация'),
        );
      await this.timed(this.device.claimInterface(0), t('захват USB-Blaster'));
      this.claimed = true;
      const active =
        this.device.configuration?.interfaces.find((item) => item.interfaceNumber === 0)?.alternate
          ?.alternateSetting ?? 0;
      if (active !== this.endpoints.alternate)
        await this.timed(
          this.device.selectAlternateInterface(0, this.endpoints.alternate),
          t('настройка интерфейса'),
        );
      // Best effort: purge buffers and shorten the FT245 latency timer. Clones may refuse these.
      for (const [request, value] of [
        [FTDI_RESET, 0],
        [FTDI_RESET, 1],
        [FTDI_RESET, 2],
        [FTDI_SET_LATENCY, 2],
      ])
        await this.timed(
          Promise.resolve().then(() =>
            this.device.controlTransferOut(this.control(request, value)),
          ),
          'ftdi',
        ).catch((cause: unknown) => {
          if (this.failed) throw cause;
        });
      probing = true;
      await this.send(Uint8Array.of(IDLE | TMS, IDLE | TMS | READ));
      const probe = await this.receiveExact(1);
      if (probe.length !== 1) throw new Error(t('Адаптер не ответил как USB-Blaster.'));
      this.verified = true;
    } catch (cause) {
      this.failed = true;
      await this.cleanup(probing);
      throw cause;
    } finally {
      this.busy = false;
    }
  }

  private begin() {
    if (!this.verified || this.failed)
      throw new Error(t('Сессия USB-Blaster недоступна. Переподключите плату.'));
    if (this.busy) throw new Error(t('Операция USB-Blaster уже выполняется.'));
    this.busy = true;
  }

  async write(source: Uint8Array) {
    const packetSize = this.endpoints.outPacketSize;
    const steps = translate(source, packetSize); // Validate before touching JTAG.
    this.begin();
    try {
      const response: number[] = [];
      let batch: Uint8Array[] = [];
      let size = 0;
      const flush = async () => {
        if (!size) return;
        const joined = new Uint8Array(size);
        let at = 0;
        for (const part of batch) {
          joined.set(part, at);
          at += part.length;
        }
        batch = [];
        size = 0;
        await this.send(joined);
      };
      for (const step of steps) {
        if (
          size + step.packet.length > MAX_OUT ||
          ((step.packet[0] & SHIFT) !== 0 && (size % packetSize) + step.packet.length > packetSize)
        )
          await flush();
        batch.push(step.packet);
        size += step.packet.length;
        if (step.read) {
          await flush();
          response.push(...step.decode!(await this.receiveExact(step.read)));
        }
      }
      await flush();
      if (this.pending.length + response.length > 1024 * 1024)
        throw new Error(t('Слишком большой ответ USB-Blaster.'));
      const combined = new Uint8Array(this.pending.length + response.length);
      combined.set(this.pending);
      combined.set(response, this.pending.length);
      this.pending = combined;
    } catch (cause) {
      this.failed = true;
      throw cause;
    } finally {
      this.busy = false;
    }
  }

  async readExact(length: number): Promise<Uint8Array> {
    if (!Number.isInteger(length) || length < 1 || length > 1024 * 1024)
      throw new Error(t('Некорректный размер ответа JTAG.'));
    this.begin();
    try {
      if (this.pending.length < length) throw new Error(t('Неполный ответ JTAG.'));
      const result = this.pending.slice(0, length);
      this.pending = this.pending.slice(length);
      return result;
    } catch (cause) {
      this.failed = true;
      throw cause;
    } finally {
      this.busy = false;
    }
  }

  private async send(data: Uint8Array) {
    const result = await this.timed(
      this.device.transferOut(this.endpoints.output, new Uint8Array(data)),
      t('передача'),
    );
    if (result.status !== 'ok' || result.bytesWritten !== data.length)
      throw new Error(t('Неполная передача USB-Blaster. Повтор команды запрещён.'));
  }

  /** Every IN packet starts with two FT245 modem-status bytes. */
  private async receiveExact(length: number) {
    const deadline = Date.now() + this.timeoutMs;
    while (this.inbox.length < length) {
      if (Date.now() >= deadline) throw new Error(t('Истекло время чтения USB-Blaster.'));
      const result = await this.timed(
        this.device.transferIn(this.endpoints.input, this.endpoints.packetSize),
        t('чтение'),
      );
      if (result.status !== 'ok' || !result.data || result.data.byteLength < 2)
        throw new Error(t('Повреждённый ответ USB-Blaster.'));
      const bytes = new Uint8Array(
        result.data.buffer,
        result.data.byteOffset,
        result.data.byteLength,
      );
      for (let i = 2; i < bytes.length; i++) this.inbox.push(bytes[i]);
    }
    if (this.inbox.length > length) throw new Error(t('Неожиданная длина ответа USB-Blaster.'));
    return Uint8Array.from(this.inbox.splice(0, length));
  }

  private async timed<T>(promise: Promise<T>, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            this.failed = true;
            this.timedOut = true;
            reject(
              new Error(
                t('Нет ответа USB-Blaster: {label}. Переподключите USB; повтор команды запрещён.', {
                  label,
                }),
              ),
            );
          }, this.timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async cleanup(idle = true) {
    const warnings: string[] = [];
    if (this.owned) openingDevices.add(this.device);
    if (this.claimed && idle && !this.timedOut) {
      try {
        await this.send(Uint8Array.of(DISABLED | TMS));
      } catch (cause) {
        warnings.push(String(cause));
      }
    }
    if (this.claimed) {
      try {
        await this.timed(this.device.releaseInterface(0), t('освобождение'));
      } catch (cause) {
        warnings.push(String(cause));
      }
    }
    if (this.owned) {
      try {
        const closing = Promise.resolve()
          .then(() => this.device.close())
          .finally(() => openingDevices.delete(this.device));
        await this.timed(closing, t('закрытие'));
      } catch (cause) {
        warnings.push(String(cause));
      }
    }
    this.claimed = false;
    this.owned = false;
    this.verified = false;
    this.pending = new Uint8Array(0);
    this.inbox = [];
    return warnings;
  }

  async close() {
    if (this.busy) throw new Error(t('Дождитесь окончания операции USB-Blaster.'));
    this.verified = false;
    return this.cleanup();
  }
}
