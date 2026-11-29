import assert from 'node:assert/strict';
import test from 'node:test';
import type { BusDevice } from '../src/lib/lab/bus/base';
import { Max7219, Mcp3008 } from '../src/lib/lab/bus/serial-devices';
import { Ssd1306 } from '../src/lib/lab/bus/ssd1306';
import { partById } from '../src/lib/lab/catalog';
import type { DeviceHost } from '../src/lib/lab/devices';
import type { LabProbe } from '../src/lib/lab/engine';

const host: DeviceHost = { out() {}, cycle: () => 0, high: () => 0 };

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
