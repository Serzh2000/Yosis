// @ts-check
// These workers run as plain JavaScript even when the server is bundled.
// Yosys uses a coarser family than the part databases of nextpnr and Apicula.
export function gowinFamily(/** @type {import('../shared/boards').TangBoardId} */ board) {
  if (
    board === 'tangprimer25k' ||
    board === 'tangmega138k' ||
    board === 'tangmega138kpro' ||
    board === 'tangconsole138k'
  )
    return 'gw5a';
  return board === 'tangnano20k' || board === 'tangprimer20k' || board === 'tangprimer20klite'
    ? 'gw2a'
    : 'gw1n';
}

export function gowinSynthesisFlags(/** @type {import('../shared/boards').TangBoardId} */ board) {
  const family = gowinFamily(board);
  return '-family ' + family + (family === 'gw5a' ? ' -nolutram -strict-gw5a-dffs' : '');
}

// Read vendor modules as declarations. The hierarchy pass drops unused ones with -purge_lib.
export function gowinLibraries(/** @type {import('../shared/boards').BoardId} */ board) {
  return board === 'saylinx'
    ? []
    : [`read_verilog -lib +/gowin/cells_sim.v +/gowin/cells_xtra_${gowinFamily(board)}.v`];
}
