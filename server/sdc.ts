/**
 * nextpnr reads only a small part of SDC: `create_clock -name N -period P [get_ports|get_nets {x}]`.
 * The editor of Gowin EDA writes more (`-waveform {0 18.5}`, `get_clocks`, false paths), and nextpnr
 * answers such a file with an error and no placement at all. Here the file is reduced to what
 * nextpnr understands; everything else is reported back so the pupil knows it was not applied.
 */
export function sanitizeSdc(source: string): { text: string; skipped: string[] } {
  const kept: string[] = [];
  const skipped: string[] = [];
  for (const line of sdcWords(source.replace(/\\\r?\n/g, ' '))) {
    if (!line) continue;
    if (!/^create_clock\b/.test(line)) {
      skipped.push(line);
      continue;
    }
    const words = [...sdcWords(line, true)].filter(Boolean);
    const periodAt = words.indexOf('-period');
    const period = periodAt < 0 ? undefined : words[periodAt + 1];
    const target = words
      .map((word) =>
        /^\[\s*get_(ports|nets)\s+(?:\{([^}]+)\}|"([^"{}[\]$\\\r\n]+)"|([^\s{}[\]"$\\]+))\s*\]$/.exec(
          word,
        ),
      )
      .find(Boolean);
    const nameAt = words.indexOf('-name');
    const name = nameAt < 0 ? undefined : words[nameAt + 1];
    const validName =
      !name?.startsWith('-') &&
      /^(?:(?:[^\s{}[\]"$\\]|\\.)+|\{[^{}\\\r\n]*\}|"(?:[^"\\[\]$\r\n]|\\.)*")$/.test(name ?? '');
    // «1.2.3», «.» or a zero period would make nextpnr stop with an error of its own.
    if (
      !period ||
      !/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(period) ||
      !Number.isFinite(Number(period)) ||
      Number(period) <= 0 ||
      !target ||
      (nameAt >= 0 && !validName)
    ) {
      skipped.push(line);
      continue;
    }
    kept.push(
      `create_clock ${name ? `-name ${name} ` : ''}-period ${period} [get_${target[1]} {${(target[2] ?? target[3] ?? target[4]).trim()}}]`,
    );
  }
  return { text: kept.join('\n') + (kept.length ? '\n' : ''), skipped };
}

function* sdcWords(source: string, words = false) {
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const open = stack.at(-1);
    if (char === '\\') i++;
    else if (open === '{') {
      if (char === '{') stack.push(char);
      else if (char === '}') stack.pop();
    } else if (open === '"') {
      if (char === '"') stack.pop();
      else if (char === '[') stack.push(char);
    } else if (char === '{' || char === '[' || char === '"') stack.push(char);
    else if (char === ']' && open === '[') stack.pop();
    else if (
      !open &&
      (words
        ? /\s/.test(char)
        : char === ';' || char === '\n' || char === '#' || (char === '/' && source[i + 1] === '/'))
    ) {
      yield source.slice(start, i).trim();
      if (!words && (char === '#' || char === '/')) {
        const next = source.indexOf('\n', i);
        i = next < 0 ? source.length : next;
      }
      start = i + 1;
    }
  }
  yield source.slice(start).trim();
}

interface FlatModule {
  ports?: Record<string, { bits: (number | string)[]; offset?: number; upto?: number }>;
  cells?: Record<string, { type: string; connections: Record<string, (number | string)[]> }>;
  netnames?: Record<string, { bits: (number | string)[]; hide_name?: number; offset?: number }>;
}

function scalarNetNames(netnames: FlatModule['netnames']) {
  const names = new Map<number, string>();
  for (const [name, net] of Object.entries(netnames ?? {})) {
    const bit = net.bits[0];
    if (
      net.bits.length === 1 &&
      !net.offset &&
      typeof bit === 'number' &&
      (!names.has(bit) || !net.hide_name)
    )
      names.set(bit, name);
  }
  return names;
}

/**
 * `get_ports {clk}` names the pad, but timing is analysed on the net behind the input buffer
 * (`clk_IBUF_I_O`): constrained at the pad, the period never reaches the checked clock domain.
 * Each `get_ports` of an input becomes `get_nets` of that buffer's output net.
 */
export function retargetToBufferNets(
  sdc: string,
  flatJson: string,
  top: string,
  onMissing?: (port: string) => void,
): string {
  const module = (JSON.parse(flatJson) as { modules: Record<string, FlatModule> }).modules[top];
  if (!module?.ports || !module.cells) return sdc;
  const scalarNets = scalarNetNames(module.netnames);
  const netOf = new Map<string, string>();
  for (const [name, port] of Object.entries(module.ports)) {
    const width = port.bits.length;
    port.bits.forEach((bit, index) => {
      if (typeof bit !== 'number') return;
      const label =
        width === 1 && !port.offset
          ? name
          : `${name}[${(port.offset ?? 0) + (port.upto ? width - 1 - index : index)}]`;
      const buffer = Object.values(module.cells!).find(
        (cell) => cell.type === 'IBUF' && cell.connections.I?.[0] === bit,
      );
      const inner = buffer?.connections.O?.[0];
      if (typeof inner !== 'number') return;
      const net = scalarNets.get(inner);
      if (net) netOf.set(label, net);
    });
  }
  return sdc.replace(/^.*\[get_ports \{([^}]+)\}\].*(?:\n|$)/gm, (line, port: string) => {
    const net = netOf.get(port);
    if (net) return line.replace('[get_ports {' + port + '}]', () => '[get_nets {' + net + '}]');
    onMissing?.(port);
    return '';
  });
}

interface PllCell {
  type: string;
  parameters: Record<string, string | number>;
  connections: Record<string, (number | string)[]>;
}

/** Yosys writes an integer parameter as 32 binary digits and a string parameter as its text. */
function parameterValue(value: string | number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value === 'number') return value;
  // Yosys writes an integer as binary digits of any width (parameter widths are not always 32) and
  // a text that looks binary with a trailing space, so that the two can be told apart.
  if (/^[01]+$/.test(value)) return parseInt(value, 2);
  return Number.parseFloat(value.trim()) || fallback;
}

const isTrue = (value: string | number | undefined) =>
  typeof value === 'string' && value.trim().toLowerCase() === 'true';

/**
 * nextpnr checks every clock net against one target (`--freq`, the 27 MHz oscillator). The
 * outputs of a PLL run faster: a 96 MHz clock would be reported as `PASS at 27 MHz`. Their real
 * frequency follows from the primitive's parameters, so it is written down for nextpnr:
 * CLKOUT = FCLKIN × (FBDIV_SEL + 1) / (IDIV_SEL + 1); CLKOUTD divides it by SDIV_SEL, CLKOUTD3 by 3.
 */
export function pllClockConstraints(
  flatJson: string,
  top: string,
  skip: ReadonlySet<string>,
  onMissing?: (output: string) => void,
): string {
  const module = (
    JSON.parse(flatJson) as {
      modules: Record<string, FlatModule & { cells?: Record<string, PllCell> }>;
    }
  ).modules[top];
  if (!module?.cells) return '';
  const scalarNets = scalarNetNames(module.netnames);
  const lines: string[] = [];
  for (const [instance, cell] of Object.entries(module.cells as Record<string, PllCell>)) {
    if (cell.type !== 'rPLL') continue;
    const input = parameterValue(cell.parameters.FCLKIN, 100);
    // Dynamic dividers affect PLL-derived clocks; bypass outputs still receive CLKIN.
    const pll =
      isTrue(cell.parameters.DYN_IDIV_SEL) || isTrue(cell.parameters.DYN_FBDIV_SEL)
        ? NaN
        : (input * (parameterValue(cell.parameters.FBDIV_SEL, 0) + 1)) /
          (parameterValue(cell.parameters.IDIV_SEL, 0) + 1);
    // The post-divider parameter of the primitive is DYN_SDIV_SEL (2 by default), not SDIV_SEL.
    const divided = isTrue(cell.parameters.CLKOUTD_BYPASS)
      ? input
      : pll / Math.max(2, parameterValue(cell.parameters.DYN_SDIV_SEL, 2));
    const outputs: [string, number][] = [
      ['CLKOUT', isTrue(cell.parameters.CLKOUT_BYPASS) ? input : pll],
      ['CLKOUTP', isTrue(cell.parameters.CLKOUTP_BYPASS) ? input : pll],
      ['CLKOUTD', divided],
      ['CLKOUTD3', pll / 3],
    ];
    for (const [pin, mhz] of outputs) {
      const bit = cell.connections[pin]?.[0];
      if (typeof bit !== 'number' || !Number.isFinite(mhz) || mhz <= 0) continue;
      const net = scalarNets.get(bit);
      if (!net) {
        onMissing?.(instance + '.' + pin);
        continue;
      }
      if (skip.has(net)) continue;
      lines.push(
        `create_clock -name ${net} -period ${(1000 / mhz).toFixed(3)} [get_nets {${net}}]`,
      );
    }
  }
  return lines.length ? `${lines.join('\n')}\n` : '';
}

export function prepareSdc(
  files: readonly { name: string; content: string }[],
  flat: string,
  top: string,
  report: (text: string) => void,
): string {
  const sdcFiles = files.filter((file) => file.name.endsWith('.sdc'));
  let userSdc = '';
  for (const sdcFile of sdcFiles) {
    const reduced = sanitizeSdc(sdcFile.content);
    const retargeted = retargetToBufferNets(reduced.text, flat, top, (port) =>
      report(
        `\nПредупреждение: в ${sdcFile.name} для порта ${port} не найдена однозначная скалярная тактовая сеть, ограничение не применено.\n`,
      ),
    );
    userSdc += retargeted;
    if (retargeted) report('\nSDC: ' + sdcFile.name + '\n');
    if (reduced.skipped.length)
      report(
        `\nПредупреждение: из ${sdcFile.name} применены только create_clock; пропущены команды: ${reduced.skipped.join('; ')}\n`,
      );
  }
  return userSdc;
}
