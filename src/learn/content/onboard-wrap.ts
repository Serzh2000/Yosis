// Any task of the books on a real board, without a word written by hand for it: a second module
// stands round the learner's own and joins its ports to the buttons, LEDs, clock and UART. Few
// input bits are held by the buttons; more than that are counted up press by press, and the LEDs
// show them. Pure, no React.
import { boards } from '../../../shared/boards';
import type { Project, SimulationConfig } from '../../../shared/types';
import { parsePortDeclarations } from '../../../shared/verilog-ports';
import { t } from '../../lib/i18n';
import { boardConstraints, type OnBoardId } from './onboard';

export type ClockSpeed = 'slow' | 'fast' | 'full';
export const clockSpeeds: { id: ClockSpeed; hz: number | null; label: string }[] = [
  { id: 'slow', hz: 2, label: t('2 Гц — видно каждый такт') },
  { id: 'fast', hz: 1000, label: t('1 кГц') },
  { id: 'full', hz: null, label: t('Такт платы без деления') },
];

export interface Wrapped {
  project: Project;
  /** What to press and what to watch, one line each. */
  notes: string[];
  clocked: boolean;
  speed: ClockSpeed;
}
export type WrapResult = Wrapped | { problem: string };

interface Signal {
  name: string;
  width: number;
}
const bits = (items: Signal[]) => items.reduce((sum, item) => sum + item.width, 0);
const names = (items: Signal[]) => items.map((item) => item.name).join(', ');
const vector = (width: number) => (width > 1 ? `[${width - 1}:0] ` : '');
const slice = (name: string, from: number, width: number, total: number) =>
  total === 1 ? name : width === 1 ? `${name}[${from}]` : `${name}[${from + width - 1}:${from}]`;
const uartName = { rx: /^(uart_)?rxd?$/i, tx: /^(uart_)?txd?$/i };

/** `[WIDTH-1:0]` read with the parameter's own default: the wrapper keeps the defaults. */
function withDefaultWidths(design: Project): Project {
  return {
    ...design,
    files: design.files.map((file) => {
      const defaults = new Map(
        [
          ...file.content.matchAll(
            /\bparameter\s+(?:integer\s+|int\s+)?(\w+)\s*=\s*(\d+)\s*[,);]/g,
          ),
        ].map((match) => [match[1]!, Number(match[2])]),
      );
      return {
        ...file,
        content: file.content.replace(
          /\[\s*(\w+)\s*(-\s*1\s*)?:\s*0\s*\]/g,
          (range, name: string, minusOne?: string) => {
            const value = defaults.get(name);
            return value === undefined ? range : `[${value - (minusOne ? 1 : 0)}:0]`;
          },
        ),
      };
    }),
  };
}

export function wrapForBoard(
  design: Project,
  config: Pick<SimulationConfig, 'clock' | 'reset' | 'resetActiveLow'>,
  board: OnBoardId,
  wantedSpeed?: ClockSpeed,
): WrapResult {
  const declared = parsePortDeclarations(withDefaultWidths(design));
  if (!declared?.length)
    return {
      problem: t(
        'Порты модуля {top} прочитать не получилось. Проверьте заголовок модуля: ширины портов должны быть числами.',
        { top: design.top },
      ),
    };
  if (declared.some((port) => port.direction === 'inout'))
    return { problem: t('Двунаправленные порты на плату автоматически не выводятся.') };

  const info = boards[board];
  const ports = declared.map((port) => ({
    name: port.name,
    width: port.range?.width ?? 1,
    input: port.direction === 'input',
  }));
  const clock = ports.find((port) => port.input && port.name === config.clock);
  const reset = ports.find((port) => port.input && port.name === config.reset);
  const rx = ports.find((port) => port.input && port.width === 1 && uartName.rx.test(port.name));
  const tx = ports.find((port) => !port.input && port.width === 1 && uartName.tx.test(port.name));
  const data = ports.filter(
    (port) => port.input && port !== clock && port !== reset && port !== rx,
  );
  const outputs = ports.filter((port) => !port.input && port !== tx);
  const inBits = bits(data);
  const outBits = bits(outputs);
  const leds = info.leds.length;
  const free = info.buttons.length - (reset ? 1 : 0);
  const stepping = inBits > free;
  if (stepping && free < 1)
    return { problem: t('На плате не хватает кнопок для входов этого модуля.') };

  const speed = wantedSpeed ?? (rx || tx ? 'full' : 'slow');
  const hz = clockSpeeds.find((item) => item.id === speed)!.hz;
  const paged = outBits > leds;
  const outSlots = Math.min(outBits, leds);
  const inSlots = stepping ? Math.min(inBits, leds - outSlots) : 0;
  const inputsFit = inSlots === inBits;

  const notes: string[] = [];
  const body: string[] = [];
  const connections = new Map<string, string>();
  const usedButtons = reset ? info.buttons.length : stepping ? free : inBits;
  const needsBoardClock = !!clock || stepping || paged;

  if (usedButtons)
    body.push(
      `// Кнопка нажата = 1 (на этой плате нажатая даёт ${info.buttonsActiveLow ? 0 : 1}).`,
      `wire ${vector(usedButtons)}press = ${info.buttonsActiveLow ? '~' : ''}key;`,
    );
  const press = (at: number) => (usedButtons === 1 ? 'press' : `press[${at}]`);

  if (clock) {
    if (hz === null) connections.set(clock.name, 'board_clk');
    else {
      const half = Math.round((info.clockMHz * 1e6) / (2 * hz));
      const width = Math.ceil(Math.log2(half));
      body.push(
        `// ${info.clockMHz} МГц делим до ${hz} Гц, чтобы такты было видно.`,
        `reg [${width - 1}:0] div = 0;`,
        `reg slow = 0;`,
        `always @(posedge board_clk)`,
        `    if (div == ${width}'d${half - 1}) begin div <= 0; slow <= ~slow; end`,
        `    else div <= div + 1'b1;`,
      );
      connections.set(clock.name, 'slow');
    }
    notes.push(
      hz === null
        ? t('{port} — такт платы, {mhz} МГц.', { port: clock.name, mhz: info.clockMHz })
        : t('{port} — такт {hz} Гц из такта платы.', { port: clock.name, hz }),
    );
  }
  if (reset) {
    const at = info.buttons.length - 1;
    connections.set(reset.name, config.resetActiveLow ? `~${press(at)}` : press(at));
    notes.push(t('S{n} — сброс {port}.', { n: at + 1, port: reset.name }));
  }
  if (rx) {
    connections.set(rx.name, 'uart_rx');
    notes.push(t('{port} — приём по UART платы.', { port: rx.name }));
  }
  if (tx) {
    connections.set(tx.name, 'uart_tx');
    notes.push(t('{port} — передача по UART платы.', { port: tx.name }));
  }

  if (!stepping) {
    let at = 0;
    for (const port of data) {
      const own = Array.from({ length: port.width }, (_, bit) => press(at + bit));
      connections.set(port.name, port.width === 1 ? own[0]! : `{${[...own].reverse().join(', ')}}`);
      notes.push(
        port.width === 1
          ? t('S{n} — {port}.', { n: at + 1, port: port.name })
          : t('{port}: младший бит — S1, старший — S2.', { port: port.name }),
      );
      at += port.width;
    }
  }

  // Which values the buttons count: with two free buttons the first port has a button of its own.
  const groups = !stepping
    ? []
    : free > 1 && data.length > 1
      ? [data.slice(0, 1), data.slice(1)]
      : [data];
  if (needsBoardClock && (stepping || paged))
    body.push(
      `// Отсчёт: опрос кнопок раз в 10 мс без дребезга${paged ? ' и смена половин ответа' : ''}.`,
      `reg [25:0] tick = 0;`,
      `always @(posedge board_clk) tick <= tick + 1'b1;`,
    );
  if (stepping) {
    body.push(
      `reg ${vector(groups.length)}was = 0;`,
      ...groups.map((group, at) => `reg ${vector(bits(group))}value${at + 1} = 0;`),
      `always @(posedge board_clk)`,
      `    if (&tick[17:0]) begin`,
    );
    groups.forEach((group, at) => {
      const was = groups.length === 1 ? 'was' : `was[${at}]`;
      body.push(
        `        ${was} <= ${press(at)};`,
        `        if (${press(at)} && !${was}) value${at + 1} <= value${at + 1} + 1'b1;`,
      );
      let from = 0;
      for (const port of group) {
        connections.set(port.name, slice(`value${at + 1}`, from, port.width, bits(group)));
        from += port.width;
      }
      notes.push(t('S{n} прибавляет 1 к {ports}.', { n: at + 1, ports: names(group) }));
    });
    body.push(`    end`);
  }

  for (const port of outputs) body.push(`wire ${vector(port.width)}out_${port.name};`);
  for (const port of outputs) connections.set(port.name, `out_${port.name}`);
  body.push(
    `${design.top} dut (`,
    ports.map((port) => `    .${port.name}(${connections.get(port.name) ?? ''})`).join(',\n'),
    `);`,
  );

  const ledParts: string[] = [];
  let used = 0;
  if (outBits) {
    const all = [...outputs].reverse().map((port) => `out_${port.name}`);
    body.push(`wire ${vector(outBits)}result = {${all.join(', ')}};`);
    if (paged) {
      const high = outBits - leds;
      const top =
        high === leds
          ? slice('result', leds, high, outBits)
          : `{${leds - high}'b0, ${slice('result', leds, high, outBits)}}`;
      ledParts.push(`(tick[25] ? ${top} : ${slice('result', 0, leds, outBits)})`);
      notes.push(
        t(
          'Бит ответа больше, чем светодиодов: LED0–LED{last} по очереди показывают младшие и старшие.',
          {
            last: leds - 1,
          },
        ),
      );
    } else {
      ledParts.push('result');
      let at = 0;
      for (const port of outputs) {
        notes.push(
          port.width === 1
            ? t('LED{n} — {port}.', { n: at, port: port.name })
            : t('LED{from}–LED{to} — {port}, младший бит первый.', {
                from: at,
                to: at + port.width - 1,
                port: port.name,
              }),
        );
        at += port.width;
      }
    }
    used = outSlots;
  }
  const inputBus = groups.length
    ? `{${groups
        .map((_, at) => `value${at + 1}`)
        .reverse()
        .join(', ')}}`
    : '';
  const spare = leds - used;
  if (stepping && inputsFit) {
    if (spare > inSlots) ledParts.unshift(`${spare - inSlots}'b0`);
    ledParts.unshift(inputBus);
    notes.push(
      t('LED{from}–LED{to} показывают набранный вход.', {
        from: leds - inSlots,
        to: leds - 1,
      }),
    );
  } else if (used < leds && outBits) ledParts.unshift(`${leds - used}'b0`);

  if (ledParts.length) {
    let shown = ledParts.length > 1 ? `{${ledParts.join(', ')}}` : ledParts[0]!;
    if (stepping && !inputsFit) {
      // Not enough LEDs for both: while a counting button is held, they show the input.
      const held = groups.map((_, at) => press(at)).join(' | ');
      const low = Math.min(inBits, leds);
      body.push(`wire ${vector(inBits)}typed = ${inputBus};`);
      const input = low < leds ? `{${leds - low}'b0, typed}` : slice('typed', 0, leds, inBits);
      shown = `(${held}) ? ${input} : ${shown}`;
      notes.push(t('Пока кнопка счёта нажата, светодиоды показывают вход.'));
    }
    body.push(
      `// Светодиод горит = 1 (на этой плате он горит при ${info.ledsActiveLow ? 0 : 1} на выводе).`,
      info.ledsActiveLow ? `assign led = ~(${shown});` : `assign led = ${shown};`,
    );
  }

  const outerPorts: string[] = [];
  const pins: { signal: string; pin: string; pull?: 'UP' | 'DOWN' }[] = [];
  if (needsBoardClock) {
    outerPorts.push('input wire board_clk');
    pins.push({ signal: 'board_clk', pin: info.clock });
  }
  if (usedButtons) {
    outerPorts.push(`input wire ${vector(usedButtons)}key`);
    info.buttons.slice(0, usedButtons).forEach((pin, at) =>
      pins.push({
        signal: usedButtons === 1 ? 'key' : `key[${at}]`,
        pin,
        pull: info.buttonsActiveLow ? 'UP' : 'DOWN',
      }),
    );
  }
  if (rx) {
    outerPorts.push('input wire uart_rx');
    pins.push({ signal: 'uart_rx', pin: info.uart!.rx });
  }
  if (tx) {
    outerPorts.push('output wire uart_tx');
    pins.push({ signal: 'uart_tx', pin: info.uart!.tx });
  }
  if (ledParts.length) {
    outerPorts.push(`output wire ${vector(leds)}led`);
    info.leds.forEach((pin, at) => pins.push({ signal: `led[${at}]`, pin }));
  }

  const wrapper = [
    `// Обвязка для платы ${info.name}: твой модуль ${design.top} не меняется.`,
    `module onboard_top (`,
    `    ${outerPorts.join(',\n    ')}`,
    `);`,
    ...body
      .join('\n')
      .split('\n')
      .map((line) => (line ? `    ${line}` : line)),
    `endmodule`,
    '',
  ].join('\n');

  return {
    clocked: !!clock,
    speed,
    notes,
    project: {
      name: design.name,
      top: 'onboard_top',
      board,
      files: [
        ...design.files.filter((file) => /\.(v|sv|vh|svh|mem|hex)$/i.test(file.name)),
        { name: 'onboard.v', content: wrapper },
        { name: 'board.cst', content: boardConstraints(board, pins) },
      ],
    },
  };
}
