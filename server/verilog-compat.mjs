// @ts-check
/** @typedef {import('../shared/types').Project} Project */
/** @typedef {import('../shared/types').SourceFile} SourceFile */

// Makes sources written for the vendor's tools digestible for Yosys without changing what the
// pupil sees in the editor: the rewrite happens only in the copy handed to synthesis.

/** Same length as the source, with comments and strings blanked, so offsets stay valid. */
function mask(/** @type {string} */ source) {
  // One pass: a regular expression for `/* … */` re-reads the whole file from every unclosed `/*`.
  const parts = [];
  const length = source.length;
  let at = 0;
  while (at < length) {
    const char = source[at];
    const next = source[at + 1];
    if (char === '/' && next === '/') {
      let end = source.indexOf('\n', at);
      if (end < 0) end = length;
      parts.push(' '.repeat(end - at));
      at = end;
    } else if (char === '/' && next === '*') {
      const close = source.indexOf('*/', at + 2);
      const end = close < 0 ? length : close + 2;
      parts.push(source.slice(at, end).replace(/[^\n]/g, ' '));
      at = end;
    } else if (char === '\\') {
      let end = at + 1;
      while (end < length && !/\s/.test(source[end])) end++;
      parts.push(' '.repeat(end - at));
      at = end;
    } else if (char === '"') {
      let end = at + 1;
      while (end < length && source[end] !== '"' && source[end] !== '\n')
        end += source[end] === '\\' ? 2 : 1;
      if (end < length && source[end] === '"') {
        parts.push(source.slice(at, end + 1).replace(/[^\n]/g, ' '));
        at = end + 1;
      } else {
        parts.push('"');
        at += 1;
      }
    } else {
      let end = at + 1;
      while (end < length && source[end] !== '/' && source[end] !== '"' && source[end] !== '\\')
        end++;
      parts.push(source.slice(at, end));
      at = end;
    }
  }
  return parts.join('');
}

export function hasProtectedVerilog(/** @type {SourceFile} */ file) {
  return (
    /\.(v|sv|vh|svh)$/i.test(file.name) && /\x60pragma[^\S\n]+protect\b/.test(mask(file.content))
  );
}

/** Hide macro definitions, including continued lines, from port rewrites. */
function maskDefinitions(/** @type {string} */ source, /** @type {string} */ masked) {
  const parts = [];
  let from = 0;
  for (const { index } of masked.matchAll(/(?<!\x60)\x60define\b/g)) {
    if (index < from) continue;
    let end = index;
    do {
      end = source.indexOf('\n', end + 1);
    } while (end >= 0 && /\\\r?$/.test(source.slice(end - 2, end)));
    if (end < 0) end = source.length;
    parts.push(masked.slice(from, index), masked.slice(index, end).replace(/[^\n]/g, '#'));
    from = end;
  }
  return parts.join('') + masked.slice(from);
}

/** Macro arguments can turn into identifiers through token pasting. */
function maskMacroArguments(
  /** @type {string} */ source,
  /** @type {Map<string, boolean>} */ functionMacros,
) {
  const parts = [];
  let from = 0;
  for (const match of source.matchAll(/(?<!\x60)\x60([A-Za-z_][\w$]*)\s*\(/g)) {
    if (match.index < from || functionMacros.get(match[1]) === false) continue;
    const start = match.index + match[0].length;
    let end = start;
    let depth = 1;
    while (end < source.length && depth) {
      const char = source[end++];
      if (char === '(') depth++;
      else if (char === ')') depth--;
    }
    parts.push(source.slice(from, start), source.slice(start, end).replace(/[^\n]/g, '#'));
    from = end;
  }
  return parts.join('') + source.slice(from);
}

/** A real constant may work in one context and fail synthesis in another. */
export function reportRealParameters(
  /** @type {Project} */ project,
  /** @type {(note: string) => void} */ report,
) {
  for (const file of project.files) {
    if (!/\.(v|sv|vh|svh)$/.test(file.name)) continue;
    const source = mask(file.content);
    const declaration =
      /\b(?:parameter|localparam)\s+(?:real\s+)?([A-Za-z_][\w$]*)\s*=\s*([^;,\n]*)/g;
    for (const match of source.matchAll(declaration)) {
      if (!/(?<![\w.$])\d[\d_]*(?:\.\d[\d_]*|[eE][+-]?\d+)/.test(match[2])) continue;
      const line = source.slice(0, match.index).split('\n').length;
      report(
        `${file.name}:${line}: Warning: параметр ${match[1]} содержит вещественное выражение. Если оно используется в несинтезируемой операции, укажите нужное преобразование в исходном коде.\n`,
      );
      break;
    }
  }
}

/** Applies the rewrites to every Verilog file of a project; `report` receives a note. */
export function compatibleProject(
  /** @type {Project} */ project,
  /** @type {(note: string) => void} */ report,
) {
  const systemVerilog = project.files.some((file) => file.name.endsWith('.sv'));
  const sources = new Map(
    project.files
      .filter((file) => !systemVerilog && /\.(v|vh)$/.test(file.name))
      .map((file) => [file.name, mask(file.content.replace(/^\uFEFF/, ''))]),
  );
  const functionMacros = new Map();
  for (const source of sources.values())
    for (const [, name, args] of source.matchAll(
      /(?<!\x60)\x60define[^\S\r\n]+([A-Za-z_][\w$]*)(\()?/g,
    ))
      functionMacros.set(name, !!args || functionMacros.get(name) === true);
  const files = project.files.map((original) => {
    // A file saved by Notepad starts with a byte-order mark that Yosys reads as an invalid token.
    const file =
      original.content.charCodeAt(0) === 0xfeff
        ? { ...original, content: original.content.slice(1) }
        : original;
    const masked = sources.get(file.name);
    if (masked === undefined) return file;
    // Preserve the port direction and let the compiler diagnose writes to inputs.
    const parts = [];
    const source = maskMacroArguments(maskDefinitions(file.content, masked), functionMacros);
    let from = 0;
    let first = -1;
    for (const match of source.matchAll(/(?<![\w$\x60])input(\s+)reg(?![\w$]|[^\S\n]*\x60\x60)/g)) {
      let before = match.index - 1;
      while (before >= 0 && /\s/.test(source[before])) before--;
      if (source.startsWith('\x60\x60', before - 1)) continue;
      const at = match.index + 'input'.length + match[1].length;
      if (first < 0) first = at;
      parts.push(file.content.slice(from, at), '   ');
      from = at + 3;
    }
    if (!from) return file;
    const text = parts.join('') + file.content.slice(from);
    const line = file.content.slice(0, first).split('\n').length;
    report(
      file.name +
        ':' +
        line +
        ': Warning: у входного порта опущено «reg», направление «input» сохранено.\n',
    );
    return { ...file, content: text };
  });
  // $readmemh("firmware.hex") names its file without a folder, and the vendor's tool looks
  // for it next to the sources. Memory images kept in a folder are offered at the top as well.
  const taken = new Set(files.map((file) => file.name));
  for (const file of [...files]) {
    const short = file.name.slice(file.name.lastIndexOf('/') + 1);
    if (/\.(hex|mem)$/.test(file.name) && short !== file.name && !taken.has(short)) {
      taken.add(short);
      files.push({ name: short, content: file.content });
    }
  }
  return { ...project, files };
}

/**
 * The command that reads one source file. A project with any SystemVerilog file is read as
 * SystemVerilog throughout, as the vendor's tool allows; every folder of the project is a
 * place to look for `include files, so sources kept in src/ find their headers.
 */
export function readCommand(/** @type {Project} */ project, /** @type {SourceFile} */ file) {
  const folders = new Set(
    project.files
      .filter((item) => item.name.includes('/'))
      .map((item) => item.name.slice(0, item.name.lastIndexOf('/'))),
  );
  const sv = project.files.some((item) => item.name.endsWith('.sv')) ? '-sv ' : '';
  return `read_verilog ${sv}-I. ${[...folders].map((folder) => `-I${folder} `).join('')}${file.name}`;
}
