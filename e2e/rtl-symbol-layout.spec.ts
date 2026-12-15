import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { require as tsxRequire } from 'tsx/cjs/api';
import { english } from '../src/i18n/en';
import type { GraphNode } from '../src/lib/netlist';
import type { YosysCell } from '../shared/types';
import { inspectSchematic } from './rtl-geometry';

// Playwright normally compiles JSX for component mounts, whereas this sheet needs React SVG.
const { getRtlSymbol, RtlSymbol } = tsxRequire(
  '../src/components/RtlSymbol.tsx',
  import.meta.url,
) as typeof import('../src/components/RtlSymbol');
const { setLanguage, registerEnglish } = tsxRequire(
  '../shared/i18n.ts',
  import.meta.url,
) as typeof import('../shared/i18n');

// Test the pin and caption envelopes separately from the router. Include widths that
// would be rare or expensive to synthesize in the end-to-end circuit examples.
const symbols: [string, Record<string, number>, YosysCell['parameters']?][] = [
  ['$and', { A: 8, B: 8, Y: 8 }],
  ['$or', { A: 32, B: 32, Y: 32 }],
  ['$xnor', { A: 256, B: 256, Y: 256 }],
  ['$logic_not', { A: 1024, Y: 1 }],
  ['$_BUF_', { A: 1, Y: 1 }],
  ['$reduce_xor', { A: 1024, Y: 1 }],
  ['$add', { A: 25, B: 1, Y: 25 }],
  ['$sub', { A: 128, B: 128, Y: 128 }, { A_SIGNED: 1, B_SIGNED: 1 }],
  ['$eq', { A: 25, B: 25, Y: 1 }],
  ['$eqx', { A: 64, B: 64, Y: 1 }, { A_SIGNED: 1, B_SIGNED: 1 }],
  ['$sshr', { A: 256, B: 8, Y: 256 }, { A_SIGNED: 1 }],
  ['$mux', { A: 16, B: 16, S: 1, Y: 16 }],
  ['$pmux', { A: 64, B: 1024, S: 16, Y: 64 }],
  ['$_NMUX_', { A: 1, B: 1, S: 1, Y: 1 }],
  ['$sdff', { D: 25, Q: 25, CLK: 1, SRST: 1 }, { SRST_VALUE: '0' }],
  ['$dffe', { D: 1, Q: 1, CLK: 1, EN: 1 }],
  ['$sdffce', { D: 128, Q: 128, CLK: 1, EN: 1, SRST: 1 }, { SRST_VALUE: '1'.repeat(128) }],
  ['$dffsre', { D: 128, Q: 128, CLK: 1, EN: 1, SET: 128, CLR: 128 }],
  ['$adlatch', { D: 32, Q: 32, EN: 1, ARST: 1 }, { ARST_VALUE: '1', ARST_POLARITY: 0 }],
  ['$_DFFSRE_NNNN_', { D: 1, Q: 1, E: 1, C: 1, S: 1, R: 1 }],
];

function renderSymbol([type, widths, parameters = {}]: (typeof symbols)[number], index: number) {
  const node: GraphNode = {
    id: type,
    name: index % 2 ? 'very_long_module_instance_with_a_numeric_suffix_123456' : type,
    kind: 'cell',
    type,
    source: [],
    ports: Object.entries(widths).map(([name, width]) => ({
      id: type + '.' + name,
      name,
      direction: name === 'Y' || name === 'Q' ? 'output' : 'input',
      bits: Array.from({ length: width }, (_, i) => i),
    })),
  };
  const spec = getRtlSymbol(node, {
    type,
    parameters,
    attributes: {},
    connections: {},
    port_directions: {},
  })!;
  const x = (index % 4) * 320 + (320 - spec.width) / 2;
  const y = Math.floor(index / 4) * 210 + (210 - spec.height) / 2;
  const svg = renderToStaticMarkup(createElement(RtlSymbol, { node, spec }));
  return `<g class="schematic-node" data-type="${type}" transform="translate(${x},${y})">${svg}</g>`;
}

async function fontFace(subset: string, range: string) {
  const font = await readFile(
    `node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-${subset}-wght-normal.woff2`,
  );
  return `@font-face {font-family: "JetBrains Mono Variable"; font-weight: 100 800;
    unicode-range: ${range}; src: url(data:font/woff2;base64,${font.toString('base64')})}`;
}

for (const lang of ['ru', 'en'] as const) {
  test(`RTL symbol labels clear outlines, wires and adjacent labels (${lang})`, async ({
    page,
  }, testInfo) => {
    const [styles, drawing, latin, cyrillic] = await Promise.all([
      readFile('src/styles.css', 'utf8'),
      readFile('src/components/schematic.css', 'utf8'),
      fontFace('latin', 'U+0000-00FF,U+2000-206F,U+2190-2199'),
      fontFace('cyrillic', 'U+0400-045F'),
    ]);
    if (lang === 'en') registerEnglish(english);
    setLanguage(lang);
    const sheet = symbols.map(renderSymbol).join('');
    setLanguage('ru');
    await page.setContent(`<style>${styles}${drawing}${latin}${cyrillic}</style>
      <body id="panel-rtl">
      <svg class="schematic-canvas" width="1280" height="${Math.ceil(symbols.length / 4) * 210}">
        <g>${sheet}</g>
      </svg></body>`);
    const { issues } = await page.evaluate(inspectSchematic);
    const violations = await page.locator('.schematic-node').evaluateAll((nodes) => {
      const failures: string[] = [];
      for (const node of nodes) {
        const bounds = node.querySelector('.rtl-hit-area')!.getBoundingClientRect();
        const body = node.querySelector('.rtl-symbol-body')!.getBoundingClientRect();
        for (const label of node.querySelectorAll('text')) {
          const r = label.getBoundingClientRect();
          const name = node.getAttribute('data-type') + ' ' + label.textContent;
          if (
            r.left < bounds.left ||
            r.top < bounds.top ||
            r.right > bounds.right ||
            r.bottom > bounds.bottom
          )
            failures.push('outside ELK bounds: ' + name);
          if (
            label.matches(
              '.rtl-pin-label, .rtl-symbol-caption, .rtl-instance-name, .rtl-reset-info',
            ) &&
            r.right > body.left &&
            r.left < body.right &&
            r.bottom > body.top &&
            r.top < body.bottom
          )
            failures.push('overlaps body: ' + name);
        }
      }
      return failures;
    });
    await page.screenshot({ fullPage: true, path: testInfo.outputPath('symbols.png') });
    expect([...issues, ...violations]).toEqual([]);
  });
}
