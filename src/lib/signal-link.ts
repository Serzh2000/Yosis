import type { YosysNetlist } from '../../shared/types';
import type { VcdSignal } from './vcd';
export interface RtlSignalLink {
  module: string;
  name: string;
  bits: number[];
}

function own<T>(entries: Record<string, T> | undefined, name: string): T | undefined {
  return entries && Object.hasOwn(entries, name) ? entries[name] : undefined;
}

/** Resolve the DUT instance path, never a similarly named signal in the testbench. */
export function linkVcdSignal(
  rtl: YosysNetlist,
  top: string,
  signal: VcdSignal,
): RtlSignalLink | null {
  let path: string[];
  if (signal.scope[0] === '__yosis_testbench' && signal.scope[1] === 'dut')
    path = signal.scope.slice(2);
  else if (signal.scope[0] === top) path = signal.scope.slice(1);
  else return null;
  let module = top;
  let instance = '';
  for (const scope of path) {
    const name = scope.replace(/^\\/, '');
    instance = instance ? `${instance}.${name}` : name;
    const cell = own(own(rtl.modules, module)?.cells, instance);
    if (cell && own(rtl.modules, cell.type)) {
      module = cell.type;
      instance = '';
    }
  }
  const value = own(rtl.modules, module);
  if (!value) return null;
  // Generate blocks can be scopes in VCD and dotted local net names in Yosys.
  // Keep the entire remaining prefix so a missing scope cannot match a root net.
  const local = signal.name.replace(/^\\/, '');
  const reference = instance ? `${instance}.${local}` : local;
  let name = reference;
  let net = own(value.netnames, name) ?? own(value.ports, name);
  if (!net) {
    name = reference.replace(/\s*\[\s*-?\d+\s*:\s*-?\d+\s*\]\s*$/, '');
    net = own(value.netnames, name) ?? own(value.ports, name);
  }
  if (!net || net.bits.length !== signal.width) return null;
  const bits = [...new Set(net.bits.filter((bit): bit is number => typeof bit === 'number'))];
  return bits.length ? { module, name, bits } : null;
}
