import test from 'node:test';
import assert from 'node:assert/strict';
import { SAYLINX_JTAG_ID, SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import {
  registerReadCommand,
  registerReadLength,
  decodeRegister,
  tmsCommands,
} from '../src/lib/gowin-jtag';
import { SaylinxJtag } from '../src/lib/saylinx-jtag';
import { UsbBlasterWebUsbTransport, translate } from '../src/lib/usbblaster-webusb';
import type { UsbControlSetup, WebUsbDevice } from '../src/lib/ftdi-webusb';

const NEXT: Record<string, [string, string]> = {
  reset: ['idle', 'reset'],
  idle: ['idle', 'select-dr'],
  'select-dr': ['capture-dr', 'select-ir'],
  'capture-dr': ['shift-dr', 'exit1-dr'],
  'shift-dr': ['shift-dr', 'exit1-dr'],
  'exit1-dr': ['pause-dr', 'update-dr'],
  'pause-dr': ['pause-dr', 'exit2-dr'],
  'exit2-dr': ['shift-dr', 'update-dr'],
  'update-dr': ['idle', 'select-dr'],
  'select-ir': ['capture-ir', 'reset'],
  'capture-ir': ['shift-ir', 'exit1-ir'],
  'shift-ir': ['shift-ir', 'exit1-ir'],
  'exit1-ir': ['pause-ir', 'update-ir'],
  'pause-ir': ['pause-ir', 'exit2-ir'],
  'exit2-ir': ['shift-ir', 'update-ir'],
  'update-ir': ['idle', 'select-dr'],
};

/** Independent USB-Blaster byte parser plus a Cyclone IV TAP with 10-bit IR. */
class BlasterDevice implements WebUsbDevice {
  vendorId = 0x09fb;
  productId = 0x6001;
  opened = false;
  configuration = null as WebUsbDevice['configuration'];
  configurations = [
    {
      configurationValue: 1,
      interfaces: [
        {
          interfaceNumber: 0,
          alternate: undefined as never,
          alternates: [
            {
              alternateSetting: 0,
              interfaceClass: 0xff,
              endpoints: [
                { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 64 },
                { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: 64 },
              ],
            },
          ],
        },
      ],
    },
  ] as const;
  conf_done = true;
  programmed: number[] = [];
  statusBits = 0;
  outputEnabled = false;
  disabledBytes = 0;
  private queue: number[] = [];
  private shiftLeft = 0;
  private shiftRead = false;
  private tms = 0;
  private tck = 0;
  private pin = 0;
  private state = 'reset';
  private ir = 0x006;
  private irShift: number[] = [];
  private dr: number[] = [];

  async open() {
    this.opened = true;
  }
  async close() {
    this.opened = false;
  }
  async selectConfiguration() {}
  async claimInterface() {}
  async releaseInterface() {}
  async selectAlternateInterface() {}
  async controlTransferIn() {
    return { status: 'ok' as const };
  }
  async controlTransferOut(_setup: UsbControlSetup) {
    return { status: 'ok' as const, bytesWritten: 0 };
  }
  async transferIn(_endpoint: number, length: number) {
    assert.equal(length, 64);
    const data = [0x31, 0x60, ...this.queue.splice(0, 62)];
    return { status: 'ok' as const, data: new DataView(Uint8Array.from(data).buffer) };
  }
  async transferOut(endpoint: number, data: Uint8Array) {
    assert.equal(endpoint, 2);
    for (const byte of data) this.byte(byte);
    return { status: 'ok' as const, bytesWritten: data.length };
  }

  private fall() {
    if (this.state === 'shift-dr') this.pin = this.dr[0] ?? 0;
    else if (this.state === 'shift-ir') this.pin = this.irShift[0] ?? 0;
    else this.pin = 0;
  }
  private rise(tms: number, tdi: number) {
    const sample = this.pin;
    if (this.state === 'shift-dr') {
      if (this.ir === 0x02) this.programmed.push(tdi);
      if (this.ir === 0x04) this.statusBits++;
      this.dr.shift();
      this.dr.push(tdi);
    } else if (this.state === 'shift-ir') {
      this.irShift.shift();
      this.irShift.push(tdi);
    }
    this.state = NEXT[this.state][tms];
    if (this.state === 'reset') this.ir = 0x006;
    if (this.state === 'capture-ir') this.irShift = Array(10).fill(0);
    if (this.state === 'update-ir') this.ir = this.irShift.reduce((a, bit, i) => a | (bit << i), 0);
    if (this.state === 'capture-dr') {
      if (this.ir === 0x006)
        this.dr = Array.from({ length: 32 }, (_, i) => (SAYLINX_JTAG_ID >>> i) & 1);
      else if (this.ir === 0x04) {
        this.dr = Array(603).fill(0);
        this.dr[163] = this.conf_done ? 0 : 1;
        this.dr[226] = this.conf_done ? 1 : 0;
      } else this.dr = [0];
    }
    return sample;
  }
  private byte(value: number) {
    if (this.shiftLeft > 0) {
      let out = 0;
      for (let bit = 0; bit < 8; bit++) {
        this.fall();
        out |= this.rise(this.tms, (value >>> bit) & 1) << bit;
      }
      this.fall();
      if (this.shiftRead) this.queue.push(out);
      this.shiftLeft--;
      this.tck = 0;
      return;
    }
    if (value & 0x80) {
      assert.ok(this.outputEnabled);
      this.shiftLeft = value & 63;
      this.shiftRead = !!(value & 0x40);
      return;
    }
    this.outputEnabled = !!(value & 0x20);
    if (!this.outputEnabled) {
      this.disabledBytes++;
      return;
    }
    const tck = value & 1;
    this.tms = (value >>> 1) & 1;
    if (tck && !this.tck) this.rise(this.tms, (value >>> 4) & 1);
    else if (!tck && this.tck) this.fall();
    this.tck = tck;
    if (value & 0x40) this.queue.push(this.pin);
  }
}

test('MPSSE reads keep the first sampled bit at bit 8 - count', () => {
  const steps = translate(Uint8Array.of(0x3b, 2, 0, 0x6b, 0, 0x83));
  assert.deepEqual(
    steps.map((step) => step.read),
    [3, 1],
  );
  assert.deepEqual(steps[0].decode!(Uint8Array.of(1, 0, 1)), [0xa0]);
  assert.deepEqual(steps[1].decode!(Uint8Array.of(1)), [0x80]);
  assert.throws(() => translate(Uint8Array.of(0x19, 3, 0, 1)), /Неполная/);
  assert.throws(() => translate(Uint8Array.of(0x81)), /Неподдерживаемая/);
});

test('USB-Blaster reads the JTAG ID through bit-bang and shift modes', async () => {
  const device = new BlasterDevice();
  const transport = await UsbBlasterWebUsbTransport.open(device);
  await transport.write(tmsCommands([1, 1, 1, 1, 1, 1, 0]));
  await transport.write(registerReadCommand(64));
  const raw = decodeRegister(await transport.readExact(9), 64);
  const view = new DataView(raw.buffer);
  assert.equal(view.getUint32(0, true), SAYLINX_JTAG_ID);
  assert.equal(view.getUint32(4, true), 0xffffffff);
  assert.equal(device.disabledBytes, 0);
  assert.deepEqual(await transport.close(), []);
  assert.equal(device.disabledBytes, 1);
  assert.equal(device.outputEnabled, false);
  assert.equal(device.opened, false);
});

test('USB-Blaster close reports a stalled or short output disable and releases the interface', async () => {
  for (const status of ['stall', 'ok'] as const) {
    const device = new BlasterDevice();
    const transport = await UsbBlasterWebUsbTransport.open(device);
    let released = false;
    device.releaseInterface = async () => {
      released = true;
    };
    const usb: WebUsbDevice = device;
    usb.transferOut = async () => ({ status, bytesWritten: 0 });
    assert.equal((await transport.close()).length, 1);
    assert.equal(released, true);
    assert.equal(device.opened, false);
  }
});

test('shift commands fit their USB packet when a clone refuses optional FTDI requests', async () => {
  for (const packetSize of [16, 32, 64]) {
    const device = new BlasterDevice();
    const usb: WebUsbDevice = device;
    const config = device.configurations[0];
    const intf = config.interfaces[0];
    const alt = intf.alternates[0];
    Object.defineProperty(usb, 'configurations', {
      value: [
        {
          ...config,
          interfaces: [
            {
              ...intf,
              alternates: [
                {
                  ...alt,
                  endpoints: [alt.endpoints[0], { ...alt.endpoints[1], packetSize }],
                },
              ],
            },
          ],
        },
      ],
    });
    let controls = 0;
    usb.controlTransferOut = async () => {
      if (++controls % 2) throw new Error('unsupported request');
      return { status: 'stall', bytesWritten: 0 };
    };
    const transferOut = device.transferOut.bind(device);
    const shifted: number[] = [];
    usb.transferOut = async (endpoint, data) => {
      const bytes = new Uint8Array(data as Uint8Array);
      for (let i = 0; i < bytes.length; i++) {
        if (!(bytes[i] & 0x80)) continue;
        const length = bytes[i] & 63;
        assert.ok((i % packetSize) + 1 + length <= packetSize);
        shifted.push(...bytes.slice(i + 1, i + 1 + length));
        i += length;
      }
      return transferOut(endpoint, bytes);
    };
    const transport = await UsbBlasterWebUsbTransport.open(usb);
    const bytes = Array.from({ length: 125 }, (_, i) => i);
    await transport.write(Uint8Array.of(0x19, bytes.length - 1, 0, ...bytes));
    assert.equal(controls, 4);
    assert.deepEqual(shifted, bytes);
    await transport.close();
  }
});

test('SaylinxJtag programs the exact RBF bits through the USB-Blaster', async () => {
  const device = new BlasterDevice();
  const transport = await UsbBlasterWebUsbTransport.open(device);
  const image = Uint8Array.from({ length: SAYLINX_RBF_BYTES }, (_, i) => (i * 37 + 11) & 255);
  await new SaylinxJtag(transport).program(image);
  assert.equal(device.statusBits, 603);
  assert.equal(device.programmed.length, image.length * 8);
  for (let i = 0; i < image.length; i++) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit++) byte |= device.programmed[i * 8 + bit] << bit;
    assert.equal(byte, image[i], `byte ${i}`);
  }
  await transport.close();

  const failing = new BlasterDevice();
  failing.conf_done = false;
  const next = await UsbBlasterWebUsbTransport.open(failing);
  await assert.rejects(() => new SaylinxJtag(next).program(image), /CONF_DONE/);
  assert.equal(failing.statusBits, 603);
  await next.close();
});

test('USB-Blaster reads both byte-aligned and partial JTAG registers', async () => {
  const device = new BlasterDevice();
  const transport = await UsbBlasterWebUsbTransport.open(device);
  try {
    for (const width of [1, 2, 7, 8, 9, 15, 16, 17, 32, 64]) {
      await transport.write(tmsCommands([1, 1, 1, 1, 1, 1, 0]));
      await transport.write(registerReadCommand(width));
      const raw = await transport.readExact(registerReadLength(width));
      const result = decodeRegister(raw, width);
      const expected = new Uint8Array(Math.ceil(width / 8));
      for (let bit = 0; bit < width; bit++) {
        const value = bit >= 32 ? 1 : (SAYLINX_JTAG_ID >>> bit) & 1;
        expected[bit >>> 3] |= value << (bit & 7);
      }
      assert.deepEqual(result, expected, `width ${width}`);
    }
  } finally {
    await transport.close();
  }
});

test('USB-Blaster closes the device when a timed-out open resolves later', async () => {
  const device = new BlasterDevice();
  let resolveOpen!: () => void;
  const opening = new Promise<void>((resolve) => {
    resolveOpen = resolve;
  });
  device.open = async () => {
    await opening;
    device.opened = true;
  };
  await assert.rejects(UsbBlasterWebUsbTransport.open(device, { timeoutMs: 10 }), /USB-Blaster/);
  assert.equal(device.opened, false);
  await assert.rejects(UsbBlasterWebUsbTransport.open(device), /USB/);
  resolveOpen();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(device.opened, false);
  const transport = await UsbBlasterWebUsbTransport.open(device);
  await transport.close();
});

test('USB-Blaster rejects other adapters', async () => {
  const device = new BlasterDevice();
  device.productId = 0x6010;
  await assert.rejects(() => UsbBlasterWebUsbTransport.open(device), /USB-Blaster/);
});

test('USB-Blaster disables its outputs before releasing a completed failed probe', async () => {
  const device = new BlasterDevice();
  const events: string[] = [];
  const fake: WebUsbDevice = device;
  fake.transferIn = async () => ({ status: 'stall' });
  fake.releaseInterface = async () => {
    assert.equal(device.outputEnabled, false);
    events.push('released');
  };
  await assert.rejects(UsbBlasterWebUsbTransport.open(fake));
  assert.equal(device.disabledBytes, 1);
  assert.deepEqual(events, ['released']);
  assert.equal(device.opened, false);
});

test('USB-Blaster does not send another bulk packet while a timed-out probe is pending', async () => {
  const device = new BlasterDevice();
  const fake: WebUsbDevice = device;
  fake.transferIn = () => new Promise(() => {});
  await assert.rejects(UsbBlasterWebUsbTransport.open(fake, { timeoutMs: 25 }));
  assert.equal(device.disabledBytes, 0);
  assert.equal(device.opened, false);
});

test('USB-Blaster rejects a hung optional reset and waits for the USB handle to close before retry', async () => {
  const device = new BlasterDevice();
  let resolveReset!: () => void;
  let resolveClose!: () => void;
  const reset = new Promise<void>((resolve) => {
    resolveReset = resolve;
  });
  const closing = new Promise<void>((resolve) => {
    resolveClose = resolve;
  });
  const control = device.controlTransferOut.bind(device);
  let requests = 0;
  device.controlTransferOut = async (setup) => {
    if (++requests === 1) await reset;
    return control(setup);
  };
  const close = device.close.bind(device);
  device.close = async () => {
    await closing;
    await close();
  };
  const transfer = device.transferOut.bind(device);
  let bytes = 0;
  device.transferOut = async (endpoint, data) => {
    bytes += data.length;
    return transfer(endpoint, data);
  };
  await assert.rejects(
    UsbBlasterWebUsbTransport.open(device, { timeoutMs: 15 }),
    /Нет ответа USB-Blaster/,
  );
  assert.equal(requests, 1);
  assert.equal(bytes, 0);
  await assert.rejects(UsbBlasterWebUsbTransport.open(device), /уже открыта/);
  resolveReset();
  resolveClose();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const transport = await UsbBlasterWebUsbTransport.open(device);
  await transport.close();
});

test('USB-Blaster clones can refuse every optional setup request and still open JTAG', async () => {
  const device = new BlasterDevice();
  let requests = 0;
  device.controlTransferOut = async () => {
    requests++;
    throw new Error('Optional request stalled');
  };
  const transport = await UsbBlasterWebUsbTransport.open(device);
  try {
    assert.equal(requests, 4);
    assert.equal(await new SaylinxJtag(transport).probe(), SAYLINX_JTAG_ID);
  } finally {
    await transport.close();
  }
});

test('USB-Blaster selects a nondefault bulk alternate before transferring any bytes', async () => {
  const device = new BlasterDevice();
  const bulk = device.configurations[0].interfaces[0].alternates[0];
  const inactive = { ...bulk, endpoints: [] };
  const active = { ...bulk, alternateSetting: 2 };
  let alternate: typeof inactive | typeof active = inactive;
  const intf = {
    interfaceNumber: 0,
    get alternate() {
      return alternate;
    },
    alternates: [inactive, active],
  };
  const config = { configurationValue: 1, interfaces: [intf] };
  Object.defineProperty(device, 'configurations', { value: [config] });
  device.selectConfiguration = async () => {
    device.configuration = config;
  };
  const changes: string[] = [];
  device.claimInterface = async () => {
    changes.push('claim');
  };
  device.selectAlternateInterface = async (...args: number[]) => {
    assert.deepEqual(args, [0, 2]);
    alternate = active;
    changes.push('select');
  };
  const transferOut = device.transferOut.bind(device);
  device.transferOut = async (...args) => {
    assert.equal(intf.alternate.alternateSetting, 2);
    changes.push('transfer');
    return transferOut(...args);
  };
  const transport = await UsbBlasterWebUsbTransport.open(device);
  try {
    assert.deepEqual(changes.slice(0, 3), ['claim', 'select', 'transfer']);
  } finally {
    await transport.close();
  }
});
