// Medals of the cabinet: the shape and the metal tell how rare the award is, the glyph tells what it
// is for. A medal not yet earned is grey with a ring of progress around it. Colours live inside the
// drawing, so a medal reads the same on the light and on the dark page.
import { useId, useState } from 'react';
import { t } from '../../lib/i18n';
import type { Achievement, Glyph, Tier } from '../../../shared/activity';

const METALS: Record<Tier, { light: string; mid: string; dark: string; rim: string; ink: string }> =
  {
    bronze: { light: '#f0b27a', mid: '#cd7f32', dark: '#8a4b1a', rim: '#ffd4a8', ink: '#4a2508' },
    silver: { light: '#f4f7fb', mid: '#b4bfcd', dark: '#76849a', rim: '#ffffff', ink: '#2c3646' },
    gold: { light: '#fff0a8', mid: '#f2b632', dark: '#b8780f', rim: '#fff9d6', ink: '#5a3a02' },
    brand: { light: '#9fe3dc', mid: '#2bb5a8', dark: '#0f6f66', rim: '#d6f6f2', ink: '#06312d' },
  };
const GREY = { light: '#e4e7ec', mid: '#c3c8d0', dark: '#9aa1ad', rim: '#f1f3f6', ink: '#6b7280' };

/** Outline of the medal, inside a circle of radius 46 around (60, 56): rarer means a more complex shape. */
function shapePath(tier: Tier): string {
  if (tier === 'bronze') return 'M60 10a46 46 0 1 1 0 92a46 46 0 1 1 0-92z';
  if (tier === 'silver') return 'M60 9l39.8 23v46L60 101 20.2 78V32z';
  if (tier === 'gold') {
    const points: string[] = [];
    for (let i = 0; i < 24; i++) {
      const radius = i % 2 === 0 ? 47 : 40.5;
      const angle = (Math.PI * 2 * i) / 24 - Math.PI / 2;
      points.push(
        `${(60 + radius * Math.cos(angle)).toFixed(2)} ${(56 + radius * Math.sin(angle)).toFixed(2)}`,
      );
    }
    return `M${points.join('L')}z`;
  }
  return 'M60 8c14 8 28 9 40 9v35c0 26-17 41-40 50C37 93 20 78 20 52V17c12 0 26-1 40-9z';
}

/** Glyphs are drawn in a 48 × 48 square around (24, 24). */
function Glyphs({ glyph, ink, light }: { glyph: Glyph; ink: string; light: string }) {
  const stroke = {
    fill: 'none',
    stroke: ink,
    strokeWidth: 3.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  const numeral = (text: string, size: number) => (
    <text
      x="24"
      y="32"
      textAnchor="middle"
      fontFamily="Rubik, 'Segoe UI', Arial, sans-serif"
      fontWeight="800"
      fontSize={size}
      letterSpacing="-1"
      fill={ink}
    >
      {text}
    </text>
  );
  switch (glyph) {
    case 'num10':
      return numeral('10', 24);
    case 'num25':
      return numeral('25', 24);
    case 'num50':
      return numeral('50', 24);
    case 'num100':
      return numeral('100', 19);
    case 'spark':
      return <path d="M24 5l5 13 13 5-13 5-5 13-5-13-13-5 13-5z" fill={ink} />;
    case 'flame':
      return (
        <>
          <path
            d="M24 6c1 7 9 10 9 20a9 9 0 0 1-18 0c0-4 2-6 4-8 0 3 1 4 3 4-1-6 0-11 2-16z"
            fill={ink}
          />
          <path
            d="M24 40a4.5 4.5 0 0 1-4.5-4.5c0-3 2.5-4 4.5-7 2 3 4.5 4 4.5 7A4.5 4.5 0 0 1 24 40z"
            fill={light}
          />
        </>
      );
    case 'target':
      return (
        <>
          <circle cx="22" cy="26" r="16" {...stroke} />
          <circle cx="22" cy="26" r="9" {...stroke} />
          <circle cx="22" cy="26" r="3" fill={ink} />
          <path d="M23 25l15-15M33 8l7 1 1 7" {...stroke} />
        </>
      );
    case 'book':
      return (
        <>
          <path
            d="M24 12c-4-3-10-4-16-3v26c6-1 12 0 16 3 4-3 10-4 16-3V9c-6-1-12 0-16 3z"
            {...stroke}
          />
          <path d="M24 12v26" {...stroke} />
        </>
      );
    case 'bolt':
      return <path d="M27 4L10 27h12l-3 17 19-25H26z" fill={ink} />;
    case 'bulb':
      return (
        <>
          <path
            d="M24 6a12 12 0 0 0-7 21.700c1.300 1 2 2.300 2 4V33h10v-1.300c0-1.700.7-3 2-4A12 12 0 0 0 24 6z"
            {...stroke}
          />
          <path d="M19 39h10M21 43h6" {...stroke} />
        </>
      );
    case 'chip':
      return (
        <>
          <rect x="12" y="12" width="24" height="24" rx="4" {...stroke} />
          <rect x="19" y="19" width="10" height="10" rx="2" fill={ink} />
          <path d="M18 5v7M30 5v7M18 36v7M30 36v7M5 18h7M5 30h7M36 18h7M36 30h7" {...stroke} />
        </>
      );
  }
}

export function Medal({ item, size = 72 }: { item: Achievement; size?: number }) {
  const uid = useId().replace(/:/g, '');
  const metal = item.earned ? METALS[item.tier] : GREY;
  const fraction = item.goal ? item.value / item.goal : 0;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`m${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={metal.light} />
          <stop offset="0.55" stopColor={metal.mid} />
          <stop offset="1" stopColor={metal.dark} />
        </linearGradient>
      </defs>
      {!item.earned ? (
        <>
          <circle
            cx="60"
            cy="56"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="4"
          />
          <circle
            cx="60"
            cy="56"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={`${circumference * fraction} ${circumference}`}
            transform="rotate(-90 60 56)"
          />
        </>
      ) : null}
      <path
        d={shapePath(item.tier)}
        fill={`url(#m${uid})`}
        stroke={metal.dark}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d={shapePath(item.tier)}
        fill="none"
        stroke={metal.rim}
        strokeOpacity="0.7"
        strokeWidth="1.5"
        transform="translate(60 56) scale(0.86) translate(-60 -56)"
      />
      <g transform="translate(36 32)">
        <Glyphs glyph={item.glyph} ink={metal.ink} light={metal.light} />
      </g>
    </svg>
  );
}

const tierLabel = (tier: Tier) =>
  ({ bronze: t('бронза'), silver: t('серебро'), gold: t('золото'), brand: t('особая') })[tier];

/** The words under a medal: its tier when earned, how far the learner is otherwise. */
export const medalStatus = (item: Achievement) =>
  item.earned
    ? t('Получено · {tier}', { tier: tierLabel(item.tier) })
    : t('{value} из {goal}', { value: item.value, goal: item.goal });

/** The medals in view while the grid is short: every earned one and the nearest ones to earn. */
export const NEAR_SHOWN = 3;
export function shortList(items: Achievement[]): { shown: Achievement[]; hidden: number } {
  const share = (item: Achievement) => (item.goal ? item.value / item.goal : 0);
  const earned = items.filter((item) => item.earned);
  // The nearest first; a medal with no progress yet comes after any that has some.
  const locked = items.filter((item) => !item.earned).sort((a, b) => share(b) - share(a));
  const shown = [...earned, ...locked.slice(0, NEAR_SHOWN)];
  return { shown, hidden: items.length - shown.length };
}

/**
 * The medals: the earned ones first, then the nearest to earn with a bar of progress; the rest
 * wait behind «Показать все медали», so a newcomer does not face a wall of grey.
 */
export function MedalGrid({ items }: { items: Achievement[] }) {
  const [all, setAll] = useState(false);
  const earned = items.filter((item) => item.earned).length;
  const short = shortList(items);
  const shown = all ? [...items].sort((a, b) => Number(b.earned) - Number(a.earned)) : short.shown;
  return (
    <>
      <p className="acct-meta" role="status">
        {t('Получено: {earned} из {total}', { earned, total: items.length })}
      </p>
      <MedalList items={shown} />
      {short.hidden ? (
        <button
          type="button"
          className="acct-btn acct-medals-more"
          aria-expanded={all}
          onClick={() => setAll((now) => !now)}
        >
          {all
            ? t('Показать только ближайшие')
            : t('Показать все медали (ещё {count})', { count: short.hidden })}
        </button>
      ) : null}
    </>
  );
}

function MedalList({ items }: { items: Achievement[] }) {
  return (
    <ul className="acct-medals">
      {items.map((item) => (
        <li key={item.id} className={item.earned ? 'earned' : 'locked'}>
          <Medal item={item} />
          <div>
            <strong>{item.title}</strong>
            <span>{item.text}</span>
            <small>{medalStatus(item)}</small>
            {!item.earned && item.value > 0 ? (
              <span className="acct-medal-bar" aria-hidden="true">
                <span style={{ width: `${Math.min(100, (item.value / item.goal) * 100)}%` }} />
              </span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
