import assert from 'node:assert/strict';
import test from 'node:test';
import { SAYLINX_JTAG_ID, SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import { saylinxClockConstraints } from '../server/saylinx-builds';
import { tmsCommands, type JtagTransport } from '../src/lib/gowin-jtag';
import { SaylinxJtag } from '../src/lib/saylinx-jtag';
import { newFileContent } from '../src/lib/file-templates';

class CycloneTransport implements JtagTransport {
  readonly writes: Uint8Array[] = [];
  id = SAYLINX_JTAG_ID;
  extraDevice = false;
  configured = true;
  async write(data: Uint8Array) {
    this.writes.push(data);
  }
  async readExact(length: number) {
    const response = new Uint8Array(length);
    if (length === 9) {
      new DataView(response.buffer).setUint32(0, this.id, true);
      if (!this.extraDevice) response.fill(255, 4, 7);
      response[7] = 254;
      response[8] = 128;
    } else {
      assert.equal(length, 77);
      response[20] = this.configured ? 0 : 1 << 3; // Bit 163 disagrees with CONF_DONE.
      response[28] = this.configured ? 1 << 2 : 0;
    }
    return response;
  }
}

test('Saylinx sends the RBF bytes unchanged and requires CONF_DONE before startup', async () => {
  const transport = new CycloneTransport();
  const jtag = new SaylinxJtag(transport);
  assert.equal(await jtag.probe(), SAYLINX_JTAG_ID);
  assert.equal(transport.writes.length, 2);
  transport.writes.length = 0;

  const image = Uint8Array.from({ length: SAYLINX_RBF_BYTES }, (_, index) => index % 256);
  let percent = -1;
  await jtag.program(image, (progress) => {
    assert.ok(progress.percent >= percent);
    percent = progress.percent;
  });
  assert.equal(percent, 100);

  const writes = transport.writes.map((write) => Buffer.from(write));
  const begin = writes.findIndex((write) => write.equals(Buffer.of(0x4b, 2, 1)));
  const end = writes.findIndex((write, index) => index > begin && write[0] === 0x1b);
  assert.ok(begin >= 0 && end > begin);
  assert.deepEqual(
    Buffer.concat(writes.slice(begin + 1, end).map((write) => write.subarray(3))),
    Buffer.from(image.subarray(0, -1)),
  );
  assert.equal(writes[end][2], image.at(-1)! & 0x7f);
  assert.ok(writes.some((write) => write[6] === 0x03 && write[7] === 0x1b));

  const failed = new CycloneTransport();
  failed.configured = false;
  await assert.rejects(() => new SaylinxJtag(failed).program(image), /CONF_DONE/);
  assert.ok(!failed.writes.some((write) => write[6] === 0x03 && write[7] === 0x1b));
});

test('Saylinx abort during CONF_DONE read leaves TAP in reset without starting FPGA', async () => {
  const controller = new AbortController();
  const transport = new CycloneTransport();
  const read = transport.readExact.bind(transport);
  let afterAbort = 0;
  transport.readExact = async (length) => {
    const response = await read(length);
    if (length === 77) {
      afterAbort = transport.writes.length;
      controller.abort();
    }
    return response;
  };
  const progress: number[] = [];
  await assert.rejects(
    new SaylinxJtag(transport).program(
      new Uint8Array(SAYLINX_RBF_BYTES),
      (value) => progress.push(value.percent),
      controller.signal,
    ),
    { name: 'AbortError' },
  );
  assert.ok(afterAbort > 0);
  assert.deepEqual(transport.writes.slice(afterAbort), [tmsCommands([1, 1, 1, 1, 1, 1])]);
  assert.equal(progress.at(-1), 98);
});

test('Saylinx refuses wrong, multi-chip and truncated data before configuration', async () => {
  const transport = new CycloneTransport();
  const jtag = new SaylinxJtag(transport);
  await assert.rejects(() => jtag.program(new Uint8Array(3)), /размера/);
  assert.equal(transport.writes.length, 0);
  transport.extraDevice = true;
  await assert.rejects(() => jtag.program(new Uint8Array(SAYLINX_RBF_BYTES)), /0x020F10DD/);
  assert.equal(transport.writes.length, 2);
});

test('new SDC files are accepted by the Quartus clock parser', () => {
  const text = newFileContent('constraints/board.sdc');
  assert.match(text, /^# create_clock/);
  assert.equal(saylinxClockConstraints('board.sdc', text), '\n');
  assert.match(newFileContent('board.qsf'), /^# set_location_assignment/);
});

test('Quartus server rewrites only literal SDC clocks and discards comments', () => {
  assert.equal(
    saylinxClockConstraints(
      'clock.sdc',
      '# ignore \\\ncreate_clock -name clk -period 20.0 [get_ports {clk}]',
    ),
    'create_clock -name {clk} -period 20.0 [get_ports {clk}]\n',
  );
  for (const content of [
    'source /usr/a.tcl',
    'create_clock -name clk -period 20 [get_ports {clk}]; exit',
    'create_clock -name clk -period 20 [get_ports [exit]]',
    'create_clock -name clk -period 0 [get_ports {clk}]',
  ])
    assert.throws(() => saylinxClockConstraints('clock.sdc', content), /clock\.sdc:1/);
});
