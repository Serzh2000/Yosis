import { t } from '../../shared/i18n';
import { SAYLINX_JTAG_ID, SAYLINX_RBF_BYTES } from '../../shared/saylinx-programming';
import {
  dataWriteCommands,
  decodeRegister,
  registerReadCommand,
  registerReadLength,
  tmsCommands,
  type JtagTransport,
  type ProgrammingProgress,
} from './gowin-jtag';

const STATUS_BITS = 603;
const CONF_DONE_BIT = 226;

/** Cyclone IV E SRAM sequence, from the Altera SVF sequence documented in
 * openFPGALoader src/altera.cpp (programMem). RBF bytes are sent LSB first. */
export class SaylinxJtag {
  private busy = false;
  constructor(private transport: JtagTransport) {}

  private async reset(hold = false) {
    await this.transport.write(tmsCommands(hold ? [1, 1, 1, 1, 1, 1] : [1, 1, 1, 1, 1, 1, 0]));
  }

  private async shiftInstruction(opcode: 0x02 | 0x04 | 0x03 | 0x3ff) {
    // Idle → Shift-IR, 9 bits with TMS low, last bit exits, then Pause-IR → Update-IR → Idle.
    await this.transport.write(
      Uint8Array.of(
        ...tmsCommands([1, 1, 0, 0]),
        0x19,
        0,
        0,
        opcode & 0xff,
        0x1b,
        0,
        (opcode >>> 8) & 1,
        ...tmsCommands([1], (opcode >>> 9) & 1),
        ...tmsCommands([0, 1, 1, 0]),
      ),
    );
  }

  private async runIdle(cycles: number, signal?: AbortSignal) {
    const bytes = cycles >>> 3;
    for (let remaining = bytes; remaining > 0;) {
      signal?.throwIfAborted();
      const chunk = Math.min(509, remaining);
      const command = new Uint8Array(chunk + 3);
      command.set([0x19, (chunk - 1) & 255, (chunk - 1) >>> 8]);
      await this.transport.write(command);
      remaining -= chunk;
    }
    signal?.throwIfAborted();
    if (cycles & 7) await this.transport.write(tmsCommands(new Array(cycles & 7).fill(0)));
  }

  private async identify(signal?: AbortSignal) {
    await this.reset();
    signal?.throwIfAborted();
    // TAP reset selects IDCODE. Shift two words to reject additional devices.
    await this.transport.write(registerReadCommand(64));
    const raw = decodeRegister(await this.transport.readExact(9), 64);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const id = view.getUint32(0, true);
    if (id !== SAYLINX_JTAG_ID || view.getUint32(4, true) !== 0xffffffff)
      throw new Error(
        t('Ожидается одна FPGA с JTAG ID 0x020F10DD. Получено 0x{id}.', {
          id: id.toString(16).toUpperCase().padStart(8, '0'),
        }),
      );
    return id;
  }

  async probe() {
    if (this.busy) throw new Error(t('Операция JTAG уже выполняется.'));
    this.busy = true;
    try {
      return await this.identify();
    } finally {
      this.busy = false;
    }
  }

  async program(
    rbf: Uint8Array,
    progress: (value: ProgrammingProgress) => void = () => {},
    signal?: AbortSignal,
  ) {
    if (this.busy) throw new Error(t('Операция JTAG уже выполняется.'));
    if (rbf.length !== SAYLINX_RBF_BYTES)
      throw new Error(t('Quartus вернул битстрим неожиданного размера.'));
    this.busy = true;
    let touched = false;
    let identified = false;
    try {
      progress({ stage: t('Проверка FPGA'), percent: 0 });
      signal?.throwIfAborted();
      touched = true;
      await this.identify(signal);
      identified = true;
      signal?.throwIfAborted();
      await this.shiftInstruction(0x02);
      await this.runIdle(12_000, signal);
      const deadline = Date.now() + 180_000;
      let sent = 0;
      let reported = -1;
      for (const command of dataWriteCommands(rbf)) {
        signal?.throwIfAborted();
        if (Date.now() >= deadline)
          throw new Error(t('Передача битстрима превысила три минуты. Переподключите плату.'));
        await this.transport.write(command);
        if (command[0] === 0x19) sent += command.length - 3;
        const percent = Math.min(97, 3 + Math.floor((sent / rbf.length) * 94));
        if (percent !== reported) {
          progress({ stage: t('Передача битстрима'), percent });
          reported = percent;
        }
      }
      signal?.throwIfAborted();
      progress({ stage: t('Проверка результата'), percent: 98 });
      signal?.throwIfAborted();
      await this.shiftInstruction(0x04);
      await this.runIdle(50, signal);
      signal?.throwIfAborted();
      await this.transport.write(registerReadCommand(STATUS_BITS, 0));
      const status = decodeRegister(
        await this.transport.readExact(registerReadLength(STATUS_BITS)),
        STATUS_BITS,
      );
      signal?.throwIfAborted();
      if (!(status[CONF_DONE_BIT >>> 3] & (1 << (CONF_DONE_BIT & 7))))
        throw new Error(t('Cyclone IV не подтвердила загрузку (CONF_DONE).'));
      await this.shiftInstruction(0x03);
      await this.runIdle(49_152 + 512, signal);
      signal?.throwIfAborted();
      await this.shiftInstruction(0x3ff);
      await this.runIdle(12_000, signal);
      signal?.throwIfAborted();
      touched = false;
      progress({ stage: t('Загрузка завершена'), percent: 100 });
    } finally {
      if (touched && (identified || signal?.aborted))
        await this.reset(signal?.aborted).catch(() => {});
      this.busy = false;
    }
  }
}
