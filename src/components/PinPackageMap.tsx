import {
  memo,
  useMemo,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { boards, isBga, pinNumber, tangIoType, type TangBoardId } from '../../shared/boards';
import { packagePinsFor, packageLabel } from '../lib/tang-pins';
import { t } from '../lib/i18n';
import { pinPosition } from '../lib/pin-planner';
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

function packagePads(board: TangBoardId) {
  return packagePinsFor(board).map((pin) => {
    const { x, y, side, pitch } = pinPosition(pin.number, board);
    if (pitch) {
      const scale = Math.min(1, pitch / 39);
      const role = pin.reserved
        ? undefined
        : pin.location === boards[board].clock
          ? 'CLK'
          : pin.role;
      return {
        pin,
        x,
        y,
        pitch,
        role,
        width: pitch - 5 * scale,
        height: pitch - 5 * scale,
        labelX: x,
        labelY: y + (role ? -1 : 5) * scale,
        noteX: x,
        noteY: y + 11 * scale,
        vertical: false,
        end: false,
      };
    }
    const horizontal = side === 'left' || side === 'right';
    const near = side === 'left' || side === 'top';
    const labelX = x + (horizontal ? (near ? -29 : 29) : 0);
    const labelY = y + (horizontal ? 4 : near ? -26 : 35);
    return {
      pin,
      pitch,
      role: pin.role,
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
}
type PinMapPad = ReturnType<typeof packagePads>[number];

function BgaFrame({ pads }: { pads: PinMapPad[] }) {
  const size = Math.sqrt(pads.length);
  return (
    <g aria-hidden="true">
      <rect x="35" y="35" width="630" height="630" rx="10" className="pin-chip-body" />
      <path d="M 13 27 V 13 H 27 Z" className="pin-one-mark" />
      <g className="pin-grid-axis" textAnchor="middle">
        {pads.slice(0, size).map(({ x }, index) => {
          const { y, pin } = pads[index * size];
          const row = pin.location.replace(/\d+$/, '');
          return (
            <g key={pin.location}>
              <text x={x} y="24">
                {index + 1}
              </text>
              <text x={x} y="688">
                {index + 1}
              </text>
              <text x="19" y={y + 5}>
                {row}
              </text>
              <text x="681" y={y + 5}>
                {row}
              </text>
            </g>
          );
        })}
      </g>
    </g>
  );
}

export function pinMapFocus(
  number: number,
  scale: number,
  key: string | number,
  board: TangBoardId,
) {
  const { x, y, pitch } = pinPosition(number, board);
  const magnification = pitch ? Math.max(1, 39 / pitch) : 1;
  return { x: x + MAP_X, y: y + MAP_Y, scale: scale * magnification, key };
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
  pad: PinMapPad;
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
  const { pin, x, y, pitch, width, height, labelX, labelY, noteX, noteY, vertical, end } = pad;
  const scale = pitch ? Math.min(1, pitch / 39) : 1;
  const label = [
    `${t('Вывод')} ${pin.location}`,
    pin.bank === undefined ? '' : `Bank ${pin.bank}`,
    pin.label,
    pin.hint,
    pin.reserved ? '' : tangIoType(pin.board, pin.number),
    pin.io ? [pin.io, ...pin.functions].join('/') : '',
    unmatchedLabel,
    signals.join(', '),
    draft ? t('Черновик назначения') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const note = pitch ? pad.role : (pad.role ?? signals[0]);
  const canActivate = !pin.reserved || inspectable;

  return (
    <g
      data-no-pan
      data-package-pin={pin.location}
      role="button"
      tabIndex={canActivate && tabStop ? 0 : -1}
      aria-disabled={!canActivate || undefined}
      aria-label={label}
      aria-pressed={!pin.reserved ? selected : undefined}
      className={[
        'package-pin',
        pitch ? 'bga-pad' : '',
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
      {pitch ? (
        <rect
          className="pin-hit"
          x={x - pitch / 2}
          y={y - pitch / 2}
          width={pitch}
          height={pitch}
        />
      ) : (
        mobile && (
          <rect
            className="pin-hit"
            x={x - (vertical ? 9.5 : width / 2 + 8)}
            y={y - (vertical ? height / 2 + 8 : 9.5)}
            width={vertical ? 19 : width + 16}
            height={vertical ? height + 16 : 19}
          />
        )
      )}
      <rect
        className="pin-pad"
        x={x - width / 2}
        y={y - height / 2}
        width={width}
        height={height}
        rx={pitch ? 8 * scale : 2}
      />
      <text
        className="pin-pad-number"
        x={labelX}
        y={labelY}
        textAnchor="middle"
        style={scale < 1 ? { fontSize: scale * (pin.location.length === 4 ? 12 : 14) } : undefined}
      >
        {pin.location}
      </text>
      {signals.length > 0 && (
        <circle
          className="pin-pad-dot"
          cx={pitch ? x + width / 2 - 4 * scale : x}
          cy={pitch ? y - height / 2 + 4 * scale : y}
          r={pitch ? 2.5 * scale : 3}
        />
      )}
      {note && (
        <text
          className={`pin-pad-note${pin.role ? ' pin-pad-part' : ''}`}
          x={vertical ? 0 : noteX}
          y={vertical ? 0 : noteY}
          style={scale < 1 ? { fontSize: scale * 10 } : undefined}
          transform={vertical ? `translate(${noteX} ${noteY}) rotate(-90)` : undefined}
          textAnchor={pitch ? 'middle' : end ? 'end' : 'start'}
        >
          {note.length > 11 ? `${note.slice(0, 10)}…` : note}
        </text>
      )}
    </g>
  );
});

function targetPad(target: EventTarget, pads: PinMapPad[]) {
  const value = (target as Element).closest('[data-package-pin]')?.getAttribute('data-package-pin');
  return value ? pads.find(({ pin }) => pin.location === value) : undefined;
}

export const PinPackageMap = memo(function PinPackageMap({
  board,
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
  board: TangBoardId;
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
  const profile = boards[board];
  const pads = useMemo(() => packagePads(board), [board]);
  const [focusedPin, setFocusedPin] = useState<number>();
  function activate(pad: PinMapPad) {
    if (pad.pin.reserved) onInspect?.(pad.pin.number);
    else onSelect(pad.pin.number);
  }
  function handleClick(event: MouseEvent<SVGGElement>) {
    const pad = targetPad(event.target, pads);
    if (pad) activate(pad);
  }
  function handleFocus(event: FocusEvent<SVGGElement>) {
    const pad = targetPad(event.target, pads);
    if (pad) setFocusedPin(pad.pin.number);
  }
  function handleKeyDown(event: KeyboardEvent<SVGGElement>) {
    const pad = targetPad(event.target, pads);
    if (!pad) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate(pad);
      return;
    }
    const focusPad = (location: string) =>
      event.currentTarget.querySelector<SVGGElement>(`[data-package-pin="${location}"]`)?.focus();
    if (pad.pitch && (event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      const row = pads.filter(
        (next) => (event.ctrlKey || next.y === pad.y) && (!next.pin.reserved || onInspect),
      );
      const next = event.key === 'Home' ? row[0] : row.at(-1);
      if (next) focusPad(next.pin.location);
      return;
    }
    const direction = arrowDirection.get(event.key);
    if (!direction) return;
    event.preventDefault();
    const [dx, dy] = direction;
    let nearest: string | undefined;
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
        nearest = next.pin.location;
        bestScore = score;
      }
    }
    if (nearest) focusPad(nearest);
  }
  const firstPin = pads.find(({ pin }) => pin.bank === bank && !pin.reserved)?.pin.number;
  const tabStop =
    (focusedPin && pads[focusedPin - 1] ? focusedPin : undefined) ??
    (selectedPin && pads[selectedPin - 1] ? selectedPin : firstPin) ??
    pinNumber(board, profile.clock);
  const padGroup = (
    <g
      transform={`translate(${MAP_X} ${MAP_Y})`}
      onClick={handleClick}
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
    >
      {isBga(board) ? (
        <BgaFrame pads={pads} />
      ) : (
        <>
          <rect x="138" y="138" width="424" height="424" rx="8" className="pin-chip-body" />
          <circle cx="154" cy="154" r="5" className="pin-one-mark" />
          <text x="350" y="346" textAnchor="middle" className="pin-chip-title">
            {profile.device.replace(/-LV(\d+C?)QN.*/, '-$1')}
          </text>
          <text x="350" y="374" textAnchor="middle" className="pin-chip-subtitle">
            {profile.device}
          </text>
        </>
      )}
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
      label={t('Назначение портов на корпус {package}, вид сверху', {
        package: packageLabel(board),
      })}
      focus={focus}
    >
      {padGroup}
    </CanvasViewport>
  );
});
