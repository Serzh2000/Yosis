/**
 * Что в записи на Verilog-2001 меняется на SystemVerilog, а что остаётся как есть. Так листинг
 * урока не пишут дважды: то, что выводится механически, выводится здесь, а вручную задают
 * только двойники там, где меняется смысл (автомат на enum, защёлка, функция).
 */
import type { Project } from '../../shared/types';

/** Столько знаков помещается в карточку листинга на телефоне (как и в tests/learn-listings.ts). */
const CARD_COLUMNS = 42;

/** Строка кода без комментария в конце: `//` внутри кавычек комментарием не считается. */
function splitComment(line: string): [string, string] {
  let quote = '';
  for (let at = 0; at < line.length; at++) {
    const char = line[at];
    if (quote) {
      if (char === '\\') at++;
      else if (char === quote) quote = '';
    } else if (char === '"') quote = char;
    else if (char === '/' && line[at + 1] === '/') return [line.slice(0, at), line.slice(at)];
  }
  return [line, ''];
}

/** `input wire`, `output reg`: тип порта заменяется, направление остаётся. */
function typedPorts(code: string): string {
  return code.replace(/\b(input|output)(\s+)(wire|reg)\b/g, '$1$2logic');
}

/** Порты заголовка без типа получают `logic`; порт с типом не трогается. */
function untypedPorts(header: string): string {
  return header.replace(
    /\b(input|output)(\s+)(?!(?:wire|reg|logic|bit|signed|unsigned|var)\b)(\[[^\]]*\]\s*)?([A-Za-z_]\w*)/g,
    (_match, direction: string, gap: string, bits: string | undefined, name: string) =>
      `${direction}${gap}logic ${bits ?? ''}${name}`,
  );
}

/** Заголовок модуля с портами: от `module` до `);`. */
const HEADER = /\bmodule\s+([A-Za-z_]\w*)(\s*#\s*\([\s\S]*?\))?\s*\(([\s\S]*?)\)\s*;/g;

/** Порты через запятую вне скобок и квадратных скобок. */
function portItems(ports: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < ports.length; at++) {
    const char = ports[at];
    if (char === '[' || char === '(' || char === '{') depth++;
    else if (char === ']' || char === ')' || char === '}') depth--;
    else if (char === ',' && depth === 0) {
      items.push(ports.slice(start, at));
      start = at + 1;
    }
  }
  items.push(ports.slice(start));
  return items;
}

/**
 * В заголовке порты без типа получают `logic`. Заголовок в одну строку, который от этого не
 * влезает в карточку, раскладывается по порту на строку.
 */
function headers(code: string): string {
  return code.replace(HEADER, (whole, name: string, params: string | undefined, ports: string) => {
    const typed = untypedPorts(ports);
    const open = `module ${name}${params ?? ''} (${typed});`;
    if (!whole.includes('\n') && open.length <= CARD_COLUMNS) return open;
    if (whole.includes('\n')) return whole.replace(ports, typed);
    const items = portItems(typed).map((item) => item.trim());
    const last = items.length - 1;
    return `module ${name}${params ?? ''} (\n${items.map((item, at) => `    ${item}${at === last ? '' : ','}`).join('\n')}\n);`;
  });
}

/**
 * `wire name = expr;` — провод вместе с его источником. На SystemVerilog так пишут переменную
 * и её assign: одна строка превратилась бы в переменную с начальным значением, а это другое.
 */
function netWithDriver(line: string): string {
  const head = /^(\s*)wire((?:\s+signed)?(?:\s+\[[^\]]*\])?)\s+([A-Za-z_]\w*)\s*=/.exec(line);
  if (!head) return line;
  const [indent, bits] = [head[1], head[2] ?? ''];
  const rest = line.slice(head[0].length);
  // Выражение продолжается на следующих строках: его строки остаются на своих местах.
  if (!/^[^;]*;\s*$/.test(rest))
    return `${indent}logic${bits} ${head[3]};\n${indent}assign ${head[3]} =${rest}`;
  // Запятая внутри скобок — часть выражения (`{a, b}`, `f(x, y)`), а не конец очередного имени.
  const items = portItems(`${head[3]} =${rest}`.replace(/;\s*$/, '')).map((item) => item.trim());
  // Что-то сложнее списка `имя = выражение` остаётся как написано.
  if (items.some((item) => !/^[A-Za-z_]\w*\s*=/.test(item))) return line;
  return [
    `${indent}logic${bits} ${items.map((item) => item.split('=')[0].trim()).join(', ')};`,
    ...items.map((item) => `${indent}assign ${item};`),
  ].join('\n');
}

/** Объявления: `reg` и `wire` становятся `logic`; `inout wire` остаётся — у шины может быть несколько источников. */
function declarations(code: string): string {
  return code
    .replace(/\breg\b/g, 'logic')
    .replace(/(?<!inout\s+)\bwire\b/g, 'logic')
    .replace(/\binteger\b/g, 'int');
}

/** `always @` по смыслу: фронт такта — `always_ff`, всё остальное — `always_comb`. */
function always(code: string): string {
  return code
    .replace(/\balways\s*@\s*\(\s*(posedge|negedge)\b([^)]*)\)/g, 'always_ff @($1$2)')
    .replace(/\balways\s*@(?:\s*\([^)]*\)|\s*\*)/g, 'always_comb');
}

/** Строка `always_ff`, которая стала длиннее карточки, ломится после `or`. */
function withinCard(code: string): string {
  return code
    .split('\n')
    .map((line) => {
      const match = /^(\s*)always_ff @\((?:posedge|negedge) \w+ or \w+ \w+\).*$/.exec(line);
      if (!match || line.length <= CARD_COLUMNS) return line;
      const [head, tail] = line.split(' or ');
      return `${head} or\n${match[1].padEnd(match[1].length + 'always_ff @('.length)}${tail}`;
    })
    .join('\n');
}

/** Листинг на Verilog-2001 как он записывается на SystemVerilog. */
export function toSystemVerilog(code: string): string {
  const lines = code.split('\n').map((line) => {
    const [text, comment] = splitComment(line);
    const done = declarations(typedPorts(netWithDriver(text)));
    return !comment || !done || done.endsWith(' ') ? done + comment : `${done} ${comment}`;
  });
  return withinCard(always(headers(lines.join('\n'))));
}

/** Есть ли в коде (вне комментариев) то, что пишут только на Verilog-2001. */
export function hasVerilogOnlySyntax(code: string): boolean {
  const text = code
    .split('\n')
    .map((line) => splitComment(line)[0])
    .join('\n');
  return (
    /\balways\s*@/.test(text) ||
    /\b(input|output)\s+(wire|reg)\b/.test(text) ||
    /\breg\b/.test(text) ||
    /(?<!inout\s+)\bwire\b/.test(text) ||
    /\binteger\b/.test(text)
  );
}

/**
 * Проект на Verilog как тот же проект на SystemVerilog: файл `.v` становится файлом `.sv`, его
 * читает фронтенд SystemVerilog; остальные файлы остаются как были.
 */
export function projectInSystemVerilog(project: Project): Project {
  const files = project.files.map((file) =>
    file.name.endsWith('.v')
      ? { ...file, name: `${file.name.slice(0, -2)}.sv`, content: toSystemVerilog(file.content) }
      : file,
  );
  return { ...project, files };
}

/**
 * Текст урока, где язык назван или показан кусочком кода: «always @(posedge clk)» в шпалах
 * становится «always_ff @(posedge clk)», имя языка — SystemVerilog. Имя симулятора Icarus
 * Verilog и название стандарта (Verilog-2001) остаются. Шпала с объявлением вместе с
 * присваиванием («wire x = y») правилу не поддаётся: такую пишут заново, двойником.
 */
export function proseInSystemVerilog(text: string): string {
  const named = text.replace(/(?<!Icarus )\bVerilog\b(?![\w-])/g, 'SystemVerilog');
  return named
    .split(/(`[^`]+`)/)
    .map((part, at) => (at % 2 ? `\`${span(part.slice(1, -1))}\`` : always(part)))
    .join('');
}

/** Кусочек кода в тексте урока: та же замена, что и в листинге, но одной строкой. */
function span(code: string): string {
  return /^\s*(?:inout\s+)?wire\b[^;]*=/.test(code)
    ? code
    : declarations(typedPorts(untypedPorts(always(code))));
}
