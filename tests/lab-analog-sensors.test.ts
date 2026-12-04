import assert from 'node:assert/strict';
import test from 'node:test';
import type { LabDesign, LabPort } from '../shared/lab';
import type { Project } from '../shared/types';
import { partById, partPins } from '../src/lib/lab/catalog';
import { replugWire } from '../src/lib/lab/layout-ops';
import { LabRuntime, type LabLayout, type LabPart } from '../src/lib/lab/runtime';
import { withSupply } from '../src/lib/lab/supply';

const port = (name: string, direction: LabPort['direction'], net: number): LabPort => ({
  name,
  direction,
  bits: [net],
  offset: 0,
  upto: false,
});

const design: LabDesign = {
  top: 'top',
  nets: 7,
  ports: [
    port('chip_select', 'output', 2),
    port('spi_clock', 'output', 3),
    port('spi_mosi', 'output', 4),
    port('spi_miso', 'input', 5),
    port('digital_sensor', 'input', 6),
    ...[2, 3, 4].map((net) => port(`drive_${net}`, 'input', net)),
  ],
  gates: [],
  dffs: [],
};

const project: Project = {
  name: 'Sensor bench',
  top: 'top',
  board: 'tangnano20k',
  files: [
    {
      name: 'board.cst',
      content: `IO_LOC "chip_select" 75;
IO_LOC "spi_clock" 80;
IO_LOC "spi_mosi" 42;
IO_LOC "spi_miso" 41;
IO_LOC "digital_sensor" 56;`,
    },
  ],
};

const part = (uid: string, def: string, opts: LabPart['opts'] = {}): LabPart => ({
  uid,
  def,
  opts,
  x: 0,
  y: 0,
  turn: 0,
});

const wire = (id: string, from: string, to: string) => ({ id, from, to });

function makeBench(): LabLayout {
  return withSupply({
    parts: [
      part('adc', 'adc-mcp3008', { value: 718 }),
      part('light', 'sensor-light', { on: [true] }),
    ],
    wires: [
      wire('cs', 'adc:CS', 'board:75'),
      wire('clock', 'adc:CLK', 'board:80'),
      wire('mosi', 'adc:DIN', 'board:42'),
      wire('miso', 'adc:DOUT', 'board:41'),
      wire('legacy-out', 'light:OUT', 'board:56'),
    ],
  });
}

function readAdc(lab: LabRuntime, channel: number, single = true): number {
  const write = (net: number, level: 0 | 1) => {
    lab.sim.setInput(net, level);
    lab.advance(1, Infinity);
  };
  const clock = (bit: number) => {
    write(4, bit ? 1 : 0);
    write(3, 1);
    const sample = lab.sim.values[5];
    write(3, 0);
    return sample;
  };
  write(2, 1);
  write(2, 0);
  for (const bit of [1, Number(single), channel & 4, channel & 2, channel & 1, 0, 0]) clock(bit);
  let result = 0;
  for (let bit = 0; bit < 10; bit++) result = (result << 1) | clock(0);
  write(2, 1);
  return result;
}

test('analog sensor reaches an MCP3008 channel through a breadboard and reads over SPI', () => {
  const layout = makeBench();
  layout.parts.push(part('breadboard', 'breadboard'));
  layout.wires.push(
    wire('ao-strip', 'light:AO', 'breadboard:a5'),
    wire('strip-adc', 'breadboard:e5', 'adc:CH0'),
    wire('ground-ch1', 'board:GND', 'adc:CH1'),
  );
  const lab = new LabRuntime(design, project, layout);
  assert.equal(lab.wireState('ao-strip'), 'ok');
  assert.equal(lab.wireState('ground-ch1'), 'ok');
  assert.equal(lab.analogVoltage('adc:CH0'), 3.3);
  assert.equal(lab.sim.values[6], 1);
  assert.equal(readAdc(lab, 0), 1023);
  const sensor = lab.devices.get('light')!;
  const saved = sensor.opts;
  sensor.opts = { ...saved, stimulus: 25 };
  assert.equal(lab.analogVoltage('light:AO'), 0.825);
  assert.equal(readAdc(lab, 0), 256);
  assert.equal(readAdc(lab, 0, false), 256);
  assert.equal(readAdc(lab, 1, false), 0);
  assert.equal(lab.sim.values[6], 0);
  sensor.act('stimulus', 40);
  assert.equal(readAdc(lab, 0), 409);
  assert.equal(lab.sim.values[6], 0);
  sensor.opts = saved;
  assert.equal(readAdc(lab, 0), 1023);
  assert.deepEqual(saved, { on: [true] });
});

test('legacy ADC potentiometer works on an unwired channel and ignores unpowered or invalid sources', () => {
  const layout = makeBench();
  assert.deepEqual(
    partPins(partById.get('adc-mcp3008')!, {})
      .slice(0, 6)
      .map(([pin]) => pin),
    ['CS', 'CLK', 'DIN', 'DOUT', 'VCC', 'GND'],
  );
  const legacy = new LabRuntime(design, project, layout);
  assert.equal(readAdc(legacy, 0), 718);
  assert.equal(readAdc(legacy, 7), 0);

  layout.wires.push(wire('ao-adc', 'light:AO', 'adc:CH0'));
  const unpowered = new LabRuntime(design, project, {
    ...layout,
    wires: layout.wires.filter(({ from }) => from !== 'light:VCC'),
  });
  assert.equal(unpowered.analogVoltage('adc:CH0'), undefined);
  assert.equal(readAdc(unpowered, 0), 0);

  layout.wires.push(wire('ao-fpga', 'light:AO', 'board:56'));
  const invalid = new LabRuntime(design, project, layout);
  assert.equal(invalid.wireState('ao-adc'), 'analog');
  assert.equal(invalid.wireState('ao-fpga'), 'analog');
  assert.equal(invalid.analogVoltage('adc:CH0'), undefined);
  assert.equal(readAdc(invalid, 0), 0);
});

test('replugging a sensor restores the CH0 potentiometer and moves its signal to the new channel', () => {
  const layout = makeBench();
  layout.wires.push(wire('analog', 'light:AO', 'adc:CH0'));
  const setup = new LabRuntime(design, project, layout);
  assert.equal(readAdc(setup, 0), 1023);

  const moved = replugWire(layout, 'analog', 'to', 'adc:CH7');
  const rerouted = new LabRuntime(design, project, moved);
  assert.equal(readAdc(rerouted, 0), 718);
  assert.equal(readAdc(rerouted, 7), 1023);

  moved.parts.push(part('rain', 'sensor-rain'));
  moved.wires.push(wire('conflict', 'rain:AO', 'adc:CH7'));
  const shorted = new LabRuntime(design, project, withSupply(moved));
  assert.equal(shorted.wireState('analog'), 'analog');
  assert.equal(shorted.wireState('conflict'), 'analog');
  assert.equal(readAdc(shorted, 7), 0);
});
