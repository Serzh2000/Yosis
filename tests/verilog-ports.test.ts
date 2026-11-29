import assert from 'node:assert/strict';
import test from 'node:test';

test('server Saylinx pin checks can import the port parser without browser localization', async (context) => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    get: () => assert.fail('The server pin checker accessed window'),
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'window'));
  const { checkSaylinxPins } = await import('../src/lib/saylinx-pins');
  assert.equal(
    checkSaylinxPins(
      {
        name: 'top',
        top: 'top',
        board: 'saylinx',
        files: [{ name: 'top.v', content: 'module top(output o); endmodule' }],
      },
      [{ signal: 'o', pin: 'M15' }],
    )[0]?.level,
    'error',
  );
});
