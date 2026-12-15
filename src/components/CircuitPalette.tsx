import { useMemo, useState, type PointerEvent } from 'react';
import { GripVertical, Search } from 'lucide-react';
import type { BoardId } from '../../shared/boards';
import {
  categories,
  emptyCircuit,
  libraryForBoard,
  newLibraryNode,
  type LibraryEntry,
} from '../../shared/schematic';
import { circuitGeometry } from '../lib/circuit-geometry';
import { CircuitSymbol } from './CircuitSymbol';
import { EntrySketch } from './EntrySketch';
import { t } from '../lib/i18n';

export function SymbolPreview({ entry, board }: { entry: LibraryEntry; board?: BoardId }) {
  const node = useMemo(() => {
    const created = newLibraryNode(emptyCircuit(), entry.id, board);
    return { ...created, x: 0, y: 0 };
  }, [entry.id, board]);
  const geo = circuitGeometry(node);
  const margin = 24;
  return (
    <svg
      className="palette-symbol"
      viewBox={`${-margin} ${-margin} ${geo.width + margin * 2} ${geo.height + margin * 2}`}
      role="img"
      aria-label={t('Символ: {title}', { title: entry.title })}
    >
      <CircuitSymbol node={node} board={board} />
      {geo.pins.map((pin) => (
        <circle key={pin.name} className="cs-pin-preview" cx={pin.x} cy={pin.y} r={3.5} />
      ))}
    </svg>
  );
}

export function CircuitPalette({
  board = 'tangnano20k',
  disabled,
  onAdd,
  onGrab,
  dragging,
}: {
  board?: BoardId;
  disabled: boolean;
  onAdd: (entryId: string) => void;
  onGrab: (event: PointerEvent<HTMLButtonElement>, entryId: string) => void;
  dragging: boolean;
}) {
  const [query, setQuery] = useState(''),
    [hover, setHover] = useState<LibraryEntry | null>(null);
  const normalized = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      libraryForBoard(board).filter(
        (entry) =>
          !normalized ||
          `${entry.title} ${entry.help} ${entry.keywords ?? ''}`.toLowerCase().includes(normalized),
      ),
    [normalized, board],
  );
  return (
    <aside className="circuit-palette" aria-label={t('Библиотека элементов')}>
      <h3>{t('Библиотека')}</h3>
      <label className="palette-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          aria-label={t('Поиск элемента')}
          placeholder={t('Найти элемент')}
          value={query}
          onChange={(event) => {
            setHover(null);
            setQuery(event.target.value);
          }}
        />
      </label>
      <div className="palette-scroll">
        {categories.map((category) => {
          const entries = visible.filter((entry) => entry.category === category.id);
          if (!entries.length) return null;
          return (
            <details
              key={category.id}
              open={!!normalized || category.id === 'logic' || category.id === 'io'}
            >
              <summary title={category.help}>
                {category.title} <span>{entries.length}</span>
              </summary>
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      draggable={false}
                      disabled={disabled}
                      aria-describedby={hover?.id === entry.id ? 'palette-card' : undefined}
                      onMouseEnter={() => !dragging && setHover(entry)}
                      onPointerMove={(event) => {
                        // Filtering can replace the row under a stationary cursor without a new enter.
                        if (
                          !dragging &&
                          !event.buttons &&
                          event.pointerType !== 'touch' &&
                          hover !== entry
                        )
                          setHover(entry);
                      }}
                      onFocus={(event) => event.target.matches(':focus-visible') && setHover(entry)}
                      onMouseLeave={() =>
                        setHover((value) => (value?.id === entry.id ? null : value))
                      }
                      onBlur={() => setHover((value) => (value?.id === entry.id ? null : value))}
                      onPointerDown={(event) => {
                        setHover(null);
                        // Touching the label still scrolls the list. Only the grip takes over a swipe.
                        if (
                          event.pointerType === 'touch' &&
                          !(event.target as Element).closest('.palette-grip')
                        )
                          return;
                        onGrab(event, entry.id);
                      }}
                      onClick={() => {
                        setHover(null);
                        onAdd(entry.id);
                      }}
                    >
                      <span className="palette-grip" aria-hidden="true">
                        <GripVertical size={15} />
                      </span>
                      {entry.title}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
        {!visible.length && (
          <p className="palette-empty">{t('Ничего не найдено. Попробуйте другое слово.')}</p>
        )}
      </div>
      <p className="palette-hint">{t('Нажмите на элемент или перетащите его на схему.')}</p>
      {hover && !dragging && (
        <div className="palette-card" id="palette-card" role="tooltip">
          <SymbolPreview entry={hover} board={board} />
          <strong>{hover.title}</strong>
          <p>{hover.help}</p>
          {hover.sketch && <EntrySketch lines={hover.sketch} />}
        </div>
      )}
    </aside>
  );
}
