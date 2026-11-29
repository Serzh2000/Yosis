import type { Project } from './types';

type PortRange = { low: number; width: number };
type PortSignal = { name: string; direction: 'input' | 'output' | 'inout' };
type PortDeclaration = PortSignal & { range: PortRange | null; conditional?: true };

const conditions =
  /(?<!\x60)\x60(?:(ifdef|ifndef|elsif)\b[^\S\r\n]+[A-Za-z_][\w$]*|(else|endif)\b)/g;
const depthChange = (open?: string, close?: string) =>
  open === 'ifdef' || open === 'ifndef' ? 1 : close === 'endif' ? -1 : 0;

function numericRange(text: string): PortRange | null {
  const match = /^\[\s*(\d+)\s*:\s*(\d+)\s*\]$/.exec(text.trim());
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
  return { low: Math.min(a, b), width: Math.abs(a - b) + 1 };
}
function maskVerilogText(text: string) {
  return text.replace(/"(?:\\[\s\S]|[^"\\\r\n])*"|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*/g, (token) =>
    token.replace(/[^\r\n]/g, ' '),
  );
}
function matchingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/**
 * Read the ports of the top module from the Verilog text (ANSI-style header, numeric ranges only),
 * so that the list is useful before the first synthesis. Returns null when unsure.
 */
export function inspectPortDeclarations(project: Project) {
  for (const file of project.files.filter((item) => /\.(v|sv)$/i.test(item.name))) {
    const text = maskVerilogText(file.content).replace(/`define\b(?:\\\r?\n|[^\r\n])*/g, (line) =>
      line.replace(/[^\r\n]/g, ' '),
    );
    const header = [...text.matchAll(/(?<![\w$])module\s+([A-Za-z_][\w$]*)/g)].find(
      (match) => match[1] === project.top,
    );
    if (!header) continue;
    let cursor = header.index + header[0].length;
    while (/\s/.test(text[cursor] ?? '')) cursor++;
    if (text[cursor] === '#') {
      cursor = text.indexOf('(', cursor);
      if (cursor < 0) return null;
      cursor = matchingParen(text, cursor) + 1;
      if (cursor <= 0) return null;
      while (/\s/.test(text[cursor] ?? '')) cursor++;
    }
    if (text[cursor] !== '(') return null;
    const close = matchingParen(text, cursor);
    if (close < 0) return null;
    const body = text.slice(cursor + 1, close);
    let enclosingDepth = 0;
    let conditionalModule = false;
    for (const { index, 1: open, 2: end } of text.slice(0, cursor + 1).matchAll(conditions)) {
      enclosingDepth += depthChange(open, end);
      if (index < header.index) conditionalModule = enclosingDepth > 0;
    }
    const conditional =
      conditionalModule || enclosingDepth > 0 || [...body.matchAll(conditions)].length > 0;
    const items: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i <= body.length; i++) {
      const char = body[i];
      if (char === '(' || char === '[') depth++;
      else if (char === ')' || char === ']') depth--;
      else if ((char === ',' && depth === 0) || i === body.length) {
        items.push(body.slice(start, i));
        start = i + 1;
      }
    }
    const ports: PortDeclaration[] = [];
    let direction: PortSignal['direction'] | null = null;
    let conditionalDirection = false;
    let range: PortRange | null = null;
    let complete = true;
    for (const raw of items) {
      let scanned = 0;
      let optional = conditionalModule;
      let item = raw
        .replace(conditions, (directive, open: string, end: string, index: number) => {
          if (enclosingDepth > 0 && raw.slice(scanned, index).trim()) optional = true;
          enclosingDepth += depthChange(open, end);
          scanned = index + directive.length;
          return ' ';
        })
        .trim();
      if (enclosingDepth > 0 && raw.slice(scanned).trim()) optional = true;
      if (!item) continue;
      const lead = /^(input|output|inout)\b/.exec(item);
      if (lead) {
        direction = lead[1] as PortSignal['direction'];
        conditionalDirection = optional;
        range = null;
        item = item.slice(lead[0].length).trim();
        const bracket = /^(?:(?:wire|reg|logic|signed|unsigned)\s+)*(\[[^\]]*\])?/.exec(item);
        item = item.slice(bracket ? bracket[0].length : 0).trim();
        if (bracket?.[1]) {
          range = numericRange(bracket[1]);
          if (!range) {
            complete = false;
            direction = null;
          }
        }
      }
      const name = /^([A-Za-z_][A-Za-z0-9_$]*)\s*(?:=.*)?$/s.exec(item);
      if (direction && name)
        ports.push({
          name: name[1],
          direction,
          range,
          ...(optional || conditionalDirection ? { conditional: true } : {}),
        });
      else {
        complete = false;
        direction = null;
      }
    }
    return { declarations: ports, complete, conditional };
  }
  return null;
}

export function parsePortDeclarations(project: Project): PortDeclaration[] | null {
  const result = inspectPortDeclarations(project);
  return result?.complete && !result.conditional ? result.declarations : null;
}

export function expandPortDeclarations(ports: PortDeclaration[]): PortSignal[] {
  const signals: PortSignal[] = [];
  for (const { name, direction, range } of ports) {
    if (!range) signals.push({ name, direction });
    else
      for (let bit = 0; bit < range.width; bit++)
        signals.push({ name: `${name}[${range.low + bit}]`, direction });
  }
  return signals;
}

export function parsePortsFromSource(project: Project): PortSignal[] | null {
  const declarations = parsePortDeclarations(project);
  return declarations && expandPortDeclarations(declarations);
}
