import assert from 'node:assert/strict';
import test from 'node:test';
import { previewDriveInput, previewInit, previewStep, previewValues } from '../shared/circuit-eval';
import { compileCircuit, emptyCircuit } from '../shared/schematic';
import { append, runVerilog, wire } from './circuit-harness';

test('independent direct and tagged clocks sample their own rising edges and the clock as data', async () => {
  const doc = emptyCircuit();
  const clock = append(doc, 'clock27', 'clk');
  const button = append(doc, 'button', 's1');
  const external = append(doc, 'input', 'external');
  const send = append(doc, 'tag_out', 'clock_tag');
  const receive = append(doc, 'tag_in', 'clock_tag');
  wire(doc, button, 'Y', send, 'A');
  const counters = [clock, receive, external].map((source, i) => {
    const counter = append(doc, 'counter', `count${i}`, { width: 4 });
    wire(doc, source, 'Y', counter, 'CLK');
    wire(doc, counter, 'Q', append(doc, 'output', `y${i}`, { width: 4 }), 'A');
    return counter;
  });
  const reg = append(doc, 'reg', 'sample', { init: true });
  wire(doc, clock, 'Y', reg, 'CLK');
  wire(doc, clock, 'Y', reg, 'D');
  wire(doc, reg, 'Q', append(doc, 'output', 'sample_data'), 'A');
  wire(doc, clock, 'Y', append(doc, 'output', 'clock_level'), 'A');

  let state = previewInit(doc);
  const commands: string[] = [];
  const expected: string[] = [];
  function sample() {
    const values = previewValues(doc, state);
    expected.push(
      [
        ...counters.map((node) => values.get(`${node.id}.Q`)),
        values.get(`${reg.id}.Q`),
        values.get(`${clock.id}.Y`),
      ].join(','),
    );
    commands.push('#1; $display("%0d,%0d,%0d,%0d,%0d", y0, y1, y2, sample_data, clock_level);');
  }
  function drive(node: typeof clock, value: bigint) {
    state = previewDriveInput(doc, state, node.id, value, 1);
    commands.push(`${node.name} = 1'b${value};`);
    sample();
  }
  sample();
  for (let i = 0; i < 4; i++) {
    state = previewStep(doc, state, clock.id);
    commands.push("clk = 1'b1; #1; clk = 1'b0;");
    sample();
  }
  drive(button, 1n);
  drive(button, 1n);
  drive(external, 1n);
  drive(button, 0n);
  drive(button, 1n);
  drive(external, 0n);
  drive(button, 0n);

  assert.equal(expected[4], '4,0,0,1,0');
  assert.equal(expected.at(-1), '4,2,1,1,0');
  const output = await runVerilog(`${compileCircuit(doc, 'top')}
    module tb;
      reg clk=0, s1=0, external=0;
      wire [3:0] y0,y1,y2;
      wire sample_data, clock_level;
      top dut(.*);
      initial begin ${commands.join('\n')} end
    endmodule`);
  assert.deepEqual(output.trim().split(/\r?\n/), expected);
});

test('the synchronizer carries an unknown sample through both stages', async () => {
  const doc = emptyCircuit();
  const clock = append(doc, 'clock27', 'clk');
  const load = append(doc, 'button', 'load');
  const zero = append(doc, 'const', 'zero');
  const source = append(doc, 'reg', 'source');
  const sync = append(doc, 'sync2', 'sync');
  wire(doc, load, 'Y', source, 'CLK');
  wire(doc, zero, 'Y', source, 'D');
  wire(doc, source, 'Q', sync, 'D');
  wire(doc, clock, 'Y', sync, 'CLK');
  wire(doc, sync, 'Q', append(doc, 'output', 'y'), 'A');

  let state = previewInit(doc);
  const sampled = () => previewValues(doc, state).get(`${sync.id}.Q`)?.toString() ?? 'x';
  const expected = [sampled()];
  for (let tick = 0; tick < 4; tick++) {
    if (tick === 1) state = previewDriveInput(doc, state, load.id, 1n, 1);
    state = previewStep(doc, state, clock.id);
    expected.push(sampled());
  }
  assert.equal(expected.join(''), '00x00');
  const output = await runVerilog(`${compileCircuit(doc, 'top')}
    module tb;
      reg clk=0, load=0;
      wire y;
      top dut(.*);
      task tick;
        clk=1; #1; $display("%b", y); clk=0; #1;
      endtask
      initial begin
        #1; $display("%b", y); tick;
        load=1; #1; tick; tick; tick;
      end
    endmodule`);
  assert.deepEqual(output.trim().split(/\r?\n/), expected);
});

test('a clock can reach a counter through a chain of more than 32 net labels', async () => {
  const doc = emptyCircuit();
  const clock = append(doc, 'clock27', 'clk');
  let origin = clock;
  for (let index = 0; index < 40; index++) {
    const name = `clock_link_${index}`;
    const send = append(doc, 'tag_out', name);
    wire(doc, origin, 'Y', send, 'A');
    origin = append(doc, 'tag_in', name);
  }
  const counter = append(doc, 'counter', 'counts', { width: 4 });
  wire(doc, origin, 'Y', counter, 'CLK');
  wire(doc, counter, 'Q', append(doc, 'output', 'y', { width: 4 }), 'A');

  const state = previewStep(doc, previewInit(doc), clock.id);
  assert.equal(previewValues(doc, state).get(`${counter.id}.Q`), 1n);
  const output = await runVerilog(`${compileCircuit(doc, 'top')}
    module tb;
      reg clk=0;
      wire [3:0] y;
      top dut(.*);
      initial begin
        #1; clk=1; #1; clk=0; #1; $display("%0d", y);
      end
    endmodule`);
  assert.equal(output.trim(), '1');
});

test('unknown RAM address and write enable leave previously known cells intact', async () => {
  const doc = emptyCircuit();
  const clock = append(doc, 'clock27', 'clk');
  const load = append(doc, 'input', 'load_we');
  const addressClock = append(doc, 'input', 'load_address');
  const select = append(doc, 'input', 'use_unknown');
  const address = append(doc, 'input', 'address');
  const enable = append(doc, 'reg', 'write_enable');
  const unknown = append(doc, 'reg', 'unknown_address');
  const addressMux = append(doc, 'mux', 'selected_address');
  const ram = append(doc, 'ram', 'memory', { addrBits: 1, width: 4 });
  const one = append(doc, 'const', 'one', { value: '1' });
  const data = append(doc, 'const', 'data', { width: 4, value: '10' });
  wire(doc, one, 'Y', enable, 'D');
  wire(doc, load, 'Y', enable, 'CLK');
  wire(doc, one, 'Y', unknown, 'D');
  wire(doc, addressClock, 'Y', unknown, 'CLK');
  wire(doc, address, 'Y', addressMux, 'D0');
  wire(doc, unknown, 'Q', addressMux, 'D1');
  wire(doc, select, 'Y', addressMux, 'S');
  wire(doc, addressMux, 'Y', ram, 'A');
  wire(doc, clock, 'Y', ram, 'CLK');
  wire(doc, data, 'Y', ram, 'D');
  wire(doc, enable, 'Q', ram, 'WE');
  wire(doc, ram, 'Q', append(doc, 'output', 'y', { width: 4 }), 'A');

  let state = previewInit(doc);
  const commands: string[] = [];
  const expected: string[] = [];
  function sample() {
    expected.push(previewValues(doc, state).get(`${ram.id}.Q`)?.toString() ?? 'x');
    commands.push('#1; $display("%0d", y);');
  }
  function tick() {
    state = previewStep(doc, state, clock.id);
    commands.push('clk=1; #1; clk=0;');
    sample();
  }
  function drive(node: typeof clock, value: bigint) {
    state = previewDriveInput(doc, state, node.id, value, 1);
    commands.push(`${node.name}=${value};`);
    sample();
  }
  sample();
  tick();
  drive(load, 1n);
  tick();
  drive(select, 1n);
  tick();
  drive(select, 0n);
  drive(address, 1n);
  assert.deepEqual(expected, ['0', '0', '0', '10', 'x', 'x', '10', '0']);
  const output = await runVerilog(`${compileCircuit(doc, 'top')}
    module tb;
      reg clk=0, load_we=0, use_unknown=0, address=0, load_address=0;
      wire [3:0] y;
      top dut(.*);
      initial begin #1; ${commands.join('\n')} end
    endmodule`);
  assert.deepEqual(output.trim().split(/\r?\n/), expected);
});

test('both edge detectors handle an unknown current or previous sample like their emitted logic', async () => {
  const doc = emptyCircuit();
  const clock = append(doc, 'clock27', 'clk');
  const load = append(doc, 'input', 'load');
  const data = append(doc, 'input', 'data');
  const source = append(doc, 'reg', 'source');
  wire(doc, load, 'Y', source, 'CLK');
  wire(doc, data, 'Y', source, 'D');
  const detectors = ['rising', 'falling'].map((mode) => {
    const detector = append(doc, 'edge', `${mode}_edge`, { mode });
    wire(doc, source, 'Q', detector, 'D');
    wire(doc, clock, 'Y', detector, 'CLK');
    wire(doc, detector, 'P', append(doc, 'output', mode), 'A');
    return detector;
  });

  let state = previewInit(doc);
  const expected: string[] = [];
  function sample() {
    const values = previewValues(doc, state);
    expected.push(detectors.map(({ id }) => values.get(`${id}.P`)?.toString() ?? 'x').join(','));
  }
  sample();
  state = previewStep(doc, state, clock.id);
  sample();
  state = previewDriveInput(doc, state, data.id, 1n, 1);
  state = previewDriveInput(doc, state, load.id, 1n, 1);
  sample();
  state = previewStep(doc, state, clock.id);
  sample();
  state = previewDriveInput(doc, state, data.id, 0n, 1);
  state = previewStep(doc, state, load.id);
  sample();
  state = previewStep(doc, state, clock.id);
  sample();
  assert.deepEqual(expected, ['x,0', 'x,x', 'x,0', '0,0', '0,1', '0,0']);
  const output = await runVerilog(`${compileCircuit(doc, 'top')}
    module tb;
      reg clk=0, load=0, data=0;
      wire rising, falling;
      top dut(.*);
      task sample;
        #1; $display("%b,%b", rising, falling);
      endtask
      task tick;
        clk=1; sample; clk=0; #1;
      endtask
      initial begin
        sample; tick;
        data=1; #1; load=1; sample; tick;
        data=0; load=0; #1; load=1; sample; tick;
      end
    endmodule`);
  assert.deepEqual(output.trim().split(/\r?\n/), expected);
});
