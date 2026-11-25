import assert from 'node:assert/strict';
import test from 'node:test';
import { createWizardProject } from '../src/lib/project-wizard';
import { quartusProjectFiles, readSaylinxConstraints, saylinxDemo } from '../src/lib/saylinx';
import { runVerilog } from './circuit-harness';

test('Saylinx exports the renamed top, pin bit order and clock constraint', () => {
  const project = createWizardProject({ start: 'saylinx', name: 'Board test', top: 'my_top' });
  const files = quartusProjectFiles(project);
  assert.equal(project.board, 'saylinx');
  assert.match(files['top.v'], /module my_top\b/);
  assert.match(files['yosis.qsf'], /DEVICE EP4CE6F17C8\b/);
  assert.match(files['yosis.qsf'], /^set_global_assignment -name TOP_LEVEL_ENTITY my_top$/m);
  assert.match(files['yosis.qsf'], /PIN_R14 -to seg_n\[0\]/);
  assert.match(files['yosis.qsf'], /PIN_R16 -to seg_n\[7\]/);
  assert.match(files['yosis.qsf'], /PIN_C11 -to buzzer_n\b/);
  assert.match(files['yosis.qsf'], /SDC_FILE board\.sdc\b/);
  assert.match(files['board.sdc'], /-period 20\.000/);
  const { pins, issues } = readSaylinxConstraints(project.files);
  assert.equal(pins.length, 28);
  assert.deepEqual(issues, []);
  assert.throws(
    () =>
      quartusProjectFiles({
        ...project,
        files: [
          ...project.files,
          { name: 'extra.qsf', content: 'set_location_assignment PIN_E1 -to wrong' },
        ],
      }),
    /extra\.qsf:1/,
  );
});

test('Saylinx drives four active-low digits and echoes UART with button and buzzer feedback', async () => {
  const result = await runVerilog(`
  ${saylinxDemo.files[0].content}
  module tb;
    reg clk = 0;
    always #10 clk = ~clk;
    reg [3:0] key_n = 4'b1111;
    reg uart_rx = 1;
    wire [3:0] led;
    wire [7:0] seg_n, digit_n;
    wire buzzer_n, uart_tx;
    top dut (.*);
    integer i;

    task check_digit(input [7:0] select_n, input [7:0] segments_n);
      begin
        wait (digit_n === select_n);
        #1;
        if (seg_n !== segments_n) $fatal(1, "Segments %h for select %h", seg_n, digit_n);
      end
    endtask

    initial begin
      @(negedge clk);
      if (led !== 0 || buzzer_n !== 1 || uart_tx !== 1) $fatal(1, "Idle polarity");
      check_digit(8'hfe, 8'hf9);
      check_digit(8'hfd, 8'ha4);
      check_digit(8'hfb, 8'hb0);
      check_digit(8'hf7, 8'h99);
      for (i = 0; i < 4; i = i + 1) begin
        @(negedge clk);
        key_n = ~(4'b0001 << i);
        repeat (2) @(negedge clk);
        if (led !== (4'b0001 << i)) $fatal(1, "Wrong LED for button %0d", i);
        wait (digit_n === ~(8'b1 << i));
        #1;
        if (seg_n[7] !== 0) $fatal(1, "Wrong decimal point for button %0d", i);
        if (i < 3 && buzzer_n !== 1) $fatal(1, "Unexpected buzzer");
      end
      uart_rx = 0;
      #1;
      if (uart_tx !== 0 || digit_n[7:4] !== 4'hf) $fatal(1, "UART or unused digits");
      @(negedge buzzer_n);
      repeat (12500) @(posedge clk);
      #1;
      if (buzzer_n !== 1) $fatal(1, "Buzzer half period");
      @(negedge clk);
      key_n = 4'hf;
      repeat (2) @(negedge clk);
      if (buzzer_n !== 1 || led !== 0) $fatal(1, "Button release");
      $display("PASS");
      $finish;
    end
    initial begin
      #5000000;
      $fatal(1, "Timeout");
    end
  endmodule
  `);
  assert.match(result, /PASS/);
});
