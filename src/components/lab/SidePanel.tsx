import {
  Cable,
  ChevronRight,
  HelpCircle,
  Package,
  RotateCw,
  SlidersHorizontal,
  Tag,
  Trash2,
  Usb,
  Zap,
} from 'lucide-react';
import type { Connections } from './reference/bridge';
import { pinLink, wireFpga, wirePins } from '../../lib/lab/wire-info';
import { boards, isRgb, ledConnector, pinLocation } from '../../../shared/boards';
import { headerByFpgaFor, headerFor, terminalPad } from '../../lib/lab/pads';
import {
  partPins,
  preferredSupply,
  sanitize,
  type PartDef,
  type PartOptions,
} from '../../lib/lab/catalog';
import type { Device } from '../../lib/lab/devices';
import type { LabLayout, LabPart, LabRuntime, LabWire } from '../../lib/lab/runtime';
import { AssignForm } from './AssignForm';
import { PartBody } from './PartView';
import { SensorControls } from './SensorControls';
import type { ToolKind } from './reference/src/mcu/environment';
import type { Selection } from './selection';
import { t } from '../../lib/i18n';

interface Props {
  layout: LabLayout;
  boardLeds: readonly number[];
  connections: Connections;
  selection: Selection;
  runtime: LabRuntime | null;
  freeSignals: readonly string[];
  assignError: string;
  terminal: Device | undefined;
  actTerminal: (name: string, value?: unknown) => void;
  sensorOpts: ReadonlyMap<string, PartOptions>;
  onSensorChange: (id: string, key: string, value: unknown) => void;
  onSensorCheck: (id: string, kind: ToolKind) => void;
  actPart: (id: string, name: string, value?: unknown) => void;
  onAssign: (signal: string, wire: LabWire) => void;
  onOpenPins: () => void;
  onOpenProperties: (uid: string) => void;
  onRotate: () => void;
  onRemove: () => void;
  onClear: () => void;
  partDef: (part: LabPart) => PartDef;
}

/** The properties of a part, as one short line for the side panel. */
function summary(def: PartDef, part: LabPart): string[] {
  return (def.props ?? []).map((prop) => {
    const value = sanitize(prop, part.opts[prop.key]);
    const shown =
      prop.type === 'bool'
        ? value
          ? t('да')
          : t('нет')
        : (prop.options?.find((option) => option.value === value)?.label ?? String(value));
    return `${prop.label}: ${shown}`;
  });
}

/** A terminal of a wire as a person reads it. */
function terminalText(terminal: string, layout: LabLayout, partDef: (part: LabPart) => PartDef) {
  const at = terminal.indexOf(':');
  const owner = terminal.slice(0, at);
  const name = terminal.slice(at + 1);
  if (owner === 'board') {
    const rail = terminalPad(terminal, layout.board)?.rail;
    return rail ? t('плата, {name}', { name: rail }) : t('плата, контакт {name}', { name });
  }
  const part = layout.parts.find((item) => item.uid === owner);
  if (!part) return terminal;
  const def = partDef(part);
  return def.kind === 'breadboard'
    ? t('макетка, {name}', { name })
    : `${part.label || def.title}, ${name}`;
}

/** What is selected on the bench: the wire or part, its pins, and what to do with it. */
export function SidePanel({
  layout,
  boardLeds,
  connections,
  selection,
  runtime,
  freeSignals,
  assignError,
  terminal,
  actTerminal,
  sensorOpts,
  onSensorChange,
  onSensorCheck,
  actPart,
  onAssign,
  onOpenPins,
  onOpenProperties,
  onRotate,
  onRemove,
  onClear,
  partDef,
}: Props) {
  const board = layout.board ?? 'tangnano20k';
  const connector = ledConnector(board);
  const profile = boards[board];
  const headerByFpga = headerByFpgaFor(board);
  const has5V = headerFor(board).some((pad) => pad.rail === '5V');
  const wire = selection.wire ? layout.wires.find((item) => item.id === selection.wire) : undefined;
  const parts = layout.parts.filter((part) => selection.parts.includes(part.uid));
  const part = parts.length === 1 ? parts[0] : undefined;
  const def = part && partDef(part);
  return (
    <aside className="lab-side" aria-label={t('Детали стола')}>
      <section className="lab-card" aria-label={t('Выбранное')}>
        {wire ? (
          (() => {
            const state = runtime?.wireState(wire.id) ?? 'ok';
            const fpga = wireFpga(connections, wire);
            const location = fpga === undefined ? '' : pinLocation(board, fpga);
            const target = fpga === undefined ? undefined : runtime?.targets.get(fpga);
            const joined = wirePins(connections, wire)[0];
            const owner = joined && layout.parts.find((item) => item.uid === joined.part);
            const ownerDef = owner && partDef(owner);
            const input = ownerDef
              ? partPins(ownerDef, owner.opts).find((pin) => pin[0] === joined.pin)?.[2] === 'in'
              : false;
            const rail = joined && headerByFpga.get(joined.fpga)?.rail;
            const net = connections.wireNets.get(wire.id) ?? [];
            const directions = net.flatMap((terminal) => {
              const at = terminal.indexOf(':');
              const item = layout.parts.find((part) => part.uid === terminal.slice(0, at));
              return item
                ? (partPins(partDef(item), item.opts).find(
                    ([pin]) => pin === terminal.slice(at + 1),
                  )?.[2] ?? [])
                : [];
            });
            const direct =
              fpga === undefined &&
              !rail &&
              directions.some((dir) => dir === 'out' || dir === 'io') &&
              directions.filter((dir) => dir === 'in' || dir === 'out' || dir === 'io').length > 1;
            const analog =
              !joined &&
              [...connections.nets.values()].some(
                (net) =>
                  net.includes(wire.from) &&
                  net.some((pin) => pin.endsWith(':AO')) &&
                  net.some((pin) => /:CH[0-7]$/.test(pin)),
              );
            return (
              <>
                <h3>{t('Провод')}</h3>
                <p>
                  {terminalText(wire.from, layout, partDef)} ↔{' '}
                  {terminalText(wire.to, layout, partDef)}
                </p>
                {state === 'conflict' && (
                  <p className="lab-warn">
                    {t(
                      'Этот провод соединяет источники с разными уровнями. У цепи нет определённого сигнала.',
                    )}
                  </p>
                )}
                {state === 'analog' && (
                  <p className="lab-warn">
                    {t('Соедините AO с входом CH0–CH7 АЦП отдельным проводом.')}
                  </p>
                )}
                {!joined && (state === 'ok' || state === 'unassigned') && (
                  <p className={analog || (direct && state === 'ok') ? 'lab-ok' : 'lab-warn'}>
                    {analog
                      ? t('Аналоговый сигнал идёт на вход АЦП.')
                      : direct
                        ? state === 'ok'
                          ? t('Цифровой сигнал передаётся между деталями.')
                          : t('Проверьте питание деталей и наличие источника сигнала.')
                        : t('Провод пока не доходит до вывода детали: подключите второй конец.')}
                  </p>
                )}
                {joined && rail && state === 'ok' && (
                  <p className="lab-ok">
                    {t('Питание {rail}: вывод {pin} детали «{part}».', {
                      rail,
                      pin: joined.pin,
                      part: owner?.label || ownerDef?.title || '',
                    })}
                  </p>
                )}
                {joined && !rail && state === 'ok' && (
                  <p className="lab-ok">
                    {target ? (
                      <>
                        {t('Сигнал')} <code>{target.signal}</code>{' '}
                      </>
                    ) : (
                      `${t('Сигнал')} `
                    )}
                    {input ? t('идёт из схемы в деталь.') : t('идёт от детали в схему.')}
                  </p>
                )}
                {state === 'power' && (
                  <p className="lab-warn">
                    {t('Неверное подключение питания. Проверьте выводы VCC и GND детали.')}
                  </p>
                )}
                {target?.pull === 'NONE' && target.direction !== 'output' && (
                  <p>{t('Без подтяжки свободный вход в лаборатории читается как 0.')}</p>
                )}
                {joined && rail && state === 'direction' && (
                  <p className="lab-warn">
                    {t('Этот контакт питания предназначен для выводов VCC и GND.')}
                  </p>
                )}
                {joined && !rail && state === 'direction' && (
                  <p className="lab-warn">
                    {t('На контакте {fpga} — {kind} схемы', {
                      fpga: location,
                      kind: target?.direction === 'output' ? t('выход') : t('вход'),
                    })}{' '}
                    <code>{target?.signal}</code>
                    {t(', а этот вывод детали — {kind}. Провод ничего не передаёт.', {
                      kind: input ? t('тоже вход') : t('тоже выход'),
                    })}
                  </p>
                )}
                {joined && !rail && state === 'unassigned' && runtime && (
                  <>
                    <p className="lab-warn">
                      {t('Контакт {fpga} не назначен ни одному сигналу схемы.', {
                        fpga: location,
                      })}
                    </p>
                    <AssignForm
                      signals={freeSignals}
                      label={t('Сигнал схемы')}
                      empty={
                        input
                          ? t('В схеме нет свободных выходов: добавьте порт в верхний модуль.')
                          : t('В схеме нет свободных входов: добавьте порт в верхний модуль.')
                      }
                      error={assignError}
                      onAssign={(signal) => onAssign(signal, wire)}
                    />
                    <button type="button" className="lab-link" onClick={onOpenPins}>
                      {t('Открыть «Выводы»')}
                    </button>
                  </>
                )}
                <button type="button" className="button subtle" onClick={onRemove}>
                  <Trash2 size={14} /> {t('Убрать провод')}
                </button>
              </>
            );
          })()
        ) : part && def ? (
          <>
            <h3>{part.label || def.title}</h3>
            <p>{def.note}</p>
            {!has5V && preferredSupply(part.def) === '5V' && (
              <p className="lab-warn">
                {t(
                  'Для этой детали нужно питание 5 В. В лаборатории на разъёмах выбранной платы доступны только 3,3 В.',
                )}
              </p>
            )}
            <SensorControls
              key={part.uid}
              part={part}
              def={def}
              effective={sensorOpts.get(part.uid) ?? part.opts}
              runtime={runtime}
              onCheck={(kind) => onSensorCheck(part.uid, kind)}
              onChange={(key, value) => onSensorChange(part.uid, key, value)}
              act={(name, value) => actPart(part.uid, name, value)}
            />
            {summary(def, part).length > 0 && (
              <ul className="lab-summary">
                {summary(def, part).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            <ul className="lab-pinlist">
              {partPins(def, part.opts).map((pin) => {
                const wired = pinLink(connections, part.uid, pin[0]);
                const rail = wired && headerByFpga.get(wired.fpga)?.rail;
                const signal =
                  wired && !rail ? runtime?.targets.get(wired.fpga)?.signal : undefined;
                const analog = pin[2] === 'analog-in' || pin[2] === 'analog-out';
                const terminal = `${part.uid}:${pin[0]}`;
                const net = connections.terminalNets.get(terminal);
                const peer = analog
                  ? net?.find((node) =>
                      pin[2] === 'analog-in' ? node.endsWith(':AO') : /:CH[0-7]$/.test(node),
                    )
                  : net?.find(
                      (node) =>
                        node !== terminal &&
                        layout.parts.some(
                          (part) => part.def !== 'breadboard' && node.startsWith(`${part.uid}:`),
                        ),
                    );
                return (
                  <li key={pin[0]} className={analog ? 'lab-analog-pin' : undefined}>
                    <b>{pin[1]}</b>
                    <span>
                      {pin[0] === 'VCC' || pin[0] === 'GND'
                        ? t('питание')
                        : pin[2] === 'analog-in'
                          ? t('аналоговый вход')
                          : pin[2] === 'analog-out'
                            ? t('аналоговый выход')
                            : pin[2] === 'in'
                              ? t('вход')
                              : pin[2] === 'out'
                                ? t('выход')
                                : t('двунаправл.')}
                    </span>
                    <em>
                      {runtime?.wireState(terminal) === 'conflict'
                        ? t('конфликт уровней')
                        : peer && (analog || !wired)
                          ? terminalText(peer, layout, partDef)
                          : wired
                            ? rail
                              ? t('питание {rail}', { rail })
                              : `${t('контакт {fpga}', { fpga: pinLocation(board, wired.fpga) })}${signal ? ` · ${signal}` : ''}`
                            : t('не подключён')}
                    </em>
                  </li>
                );
              })}
            </ul>
            <div className="lab-card-actions">
              <button
                type="button"
                className="button primary"
                onClick={() => onOpenProperties(part.uid)}
              >
                <SlidersHorizontal size={14} /> {t('Свойства…')}
              </button>
              <button type="button" className="button subtle" onClick={onRotate}>
                <RotateCw size={14} /> {t('Повернуть')}
              </button>
              <button type="button" className="button subtle" onClick={onRemove}>
                <Trash2 size={14} /> {t('Убрать деталь')}
              </button>
            </div>
          </>
        ) : parts.length > 1 ? (
          <>
            <h3>{t('Выбрано деталей: {n}', { n: parts.length })}</h3>
            <p>{t('R поворачивает, Delete убирает.')}</p>
            <div className="lab-card-actions">
              <button type="button" className="button subtle" onClick={onRotate}>
                <RotateCw size={14} /> {t('Повернуть')}
              </button>
              <button type="button" className="button subtle" onClick={onRemove}>
                <Trash2 size={14} /> {t('Убрать выбранные')}
              </button>
            </div>
          </>
        ) : (
          <>
            <h3>{t('Ничего не выбрано')}</h3>
            <p>{t('Выберите деталь или провод на столе, чтобы увидеть свойства.')}</p>
          </>
        )}
      </section>
      <div className="lab-side-tools">
        <section className="lab-card lab-board-status" aria-label={profile.name}>
          <h3>{profile.name}</h3>
          <p>{t('{mhz} МГц · вывод {pin}', { mhz: profile.clockMHz, pin: profile.clock })}</p>
          {connector && <p>{t('Светодиоды на модуле {connector}', { connector })}</p>}
          {profile.leds.length > 0 && (
            <div className="lab-board-leds" role="group" aria-label={t('Светодиоды платы')}>
              {profile.leds.map((pin, index) => {
                const color = isRgb(board) ? 'RGB'[index] : undefined;
                const name = board === 'tangprimer25k' ? 'READY' : (color ?? `LED${index}`);
                const label = t('{name} · вывод {pin}', { name, pin });
                const brightness = boardLeds[index] ?? 0;
                return (
                  <span
                    key={pin}
                    title={label}
                    role="meter"
                    aria-label={label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(100 * brightness)}
                  >
                    <i
                      data-channel={
                        board === 'tangprimer25k'
                          ? 'G'
                          : board === 'tangprimer20k'
                            ? 'orange'
                            : color
                      }
                      style={{ opacity: Math.sqrt(brightness) }}
                    />
                    {name}
                  </span>
                );
              })}
            </div>
          )}
        </section>
        {!wire && !parts.length && (
          <details className="lab-card lab-side-disclosure">
            <summary>
              <HelpCircle size={16} aria-hidden="true" />
              <span>{t('Как пользоваться')}</span>
              <ChevronRight className="lab-disclosure-chevron" size={14} aria-hidden="true" />
            </summary>
            <div>
              <ol className="lab-howto">
                <li>
                  <Package size={16} aria-hidden="true" />
                  <span>
                    {t(
                      'Нажмите деталь в списке слева — она встанет на макетную плату, или перетащите её на стол.',
                    )}
                  </span>
                </li>
                <li>
                  <Zap size={16} aria-hidden="true" />
                  <span>
                    {has5V
                      ? t(
                          'У каждой детали есть плюс и минус: соедините VCC с 3V3 (или 5V), а GND — с GND платы проводами. Без питания деталь не работает.',
                        )
                      : t(
                          'Соедините VCC с 3V3, а GND с землёй платы. Детали с питанием 5 В на этом стенде не работают.',
                        )}
                  </span>
                </li>
                <li>
                  <Cable size={16} aria-hidden="true" />
                  <span>
                    {t(
                      'Потяните от вывода детали, отверстия макетки или контакта платы к другому контакту — появится провод.',
                    )}
                  </span>
                </li>
                <li>
                  <Tag size={16} aria-hidden="true" />
                  <span>
                    {t(
                      'Если контакт ещё не назначен сигналу, выберите сигнал: в этой панели или у места, куда упал провод.',
                    )}
                  </span>
                </li>
              </ol>
              <p className="lab-keys-help">
                {t(
                  'Q и E поворачивают стол, колесо меняет масштаб, 0 показывает весь стол. Правая кнопка мыши открывает меню.',
                )}
              </p>
            </div>
          </details>
        )}
        {profile.uart && (
          <details className="lab-card lab-side-disclosure lab-board-uart">
            <summary>
              <Usb size={16} aria-hidden="true" />
              <span>{t('USB-терминал платы')}</span>
              <ChevronRight className="lab-disclosure-chevron" size={14} aria-hidden="true" />
            </summary>
            <p>
              {t(
                'Выводы {tx} (TX схемы) и {rx} (RX схемы), как у настоящего USB-разъёма.',
                profile.uart,
              )}
            </p>
            {terminal && (
              <PartBody
                device={terminal}
                version={terminal.viewVersion}
                title={t('USB-терминал платы')}
                muted
                act={actTerminal}
              />
            )}
          </details>
        )}
        {!!layout.parts.length && (
          <button type="button" className="button subtle lab-clear-bench" onClick={onClear}>
            <Trash2 size={15} aria-hidden="true" /> {t('Убрать всё со стола')}
          </button>
        )}
      </div>
    </aside>
  );
}
