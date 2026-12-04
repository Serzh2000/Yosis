import assert from 'node:assert/strict';
import test from 'node:test';
import { iverilogTools } from '../server/iverilog-tools.mjs';

test('the setup and server resolver prefer explicit Icarus paths and keep both legacy aliases', () => {
  const legacy = { YOSIS_IVERILOG: '/custom/iv', YOSIS_VVP: '/custom/vvp' };
  const usingLegacy = iverilogTools('/workspace', legacy, 'linux');
  assert.equal(usingLegacy.compiler, legacy.YOSIS_IVERILOG);
  assert.equal(usingLegacy.runtime, legacy.YOSIS_VVP);
  assert.equal(usingLegacy.library, undefined);

  const explicit = iverilogTools(
    '/workspace',
    { ...legacy, IVERILOG_PATH: '/other/iv', VVP_PATH: '/other/vvp', IVERILOG_LIB: '/other/lib' },
    'linux',
  );
  assert.equal(explicit.compiler, '/other/iv');
  assert.equal(explicit.runtime, '/other/vvp');
  assert.equal(explicit.library, '/other/lib');

  const fallback = iverilogTools('/workspace', { PATH: '/usr/bin' }, 'linux');
  assert.equal(fallback.compiler, 'iverilog');
  assert.equal(fallback.runtime, 'vvp');
  assert.equal(fallback.env.PATH, '/usr/bin');
});
