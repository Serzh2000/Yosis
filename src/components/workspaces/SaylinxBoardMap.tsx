import type { KeyboardEvent } from 'react';
import { saylinxResources, type SaylinxResource } from '../../../shared/saylinx-board';
import { t } from '../../lib/i18n';
import { resourceLabel } from '../../lib/saylinx-pins';

export type CellState = 'free' | 'assigned' | 'error' | 'warning';

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
  round?: boolean;
  text: string;
}

const column = (index: number, size: number, gap: number, start: number) =>
  start + index * (size + gap);

/** Positions on the board drawing, in viewBox units. */
function layout(): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  const byGroup = (group: SaylinxResource['group']) =>
    saylinxResources.filter((item) => item.group === group);
  byGroup('digit').forEach((item, i) =>
    cells.set(item.id, { x: column(i, 84, 10, 40), y: 34, w: 84, h: 76, text: String(i) }),
  );
  byGroup('segment').forEach((item, i) =>
    cells.set(item.id, {
      x: column(i, 84, 10, 40),
      y: 122,
      w: 84,
      h: 30,
      text: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'][i],
    }),
  );
  byGroup('led').forEach((item, i) =>
    cells.set(item.id, {
      x: column(i, 40, 18, 46),
      y: 190,
      w: 40,
      h: 40,
      round: true,
      text: `${i}`,
    }),
  );
  byGroup('button').forEach((item, i) =>
    cells.set(item.id, {
      x: column(i, 82, 10, 330),
      y: 190,
      w: 82,
      h: 40,
      text: item.label.split(' ')[0],
    }),
  );
  cells.set('clk', { x: 740, y: 190, w: 70, h: 40, text: '50 MHz' });
  cells.set('buzzer', { x: 826, y: 190, w: 40, h: 40, round: true, text: '♪' });
  cells.set('uart_rx', { x: 40, y: 262, w: 72, h: 30, text: 'RX' });
  cells.set('uart_tx', { x: 120, y: 262, w: 72, h: 30, text: 'TX' });
  cells.set('vga_hs', { x: 214, y: 262, w: 52, h: 30, text: 'HS' });
  cells.set('vga_vs', { x: 272, y: 262, w: 52, h: 30, text: 'VS' });
  (['r', 'g', 'b'] as const).forEach((channel, row) =>
    saylinxResources
      .filter((item) => item.id.startsWith(`vga_${channel}`))
      .forEach((item, i) =>
        cells.set(item.id, {
          x: column(i, 46, 4, 40),
          y: 326 + row * 38,
          w: 46,
          h: 32,
          text: `${channel.toUpperCase()}${i}`,
        }),
      ),
  );
  for (const [row, group] of (['gpio0', 'gpio1'] as const).entries())
    byGroup(group).forEach((item, i) =>
      cells.set(item.id, {
        x: column(Math.floor(i / 2), 32, 2, 340),
        y: 330 + row * 92 + (i % 2) * 34,
        w: 32,
        h: 30,
        text: String(i),
      }),
    );
  return cells;
}

const cells = layout();

export function SaylinxBoardMap({
  assigned,
  states,
  selected,
  mine,
  onSelect,
}: {
  /** Port name by board pin. */
  assigned: ReadonlyMap<string, string>;
  states: ReadonlyMap<string, CellState>;
  selected: string | undefined;
  /** Pins of the port chosen in the table, highlighted on the drawing. */
  mine: ReadonlySet<string>;
  onSelect: (id: string) => void;
}) {
  const press = (event: KeyboardEvent, id: string) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onSelect(id);
  };
  return (
    <svg
      className="saylinx-map"
      viewBox="0 0 940 540"
      role="group"
      aria-label={t('Схема платы Saylinx PIAX301-V2')}
    >
      <rect className="saylinx-map-board" x="8" y="8" width="924" height="524" rx="18" />
      <text className="saylinx-map-title" x="40" y="24">
        {t('Семисегментный индикатор: разряды и сегменты')}
      </text>
      <text className="saylinx-map-title" x="40" y="182">
        {t('Светодиоды')}
      </text>
      <text className="saylinx-map-title" x="330" y="182">
        {t('Кнопки')}
      </text>
      <text className="saylinx-map-title" x="740" y="182">
        {t('Тактовый генератор и зуммер')}
      </text>
      <text className="saylinx-map-title" x="40" y="254">
        UART
      </text>
      <text className="saylinx-map-title" x="214" y="254">
        VGA
      </text>
      <text className="saylinx-map-title" x="340" y="322">
        GPIO0
      </text>
      <text className="saylinx-map-title" x="340" y="414">
        GPIO1
      </text>
      {saylinxResources.map((resource) => {
        const cell = cells.get(resource.id);
        if (!cell) return null;
        const signal = assigned.get(resource.pin);
        const state = states.get(resource.pin) ?? (signal ? 'assigned' : 'free');
        const classes = [
          'saylinx-cell',
          state,
          selected === resource.id ? 'selected' : '',
          mine.has(resource.pin) ? 'mine' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const label = resourceLabel(resource);
        const name = resource.alias ? `${label} (${resource.alias})` : label;
        return (
          <g
            key={resource.id}
            className={classes}
            role="button"
            tabIndex={0}
            aria-pressed={selected === resource.id}
            aria-label={`${name}, ${resource.pin}${signal ? `, ${signal}` : ''}`}
            onClick={() => onSelect(resource.id)}
            onKeyDown={(event) => press(event, resource.id)}
          >
            <title>{`${name} · ${resource.pin}${signal ? ` · ${signal}` : ''}`}</title>
            <rect
              x={cell.x}
              y={cell.y}
              width={cell.w}
              height={cell.h}
              rx={cell.round ? cell.w / 2 : 5}
            />
            <text x={cell.x + cell.w / 2} y={cell.y + cell.h / 2 - (cell.w >= 60 ? 4 : 0)}>
              {cell.text}
            </text>
            {cell.w >= 60 && (
              <text
                className="saylinx-cell-pin"
                x={cell.x + cell.w / 2}
                y={cell.y + cell.h / 2 + 10}
              >
                {signal && signal.length <= 12 ? signal : resource.pin}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
