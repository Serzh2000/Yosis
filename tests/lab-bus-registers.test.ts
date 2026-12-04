import assert from 'node:assert/strict';
import test from 'node:test';
import type { BusDevice, BusHost } from '../src/lib/lab/bus/base';
import { Ds1307, Lm75 } from '../src/lib/lab/bus/i2c-devices';
import { LcdI2c } from '../src/lib/lab/bus/lcd';
import { Max7219, Mcp3008, Tm1637 } from '../src/lib/lab/bus/serial-devices';
import { Ssd1306 } from '../src/lib/lab/bus/ssd1306';
import { Dht11, HcSr04 } from '../src/lib/lab/bus/sensors';
import { partById } from '../src/lib/lab/catalog';
import { createDevice, type DeviceHost } from '../src/lib/lab/devices';
import type { LabProbe } from '../src/lib/lab/engine';
import { LabRuntime, type LabLayout } from '../src/lib/lab/runtime';
import { liveOf } from '../src/components/lab/reference/live';

const host: DeviceHost = { out() {}, after: () => () => {}, cycle: () => 0, high: () => 0 };

test('HC-SR04 accepts exactly 10 us at 27 MHz and rejects shorter triggers', () => {
  for (const width of [216, 269, 270]) {
    const sensor = new HcSr04(partById.get('hc-sr04')!, {}, host);
    sensor.pinChanged(0, 1, 20);
    sensor.pinChanged(0, 0, 20 + width);
    assert.equal(sensor.measurements, width === 270 ? 1 : 0);
  }
});

test('HC-SR04 ignores an unpaired fall and closes ECHO even with a damaged saved reading', () => {
  const echo: [0 | 1, number | undefined][] = [];
  const sensor = new HcSr04(
    partById.get('hc-sr04')!,
    { distance: 'invalid' },
    {
      ...host,
      out: (_device, _pin, level, cycle) => echo.push([level, cycle]),
    },
  );
  sensor.pinChanged(0, 0, 300);
  assert.equal(sensor.measurements, 0);
  sensor.pinChanged(0, 1, 310);
  sensor.pinChanged(0, 0, 580);
  assert.deepEqual(echo, [
    [1, 580 + 200 * 27],
    [0, 580 + (200 + 50 * 58) * 27],
  ]);
  assert.equal(sensor.measurements, 1);
});

test('DHT11 uses a valid default reading when saved sensor values are damaged', () => {
  const sensor = new Dht11(partById.get('dht11')!, { temp: 'invalid', humidity: null }, host);
  sensor.pinChanged(0, 0, 0);
  sensor.pinChanged(0, 1, 486_000);
  sensor.frame(486_000, 0);
  assert.deepEqual(sensor.view.frame, [45, 0, 24, 0, 69]);
});

test('LM75 latches both temperature bytes while the environment changes during a read', () => {
  const sensor = new Lm75(partById.get('lm75')!, { temp: 25 }, host);
  sensor.begin();
  assert.equal(sensor.read(), 25);
  sensor.opts = { temp: 26.5 };
  assert.equal(sensor.read(), 0);
  assert.deepEqual([sensor.read(), sensor.read()], [26, 128]);
  sensor.opts = { temp: -0.5 };
  sensor.begin();
  assert.deepEqual([sensor.read(), sensor.read()], [255, 128]);
});

test('SSD1306 accepts a command split across I²C transactions and renders controller modes', () => {
  const layout: LabLayout = {
    parts: [{ uid: 'oled', def: 'oled-ssd1306', x: 0, y: 0, turn: 0, opts: {} }],
    wires: [
      { id: 'vcc', from: 'oled:VCC', to: 'board:3V3' },
      { id: 'gnd', from: 'oled:GND', to: 'board:GND' },
    ],
  };
  const runtime = new LabRuntime(
    { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
    { name: 'OLED', top: 'top', board: 'tangnano20k', files: [] },
    layout,
  );
  const oled = runtime.devices.get('oled') as Ssd1306;
  const write = (control: number, ...bytes: number[]) => {
    oled.begin();
    oled.write(control);
    bytes.forEach((byte) => oled.write(byte));
  };
  const pixels = () => {
    oled.frame(0, 0);
    const pixels = oled.view.pixels as Uint8Array;
    assert.deepEqual(liveOf(runtime, layout).frame.devices?.oled.pixels, Array.from(pixels));
    return pixels;
  };
  write(0x00, 0x8d);
  write(0x00, 0x14, 0xaf, 0xa5);
  assert.equal(oled.visible, true);
  assert.ok(
    pixels().every((byte) => byte === 0xff),
    'A5 lights the panel with empty RAM',
  );
  write(0x00, 0xa4);
  write(0x40, 0x01);
  assert.equal(pixels().at(-1), 0x80, 'the default scan flips both axes');
  write(0x00, 0xa1, 0xc8);
  assert.equal(pixels()[0], 0x01);
  write(0x00, 0x41);
  assert.equal(pixels()[0], 0);
  assert.equal(pixels()[7 * 128], 0x80, 'start line wraps row zero to the bottom');
  write(0x00, 0xd3, 2);
  assert.equal(pixels()[7 * 128], 0x20, 'offset and start line combine');
  write(0x00, 0xc0);
  assert.equal(pixels()[0], 0x04, 'COM remap mirrors the shifted row');
  write(0x00, 0x40, 0xd3, 0, 0xc8, 0xa7);
  assert.equal(pixels()[0], 0xfe);
  write(0x00, 0xae);
  assert.ok(pixels().every((byte) => byte === 0));
});

function inputPins(device: BusDevice) {
  let cycle = 0;
  const levels: (0 | 1)[] = device.pins.map(() => 1);
  device.probes = levels.map(
    (_, pin) =>
      ({
        get level() {
          return levels[pin];
        },
      }) as LabProbe,
  );
  device.start();
  return (pin: number, level: 0 | 1) => {
    if (levels[pin] === level) return;
    levels[pin] = level;
    device.pinChanged(pin, level, ++cycle);
  };
}

test('TM1637 takes data and acknowledges only between START and STOP', () => {
  let pulls = 0;
  const pads: BusHost = {
    ...host,
    pad: (_device, _pin, level) => {
      if (level === 0) pulls++;
    },
  };
  const chip = new Tm1637(partById.get('tm1637')!, {}, pads);
  const set = inputPins(chip);
  const writeByte = (byte: number) => {
    for (let bit = 0; bit < 8; bit++) {
      set(0, 0);
      set(1, ((byte >> bit) & 1) as 0 | 1);
      set(0, 1);
    }
    set(0, 0);
    set(1, 1);
    set(0, 1);
    set(0, 0);
  };
  const state = () => {
    chip.frame(0, 0);
    return chip.view;
  };
  writeByte(0x8f);
  assert.equal(state().on, false);
  assert.equal(pulls, 0);
  set(0, 1);
  set(1, 0); // START
  writeByte(0x8f);
  assert.equal(state().on, true);
  assert.equal(state().brightness, 7);
  assert.equal(pulls, 1);
  set(1, 0);
  set(0, 1);
  set(1, 1); // STOP
  writeByte(0x80);
  assert.equal(state().on, true);
  assert.equal(pulls, 1);
});

test('MAX7219 shifts on rising CLK even while LOAD is high', () => {
  const chip = new Max7219(partById.get('max7219')!, {}, host);
  const set = inputPins(chip);
  for (let bit = 15; bit >= 0; bit--) {
    set(1, 0);
    set(0, ((0x0c01 >> bit) & 1) as 0 | 1);
    set(1, 1);
  }
  assert.equal(chip.registers[0x0c], 0);
  set(2, 0);
  set(2, 1);
  assert.equal(chip.registers[0x0c], 1);
});

test('MCP3008 honours both polarities of its differential channel pairs', () => {
  let output: 0 | 1 = 0;
  const chip = new Mcp3008(
    partById.get('adc-mcp3008')!,
    { value: 700 },
    {
      ...host,
      out: (_device, _pin, level) => {
        output = level;
      },
    },
  );
  const set = inputPins(chip);
  const read = (channel: number) => {
    const clock = (bit: number) => {
      set(2, bit as 0 | 1);
      set(1, 1);
      const sampled = output;
      set(1, 0);
      return sampled;
    };
    set(1, 0);
    set(0, 0);
    for (const bit of [1, 0, channel >> 2, (channel >> 1) & 1, channel & 1, 0, 0]) clock(bit);
    let value = 0;
    for (let i = 0; i < 10; i++) value = (value << 1) | clock(0);
    set(0, 1);
    return value;
  };
  assert.deepEqual(
    Array.from({ length: 8 }, (_, i) => read(i)),
    [700, 0, 0, 0, 0, 0, 0, 0],
  );
});

test('SSD1306 starts in page mode and wraps its column and page in all three modes', () => {
  const oled = new Ssd1306(partById.get('oled-ssd1306')!, {}, host);
  const write = (mode: number, ...bytes: number[]) => {
    oled.begin();
    oled.write(mode);
    bytes.forEach((byte) => oled.write(byte));
  };
  const at = (page: number, column: number) => oled.ram[page * 128 + column];
  write(0x00, 0xb3, 0x0f, 0x17);
  write(0x40, 77, 99);
  assert.deepEqual([at(3, 127), at(3, 0), at(4, 0)], [77, 99, 0]);
  write(0x00, 0x20, 0, 0x21, 4, 5, 0x22, 1, 2);
  write(0x40, 1, 2, 3, 4, 5);
  const readWindow = () => [at(1, 4), at(1, 5), at(2, 4), at(2, 5)];
  assert.deepEqual(readWindow(), [5, 2, 3, 4]);
  write(0x00, 0x20, 1, 0x21, 4, 5, 0x22, 1, 2);
  write(0x40, 6, 7, 8, 9, 10);
  assert.deepEqual(readWindow(), [10, 8, 7, 9]);
});

test('DS1307 speed changes preserve elapsed time for both option replacement and actions', () => {
  let cycle = 0;
  const rtc = new Ds1307(
    partById.get('rtc-ds1307')!,
    {
      start: Date.UTC(2026, 0, 1, 23, 59, 59),
    },
    { ...host, cycle: () => cycle },
  );
  const at = (next: number) => {
    cycle = next;
    rtc.frame(cycle, 0);
    return rtc.view.time;
  };
  assert.equal(at(40_500_000), '00:00:00');
  rtc.opts = { ...rtc.opts, warp: 60 };
  // No frame when the panel replaces opts. A quarter of a simulated board second adds 15 s.
  assert.equal(at(47_250_000), '00:00:15');
  rtc.begin(cycle);
  rtc.write(3, cycle);
  assert.equal(rtc.read(), 2, 'rebasing at midnight preserves the weekday');
  rtc.act('warp', 1);
  assert.equal(at(60_750_000), '00:00:16', 'the fractional second is preserved as well');
});

test('DS1307 preserves 12-hour mode through noon and midnight', () => {
  for (const [hour, readback] of [
    [0x51, 0x72],
    [0x71, 0x52],
    [0x61, 0x62],
    [0x23, 0x00],
  ]) {
    const rtc = new Ds1307(partById.get('rtc-ds1307')!, {}, host);
    rtc.begin(0);
    for (const byte of [0, 0x59, 0x59, hour]) rtc.write(byte, 0);
    rtc.begin(0);
    rtc.write(2, 0);
    assert.equal(rtc.read(), hour);
    rtc.begin(27_000_000);
    rtc.write(2, 27_000_000);
    assert.equal(rtc.read(), readback);
  }
});

test('DS1307 preserves the subsecond phase on writes to registers 1–6', () => {
  for (const register of [1, 2, 3, 4, 5, 6]) {
    const rtc = new Ds1307(partById.get('rtc-ds1307')!, {}, host);
    const write = (address: number, value: number, cycle: number) => {
      rtc.begin(cycle);
      rtc.write(address, cycle);
      rtc.write(value, cycle);
    };
    const seconds = (cycle: number) => {
      rtc.begin(cycle);
      rtc.write(0, cycle);
      return rtc.read();
    };
    write(0, 0, 0);
    for (let i = 1; i <= 4; i++) write(register, 1, i * 13_500_000);
    assert.equal(seconds(54_000_000), 2, 'register ' + register);
    write(0, 0, 67_500_000);
    assert.equal(seconds(81_000_000), 0);
    assert.equal(seconds(94_500_000), 1);
  }
});

test('HD44780 drops writes during clear and exposes BF via the PCF8574', () => {
  const back = new LcdI2c(partById.get('lcd-i2c')!, {}, host);
  back.lcd.nibble(0, 2, 0);
  back.lcd.nibble(0, 0, 2000);
  back.lcd.nibble(0, 1, 2001);
  back.lcd.nibble(1, 4, 2010);
  back.lcd.nibble(1, 1, 2011);
  assert.equal(back.lcd.ddram[0], 0x20);
  assert.equal(back.lcd.tooFast, 1);
  back.write(0xf2, 2020);
  back.write(0xf6, 2021);
  assert.equal(back.read(2022), 0x86);
  back.write(0xf2, 2023);
  back.write(0xf6, 2024);
  assert.equal(back.read(2025), 0x06, 'low nibble contains address bits');
  back.write(0xf2, 2026);
  back.write(0xf6, 50000);
  assert.equal(back.read(50000), 0x06, 'busy flag clears');
  back.lcd.nibble(1, 4, 50001);
  back.lcd.nibble(1, 2, 50002);
  assert.equal(back.lcd.ddram[0], 0x42);
});

test('HD44780 sends identical 3D glyphs for both CGRAM code ranges', () => {
  const layout: LabLayout = {
    parts: [{ uid: 'lcd', def: 'lcd-i2c', x: 0, y: 0, turn: 0, opts: {} }],
    wires: [
      { id: 'power', from: 'lcd:VCC', to: 'board:5V' },
      { id: 'ground', from: 'lcd:GND', to: 'board:GND' },
    ],
  };
  const runtime = new LabRuntime(
    { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
    { name: 'LCD', top: 'top', board: 'tangnano20k', files: [] },
    layout,
  );
  const chip = runtime.devices.get('lcd') as LcdI2c;
  chip.lcd.byte(0, 0x40, 2000);
  chip.lcd.byte(1, 0x1f, 4000);
  chip.lcd.byte(0, 0x80, 6000);
  chip.lcd.byte(1, 0x00, 8000);
  chip.lcd.byte(1, 0x08, 10000);
  chip.lcd.byte(0, 0x0c, 12000);
  chip.frame(14000, 0);
  const state = liveOf(runtime, layout).frame.devices!.lcd;
  assert.equal(state.glyphs?.[0], 0x1f);
  assert.equal(state.text?.[0].slice(0, 2), '\ue000\ue000');
});

test('PCF8574 reads both LCD memory nibbles and advances once per byte', () => {
  const back = new LcdI2c(partById.get('lcd-i2c')!, {}, host);
  back.write(0, 0);
  const lcd = back.lcd;
  lcd.nibble(0, 2, 0);
  lcd.byte(1, 0x41, 2000);
  lcd.byte(1, 0x42, 4000);
  lcd.byte(0, 0x80, 6000);
  const read = (cycle: number, expectedAddress: number, mask = 0xf0) => {
    const low = mask | 3;
    back.write(low, cycle);
    back.write(low | 4, cycle + 1);
    const hi = back.read(cycle + 2) & 0xf0;
    assert.equal(back.read(cycle + 2) & 0xf0, hi, 'reading the port is not an E pulse');
    back.write(low, cycle + 3);
    assert.equal(lcd.address, expectedAddress);
    back.write(low | 4, cycle + 4);
    const lo = back.read(cycle + 5) >> 4;
    back.write(low, cycle + 6);
    return hi | lo;
  };
  assert.equal(read(8000, 0), 0x41);
  assert.equal(lcd.address, 1);
  assert.equal(read(10000, 1, 0xb0), 0x02, 'a PCF8574 pin driven low stays low');
  assert.equal(lcd.address, 2);
  lcd.byte(0, 0x40, 12000);
  lcd.byte(1, 0x1b, 14000);
  lcd.byte(0, 0x05, 16000);
  lcd.byte(0, 0x40, 18000);
  assert.equal(read(20000, 0), 0x1b);
  assert.equal(lcd.address, 0x3f);
  assert.equal(lcd.shift, 0, 'data reads do not shift the display');
});

test('MAX7219 display test lights every LED at full brightness during shutdown', () => {
  for (const mode of ['matrix', 'digits']) {
    const layout: LabLayout = {
      parts: [{ uid: 'max', def: 'max7219', x: 0, y: 0, turn: 0, opts: { mode } }],
      wires: [
        { id: 'power', from: 'max:VCC', to: 'board:5V' },
        { id: 'ground', from: 'max:GND', to: 'board:GND' },
      ],
    };
    const runtime = new LabRuntime(
      { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
      { name: 'MAX7219', top: 'top', board: 'tangnano20k', files: [] },
      layout,
    );
    const chip = runtime.devices.get('max') as Max7219;
    const set = inputPins(chip);
    const write = (frame: number) => {
      set(2, 0);
      for (let bit = 15; bit >= 0; bit--) {
        set(1, 0);
        set(0, ((frame >> bit) & 1) as 0 | 1);
        set(1, 1);
      }
      set(2, 1);
    };
    const state = () => {
      chip.frame(0, 0);
      return liveOf(runtime, layout).frame.devices!.max;
    };
    write(0x0f01);
    state();
    assert.equal(chip.view.shutdown, true);
    assert.deepEqual(state().matrix, Array(8).fill(0xff));
    assert.equal(state().displayOn, true);
    assert.equal(state().intensity, 15);
    write(0x0f00);
    assert.equal(state().displayOn, false);
  }
});

test('a bicolor LED follows the instantaneous voltage across its leads', () => {
  let high = 0;
  const led = createDevice(partById.get('bicolor')!, {}, { ...host, high: () => high });
  const probe = { level: 0 } as LabProbe;
  led.probes = [probe, probe];
  led.start();
  for (const pin of [0, 1]) led.pinChanged(pin, 1, 5);
  for (const pin of [0, 1]) led.pinChanged(pin, 0, 10);
  high = 5;
  led.frame(10, 10);
  assert.deepEqual(led.view.b, [0, 0]);
  led.pinChanged(0, 1, 10);
  led.pinChanged(0, 0, 14);
  led.pinChanged(1, 1, 14);
  led.pinChanged(1, 0, 17);
  led.frame(20, 10);
  assert.deepEqual(led.view.b, [0.4, 0.3]);
});

test('live wire voltages visit the resolved wires once per frame', () => {
  const layout: LabLayout = {
    parts: Array.from({ length: 128 }, (_, i) => ({
      uid: 'led' + i,
      def: 'led',
      x: 0,
      y: 0,
      turn: 0,
      opts: {},
    })),
    wires: Array.from({ length: 128 }, (_, i) => ({
      id: 'wire-' + i,
      from: 'led' + i + ':A',
      to: 'board:75',
    })),
  };
  const runtime = new LabRuntime(
    { top: 'top', nets: 2, ports: [], gates: [], dffs: [] },
    { name: 'Wires', top: 'top', board: 'tangnano20k', files: [] },
    layout,
  );
  let visits = 0;
  runtime.connections.wires = new Proxy(runtime.connections.wires, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) visits++;
      return Reflect.get(target, key, receiver);
    },
  });
  const { solution } = liveOf(runtime, layout);
  assert.equal(visits, 128);
  assert.equal(solution.values.get('led127:A')?.voltage, 0);
});
