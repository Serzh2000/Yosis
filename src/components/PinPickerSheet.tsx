import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Circle, Link2, ScanLine, Search, TriangleAlert, X } from 'lucide-react';
import { t } from '../lib/i18n';
import { Dialog } from './Dialog';
import './pin-picker.css';

export interface PinChoice {
  number: number;
  location: string;
  /** Pad name and function, e.g. "IOT27A". */
  label: string;
  /** What the board wires to the pin (LED0, S1…), when known. */
  role: string;
  /** The signal that holds the pin now, if another one does. */
  holder?: string;
  status: 'current' | 'free' | 'occupied' | 'stale' | 'unverified' | 'multiple';
}

function pinStatus({ holder = '', status }: PinChoice) {
  switch (status) {
    case 'current':
      return t('Текущий вывод');
    case 'free':
      return t('Свободен');
    case 'occupied':
      return t('Занят: {holder}', { holder });
    case 'stale':
      return t('Устарело: {holder}', { holder });
    case 'unverified':
      return t('Занят в .cst: {holder}', { holder });
    case 'multiple':
      return t('Несколько записей в .cst');
  }
}

const statusIcons = {
  current: Check,
  free: Circle,
  occupied: Link2,
  stale: TriangleAlert,
  unverified: TriangleAlert,
  multiple: TriangleAlert,
};

/** Shared searchable picker. Frequently used board contacts precede generic free pins. */
export function PinPickerSheet({
  signal,
  current,
  choices,
  busy,
  onVerify,
  onPick,
  onClose,
}: {
  signal: string;
  current: number | null;
  choices: PinChoice[];
  busy: boolean;
  onVerify?: () => void;
  onPick: (number: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => {
    const found = query.trim().toLowerCase();
    const locationQuery =
      /^\d+$/.test(found) || choices.some((item) => item.location.toLowerCase() === found);
    const rank = (item: PinChoice) =>
      item.status === 'current' ? 0 : item.role ? 1 : item.status === 'free' ? 2 : 3;
    return choices
      .filter((item) => {
        if (freeOnly && item.status !== 'free') return false;
        if (locationQuery) return item.location.toLowerCase() === found;
        return `${item.location} ${item.label} ${item.role} ${item.holder ?? ''}`
          .toLowerCase()
          .includes(found);
      })
      .sort((a, b) => rank(a) - rank(b) || a.number - b.number);
  }, [choices, freeOnly, query]);

  const verifyAvailable = !!onVerify && choices.some((item) => item.status === 'unverified');
  const options = () => [
    ...(list.current?.querySelectorAll<HTMLButtonElement>('button[data-pin]') ?? []),
  ];

  function changeQuery(value: string) {
    setQuery(value);
    if (list.current) list.current.scrollTop = 0;
  }

  function handleSearchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (busy || event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && rows.length === 1) {
      event.preventDefault();
      onPick(rows[0].number);
    } else if (event.key === 'ArrowDown' && rows.length) {
      event.preventDefault();
      options()[0]?.focus();
    }
  }

  function handleListKeys(event: KeyboardEvent<HTMLUListElement>) {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-pin]');
    if (!target || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = options();
    const active = buttons.indexOf(target);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : active + (event.key === 'ArrowUp' ? -1 : 1);
    event.preventDefault();
    if (next < 0) search.current?.focus();
    else buttons[next]?.focus();
  }

  return (
    <Dialog
      className="dialog pin-picker"
      backdropClassName="modal-backdrop pin-picker-backdrop"
      title={t('Выберите вывод для {name}', { name: signal })}
      initialFocus=".pin-picker-search input"
      onClose={onClose}
      busy={busy}
    >
      <button
        type="button"
        className="icon-button pin-picker-close"
        aria-label={t('Закрыть')}
        onClick={onClose}
      >
        <X size={18} aria-hidden="true" />
      </button>
      <div className="pin-picker-search">
        <Search size={17} aria-hidden="true" />
        <input
          ref={search}
          value={query}
          onChange={(event) => changeQuery(event.target.value)}
          placeholder={t('Номер, LED, S1, UART…')}
          aria-label={t('Поиск вывода')}
          onKeyDown={handleSearchKeys}
        />
        {!!query && (
          <button
            type="button"
            className="pin-picker-clear"
            aria-label={t('Очистить поиск')}
            onClick={() => {
              search.current?.focus();
              changeQuery('');
            }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="pin-picker-tools">
        <button
          type="button"
          className="pin-picker-filter"
          aria-pressed={freeOnly}
          onClick={() => {
            setFreeOnly(!freeOnly);
            if (list.current) list.current.scrollTop = 0;
          }}
        >
          <Circle size={12} aria-hidden="true" />
          {t('Только свободные')}
        </button>
        {verifyAvailable && (
          <button
            type="button"
            className="pin-picker-verify"
            disabled={busy}
            onClick={() => {
              search.current?.focus();
              onVerify?.();
            }}
          >
            <ScanLine size={14} aria-hidden="true" />
            {busy ? t('Читаем порты…') : t('Проверить порты')}
          </button>
        )}
      </div>
      {!!rows.length && (
        <div className="pin-picker-columns" aria-hidden="true">
          <span>{t('Вывод')}</span>
          <span>{t('Состояние')}</span>
        </div>
      )}
      {rows.length ? (
        <ul ref={list} className="pin-picker-list" onKeyDown={handleListKeys}>
          {rows.map((item) => {
            const StatusIcon = statusIcons[item.status];
            return (
              <li key={item.number}>
                <button
                  type="button"
                  data-pin={item.location}
                  aria-pressed={item.number === current}
                  disabled={busy}
                  onClick={() => onPick(item.number)}
                >
                  <b>{item.location}</b>
                  <span className="pin-picker-contact">
                    {item.role || item.label}
                    {item.role ? <small>{item.label}</small> : null}
                  </span>
                  <span className="pin-picker-status" data-pin-status={item.status}>
                    <StatusIcon size={13} aria-hidden="true" />
                    <span>{pinStatus(item)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="pin-picker-empty" role="status">
          {freeOnly ? t('Нет свободных выводов по этому запросу.') : t('Ничего не найдено')}
          {freeOnly && (
            <button
              type="button"
              onClick={() => {
                search.current?.focus();
                setFreeOnly(false);
              }}
            >
              {t('Показать все выводы')}
            </button>
          )}
        </div>
      )}
    </Dialog>
  );
}
