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

/** Hide definitions and function-like arguments using the macros visible at each token. */
function scanMacros(
  /** @type {string} */ filename,
  /** @type {Map<string, { raw: string, masked: string }>} */ sources,
  /** @type {Map<string, boolean>} */ macros,
  /** @type {Map<string, string>} */ scanned,
  /** @type {Set<string>} */ stack,
) {
  if (stack.has(filename)) return;
  const input = sources.get(filename);
  if (!input) return;
  stack.add(filename);
  const { raw, masked } = input;
  const protectedText = scanned.get(filename) ?? maskDefinitions(raw, masked);
  const parts = [];
  let from = 0;
  let skip = 0;
  /** @type {{ parent: boolean, taken: boolean }[]} */
  const conditions = [];
  let active = true;
  for (const match of masked.matchAll(/(?<!\x60)\x60([A-Za-z_][\w$]*)/g)) {
    if (match.index < skip) continue;
    const [, name] = match;
    const start = match.index + match[0].length;
    const tail = masked.slice(start);
    if (name === 'define') {
      skip = start;
      do {
        const newline = raw.indexOf('\n', skip);
        skip = newline < 0 ? raw.length : newline + 1;
      } while (skip < raw.length && /\\\r?\n$/.test(raw.slice(skip - 3, skip)));
      const def = /^[^\S\r\n]+([A-Za-z_][\w$]*)(\()?/u.exec(tail);
      if (active && def) macros.set(def[1], def[2] !== undefined);
    } else if (name === 'ifdef' || name === 'ifndef') {
      const symbol = /^[^\S\r\n]+([A-Za-z_][\w$]*)/.exec(tail)?.[1] ?? '';
      const taken = macros.has(symbol) === (name === 'ifdef');
      conditions.push({ parent: active, taken });
      active = active && taken;
    } else if (name === 'else' || name === 'elsif') {
      const branch = conditions.at(-1);
      if (!branch) continue;
      const symbol = /^[^\S\r\n]+([A-Za-z_][\w$]*)/.exec(tail)?.[1] ?? '';
      const take = name === 'else' || macros.has(symbol);
      active = branch.parent && !branch.taken && take;
      branch.taken ||= take;
    } else if (name === 'endif') {
      active = conditions.pop()?.parent ?? active;
    } else if (name === 'undef') {
      const symbol = /^[^\S\r\n]+([A-Za-z_][\w$]*)/.exec(tail)?.[1];
      if (active && symbol) macros.delete(symbol);
    } else if (name === 'include') {
      if (!active) continue;
      const include = /^[^\S\r\n]+"([^"\r\n]+)"/.exec(raw.slice(start))?.[1];
      if (!include) continue;
      const folders = new Set([
        '',
        ...[...sources.keys()].map((item) => item.slice(0, item.lastIndexOf('/') + 1)),
      ]);
      for (const folder of folders) {
        const target = folder + include.replace(/^\.\//, '');
        if (!sources.has(target)) continue;
        scanMacros(target, sources, macros, scanned, stack);
        break;
      }
    } else {
      if (active && macros.get(name) === false) continue;
      const paren = /^\s*\(/.exec(tail);
      if (!paren) continue;
      let end = start + paren[0].length;
      let depth = 1;
      while (end < masked.length && depth) {
        const char = masked[end++];
        if (char === '(') depth++;
        else if (char === ')') depth--;
      }
      parts.push(
        protectedText.slice(from, start),
        protectedText.slice(start, end).replace(/[^\n]/g, '#'),
      );
      from = end;
      skip = end;
    }
  }
  scanned.set(filename, parts.join('') + protectedText.slice(from));
  stack.delete(filename);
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
  const systemVerilog = usesSystemVerilog(project);
  const sources = new Map(
    (systemVerilog ? [] : project.files).map((file) => {
      const raw = file.content.replace(/^\uFEFF/, '');
      return [file.name, { raw, masked: mask(raw) }];
    }),
  );
  const macros = new Map([
    ['YOSYS', false],
    ['SYNTHESIS', false],
  ]);
  const scanned = new Map();
  for (const name of sources.keys())
    if (name.endsWith('.v')) scanMacros(name, sources, macros, scanned, new Set());
  for (const name of sources.keys())
    if (!scanned.has(name) && /\.s?vh$/.test(name))
      scanMacros(name, sources, new Map(), scanned, new Set());
  const files = project.files.map((original) => {
    // A file saved by Notepad starts with a byte-order mark that Yosys reads as an invalid token.
    const file =
      original.content.charCodeAt(0) === 0xfeff
        ? { ...original, content: original.content.slice(1) }
        : original;
    const source = scanned.get(file.name);
    if (source === undefined) return file;
    // Preserve the port direction and let the compiler diagnose writes to inputs.
    const parts = [];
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
  // A root alias lets a source find an image in a different folder. If the basename
  // is ambiguous, leave Yosys to resolve the path relative to the source file.
  const rootNames = new Set(files.map((file) => file.name.split('/')[0]));
  /** @type {Map<string, SourceFile | null>} */
  const images = new Map();
  for (const file of files) {
    if (!/\.(hex|mem)$/.test(file.name)) continue;
    const short = file.name.slice(file.name.lastIndexOf('/') + 1);
    images.set(short, images.has(short) ? null : file);
  }
  for (const [short, file] of images)
    if (file && !rootNames.has(short)) files.push({ name: short, content: file.content });
  return { ...project, files };
}

/** A project with a SystemVerilog file is SystemVerilog throughout, as the vendor's tool allows. */
export function usesSystemVerilog(/** @type {Project} */ project) {
  return project.files.some((file) => file.name.endsWith('.sv'));
}

/**
 * The commands that read the sources of a project: the same for the build, the laboratory, the
 * netlist of the simulation and the syntax check.
 *
 * A project written in Verilog is read file by file, as before. A project with a SystemVerilog
 * file goes through the full front end, `read_slang`: all of its sources in one command, because
 * a package, an interface or an import has to be seen together with the modules that use them.
 * In both cases every folder of the project is a place to look for `include files, so sources
 * kept in src/ find their headers.
 *
 * `slangThreads` is what keeps that front end off threads in the WASM build, which cannot start
 * them (see slang-threads.mjs); an empty string where the build has no threads to switch off.
 */
export function sourceCommands(
  /** @type {Project} */ project,
  /** @type {string} */ slangThreads = '',
) {
  const sources = project.files.filter((file) => /\.(v|sv)$/.test(file.name));
  const folders = new Set(
    project.files
      .filter((item) => item.name.includes('/'))
      .map((item) => item.name.slice(0, item.name.lastIndexOf('/'))),
  );
  const includes = `-I. ${[...folders].map((folder) => `-I${folder} `).join('')}`;
  if (!usesSystemVerilog(project))
    return sources.map((file) => `read_verilog ${includes}${file.name}`);
  return [`read_slang ${slangThreads}${includes}${sources.map((file) => file.name).join(' ')}`];
}
