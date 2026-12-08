import { memo, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { partForPin } from '../lib/board-parts';
import { t } from '../lib/i18n';
import { packagePins, pinPosition } from '../lib/pin-planner';
import { CanvasViewport } from './CanvasViewport';
import './pin-package-map.css';

const MAP_X = 60;
const MAP_Y = 9;
const MAP_WIDTH = 820;
const MAP_HEIGHT = 718;
const NO_SIGNALS: readonly string[] = [];
const arrowDirection = new Map([
  ['ArrowRight', [1, 0]],
  ['ArrowLeft', [-1, 0]],
  ['ArrowUp', [0, -1]],
  ['ArrowDown', [0, 1]],
]);

const pads = packagePins.map((pin) => {
  const { x, y, side } = pinPosition(pin.number);
  const horizontal = side === 'left' || side === 'right';
  const near = side === 'left' || side === 'top';
  const labelX = x + (horizontal ? (near ? -29 : 29) : 0);
  const labelY = y + (horizontal ? 4 : near ? -26 : 35);
  return {
    pin,
    part: partForPin(pin.number),
    x,
    y,
    width: horizontal ? 36 : 16,
    height: horizontal ? 16 : 36,
    labelX,
    labelY,
    noteX: horizontal ? labelX + (near ? -17 : 17) : labelX + 4,
    noteY: horizontal ? labelY : labelY + (near ? -13 : 11),
    vertical: !horizontal,
    end: side === 'left' || side === 'bottom',
  };
});

export function pinMapFocus(number: number, scale: number, key: string | number) {
  const { x, y } = pinPosition(number);
  return { x: x + MAP_X, y: y + MAP_Y, scale, key };
}

const PinPad = memo(function PinPad({
  pad,
  signals,
  unmatchedLabel,
  selected,
  draft,
  linked,
  faded,
  tabStop,
  inspectable,
  mobile,
}: {
  pad: (typeof pads)[number];
  signals: readonly string[];
  unmatchedLabel?: string;
  selected: boolean;
  draft: boolean;
  linked: boolean;
  faded: boolean;
  tabStop: boolean;
  inspectable: boolean;
  mobile: boolean;
}) {
  const { pin, part, x, y, width, height, labelX, labelY, noteX, noteY, vertical, end } = pad;
  const label = [
    `${t('Вывод')} ${pin.number}`,
    pin.bank === undefined ? '' : `Bank ${pin.bank}`,
    pin.label,
    pin.io ? [pin.io, ...pin.functions].join('/') : '',
    unmatchedLabel,
    signals.join(', '),
    draft ? t('Черновик назначения') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const note = part?.caption ?? signals[0];
  const canActivate = !pin.reserved || inspectable;

  return (
    <g
      data-no-pan
      data-package-pin={pin.number}
      role="button"
      tabIndex={canActivate && tabStop ? 0 : -1}
      aria-disabled={!canActivate || undefined}
      aria-label={label}
      aria-pressed={!pin.reserved ? selected : undefined}
      className={[
        'package-pin',
        `bank-${pin.bank ?? 'none'}`,
        pin.reserved ? 'unavailable' : '',
        faded ? 'faded' : '',
        signals.length ? 'assigned' : '',
        unmatchedLabel ? 'unmatched' : '',
        selected ? 'chosen' : '',
        draft ? 'draft' : '',
        linked ? 'linked' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <title>{label}</title>
      {mobile && (
        <rect
          className="pin-hit"
          x={x - (vertical ? 9.5 : width / 2 + 8)}
          y={y - (vertical ? height / 2 + 8 : 9.5)}
          width={vertical ? 19 : width + 16}
          height={vertical ? height + 16 : 19}
        />
      )}
      <rect
        className="pin-pad"
        x={x - width / 2}
        y={y - height / 2}
        width={width}
        height={height}
        rx="2"
      />
      <text className="pin-pad-number" x={labelX} y={labelY} textAnchor="middle">
        {pin.number}
      </text>
      {signals.length > 0 && <circle className="pin-pad-dot" cx={x} cy={y} r="3" />}
      {note && (
        <text
          className={`pin-pad-note${part ? ' pin-pad-part' : ''}`}
          x={vertical ? 0 : noteX}
          y={vertical ? 0 : noteY}
          transform={vertical ? `translate(${noteX} ${noteY}) rotate(-90)` : undefined}
          textAnchor={end ? 'end' : 'start'}
        >
          {note.length > 11 ? `${note.slice(0, 10)}…` : note}
        </text>
      )}
    </g>
  );
});

function targetPad(target: EventTarget) {
  const value = (target as Element).closest('[data-package-pin]')?.getAttribute('data-package-pin');
  return value ? pads[Number(value) - 1] : undefined;
}

export const PinPackageMap = memo(function PinPackageMap({
  assignments,
  unmatchedOwners,
  portsVerified,
  selectedPin,
  hasDraft,
  selectedSignal,
  bank,
  focus,
  onSelect,
  onInspect,
  mobile = false,
}: {
  assignments: ReadonlyMap<number, readonly string[]>;
  unmatchedOwners: ReadonlySet<string>;
  portsVerified: boolean;
  selectedPin: number | null;
  hasDraft: boolean;
  selectedSignal?: string;
  bank: number | null;
  focus?: ReturnType<typeof pinMapFocus>;
  onSelect: (number: number) => void;
  onInspect?: (number: number) => void;
  mobile?: boolean;
}) {
  const [focusedPin, setFocusedPin] = useState<number>();
  function activate(pad: (typeof pads)[number]) {
    if (pad.pin.reserved) onInspect?.(pad.pin.number);
    else onSelect(pad.pin.number);
  }
  function handleClick(event: MouseEvent<SVGGElement>) {
    const pad = targetPad(event.target);
    if (pad) activate(pad);
  }
  function handleFocus(event: FocusEvent<SVGGElement>) {
    const pad = targetPad(event.target);
    if (pad) setFocusedPin(pad.pin.number);
  }
  function handleKeyDown(event: KeyboardEvent<SVGGElement>) {
    const pad = targetPad(event.target);
    if (!pad) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate(pad);
      return;
    }
    const direction = arrowDirection.get(event.key);
    if (!direction) return;
    event.preventDefault();
    const [dx, dy] = direction;
    let nearest: number | undefined;
    let bestScore = Infinity;
    for (const next of pads) {
      if (next.pin.reserved && !onInspect) continue;
      const x = next.x - pad.x;
      const y = next.y - pad.y;
      const distance = x * dx + y * dy;
      if (distance <= 0) continue;
      // Prefer following an edge over reaching across the package.
      const score = distance + 2 * Math.abs(y * dx - x * dy);
      if (score < bestScore) {
        nearest = next.pin.number;
        bestScore = score;
      }
    }
    if (nearest !== undefined)
      event.currentTarget.querySelector<SVGGElement>(`[data-package-pin="${nearest}"]`)?.focus();
  }
  const firstPin =
    bank === null ? 4 : pads.find(({ pin }) => pin.bank === bank && !pin.reserved)?.pin.number;
  const tabStop = focusedPin ?? selectedPin ?? firstPin ?? 4;
  const padGroup = (
    <g
      transform={`translate(${MAP_X} ${MAP_Y})`}
      onClick={handleClick}
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
    >
      <rect x="138" y="138" width="424" height="424" rx="8" className="pin-chip-body" />
      <circle cx="154" cy="154" r="5" className="pin-one-mark" />
      <text x="350" y="346" textAnchor="middle" className="pin-chip-title">
        GW2AR-18
      </text>
      <text x="350" y="374" textAnchor="middle" className="pin-chip-subtitle">
        GW2AR-LV18QN88C8/I7
      </text>
      {pads.map((pad) => {
        const { pin } = pad;
        const signals = assignments.get(pin.number) ?? NO_SIGNALS;
        const selected = selectedPin === pin.number;
        return (
          <PinPad
            key={pin.number}
            pad={pad}
            signals={signals}
            unmatchedLabel={
              signals.some((name) => unmatchedOwners.has(name))
                ? portsVerified
                  ? t('Устаревшая запись .cst')
                  : t('Назначение из .cst')
                : undefined
            }
            selected={selected}
            draft={selected && hasDraft}
            linked={selectedSignal !== undefined && signals.includes(selectedSignal)}
            faded={!selected && bank !== null && bank !== pin.bank}
            tabStop={tabStop === pin.number}
            inspectable={!!onInspect}
            mobile={mobile}
          />
        );
      })}
    </g>
  );
  return (
    <CanvasViewport
      className="pin-package"
      width={MAP_WIDTH}
      height={MAP_HEIGHT}
      label={t('Назначение портов на корпус QN88, вид сверху')}
      focus={focus}
    >
      {padGroup}
    </CanvasViewport>
  );
});
