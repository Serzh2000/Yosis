import type { Project } from './types';

type PortRange = { low: number; width: number };
type PortSignal = { name: string; direction: 'input' | 'output' | 'inout' };
type PortDeclaration = PortSignal & { range: PortRange | null | undefined; conditional?: true };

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

function portItems(text: string) {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (char === '(' || char === '[' || char === '{') depth++;
    else if (char === ')' || char === ']' || char === '}') depth--;
    else if ((char === ',' && depth === 0) || i === text.length) {
      items.push(text.slice(start, i));
      start = i + 1;
    }
  }
  return items;
}

function readPortItems(text: string, enclosingDepth: number, conditionalModule: boolean) {
  const declarations: PortDeclaration[] = [];
  const bare = new Set<string>();
  let direction: PortSignal['direction'] | null = null;
  let conditionalDirection = false;
  let range: PortDeclaration['range'] = null;
  let complete = true;
  for (const raw of portItems(text)) {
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
      const bracket =
        /^(?:(?:wire|tri|uwire|var|reg|logic|bit|signed|unsigned)(?![\w$])\s*)*(\[[^\]]*\])?/.exec(
          item,
        );
      item = item.slice(bracket ? bracket[0].length : 0).trim();
      if (bracket?.[1]) {
        range = numericRange(bracket[1]) ?? undefined;
        if (!range) complete = false;
      }
    }
    const name = /^([A-Za-z_][\w$]*)\s*(?:=.*)?$/s.exec(item);
    if (direction && name)
      declarations.push({
        name: name[1],
        direction,
        range,
        ...(optional || conditionalDirection ? { conditional: true } : {}),
      });
    else {
      if (!optional && /^[A-Za-z_][\w$]*$/.test(item)) bare.add(item);
      complete = false;
      direction = null;
    }
  }
  return { declarations, complete, bare };
}

/**
 * Read top-level port directions before synthesis. Nonliteral widths are left unresolved.
 */
export function inspectPortDeclarations(project: Project) {
  for (const file of project.files.filter((item) => /\.(v|sv)$/i.test(item.name))) {
    const text = maskVerilogText(file.content).replace(/`define\b(?:\\\r?\n|[^\r\n])*/g, (line) =>
      line.replace(/[^\r\n]/g, ' '),
    );
    const header = [
      ...text.matchAll(/(?<![\w$])module\s+(?:(?:automatic|static)\s+)?([A-Za-z_][\w$]*)/g),
    ].find((match) => match[1] === project.top);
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
    const headerConditions = [...body.matchAll(conditions)];
    let conditional = conditionalModule || enclosingDepth > 0 || headerConditions.length > 0;
    const { declarations, complete, bare } = readPortItems(body, enclosingDepth, conditionalModule);
    if (!bare.size || declarations.length) return { declarations, complete, conditional };

    // Task and function arguments are not module ports.
    const moduleBody = text
      .slice(close + 1)
      .split(/\bendmodule\b/, 1)[0]
      .replace(/\b(task|function|class)\b[\s\S]*?\bend\1\b/g, (local) =>
        local.replace(/[^\r\n]/g, ' '),
      );
    const directives = [...moduleBody.matchAll(conditions)];
    const statements = moduleBody.replace(conditions, (token) => ' '.repeat(token.length));
    for (const [, open, end] of headerConditions) enclosingDepth += depthChange(open, end);
    let directive = 0;
    const ports = new Map<string, PortDeclaration>();
    for (const match of statements.matchAll(
      /(?<=;)\s*(?:\(\*[\s\S]*?\*\)\s*)*((?:input|output|inout)\b[^;]*)/g,
    )) {
      const start = match.index + match[0].length - match[1].length;
      while (directive < directives.length && directives[directive].index < start) {
        const [, open, end] = directives[directive++];
        enclosingDepth += depthChange(open, end);
      }
      const declaration = moduleBody.slice(start, match.index + match[0].length);
      for (const port of readPortItems(declaration, enclosingDepth, conditionalModule)
        .declarations) {
        if (!bare.has(port.name)) continue;
        if (ports.has(port.name)) port.conditional = true;
        conditional ||= !!port.conditional;
        ports.set(port.name, port);
      }
    }
    return {
      declarations: [...ports.values()],
      complete:
        ports.size === bare.size &&
        bare.size === portItems(body).filter((item) => item.trim()).length &&
        [...ports.values()].every(({ range }) => range !== undefined),
      conditional,
    };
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
    if (range === null) signals.push({ name, direction });
    else if (range)
      for (let bit = 0; bit < range.width; bit++)
        signals.push({ name: `${name}[${range.low + bit}]`, direction });
  }
  return signals;
}

export function parsePortsFromSource(project: Project): PortSignal[] | null {
  const declarations = parsePortDeclarations(project);
  return declarations && expandPortDeclarations(declarations);
}
