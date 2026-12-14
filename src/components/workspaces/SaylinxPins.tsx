import { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  directionFits,
  saylinxResources,
  type PinDirection,
  type SaylinxGroup,
  type SaylinxResource,
} from '../../../shared/saylinx-board';
import type { Project, SourceFile } from '../../../shared/types';
import { validateProject } from '../../../shared/project-validation';
import { t } from '../../lib/i18n';
import { saylinxSchematic } from '../../lib/saylinx';
import { readSaylinxConstraints, saylinxSignalName } from '../../../shared/saylinx-constraints';
import {
  assignSaylinxPin,
  checkSaylinxPins,
  releaseSaylinxPin,
  resourceLabel,
  saylinxPortPlan,
  SAYLINX_PORT_LIMIT,
} from '../../lib/saylinx-pins';
import { ProjectSourceEditor, type EditorBindings } from './ProjectSourceEditor';
import { SaylinxBoardMap, type CellState } from './SaylinxBoardMap';
import './saylinx-pins.css';

function groupTitle(group: SaylinxGroup) {
  const titles: Record<SaylinxGroup, string> = {
    clock: t('Тактовый генератор'),
    button: t('Кнопки'),
    led: t('Светодиоды'),
    segment: t('Сегменты индикатора'),
    digit: t('Разряды индикатора'),
    buzzer: t('Зуммер'),
    uart: 'UART',
    vga: 'VGA',
    gpio0: 'GPIO0',
    gpio1: 'GPIO1',
  };
  return titles[group];
}

const directionTitle = (direction: PinDirection) =>
  direction === 'input' ? t('вход') : direction === 'output' ? t('выход') : t('вход/выход');

const groupsOf = (list: readonly SaylinxResource[]) => [...new Set(list.map((item) => item.group))];

/** The pin plan of a Saylinx project: board drawing, port table, problems and the .qsf itself. */
export function SaylinxPins({
  project,
  setProject,
  source,
  onSelectFile,
  editor,
}: {
  project: Project;
  setProject: Dispatch<SetStateAction<Project>>;
  source: SourceFile | undefined;
  onSelectFile: (name: string) => void;
  editor: EditorBindings;
}) {
  const [selected, setSelected] = useState<string>();
  const [port, setPort] = useState<string>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState(false);
  const { pins, issues: syntax } = readSaylinxConstraints(project.files);
  const plan = saylinxPortPlan(project);
  const { ports, tooMany } = plan;
  const problems = checkSaylinxPins(project, pins, plan);
  const assigned = new Map(pins.map(({ pin, signal }) => [pin, signal]));
  const pinOf = new Map(pins.map(({ pin, signal }) => [signal, pin]));
  const states = new Map<string, CellState>();
  for (const item of problems)
    if (item.pin && states.get(item.pin) !== 'error')
      states.set(item.pin, item.level === 'error' ? 'error' : 'warning');
  const resource = saylinxResources.find((item) => item.id === selected);
  const assignedPort = resource ? assigned.get(resource.pin) : undefined;
  const resourcePorts = resource
    ? (ports?.filter((item) => directionFits(item.direction, resource.direction)) ?? [])
    : [];
  const rows: { name: string; direction?: PinDirection }[] =
    ports ?? pins.map(({ signal }) => ({ name: signal }));

  function place(signal: string, pin: string) {
    try {
      const result = pin
        ? assignSaylinxPin(project.files, signal, pin)
        : { files: releaseSaylinxPin(project.files, signal), displaced: undefined };
      setProject(validateProject({ ...project, files: result.files }));
      setNotice({
        text: result.displaced
          ? t('Порт {signal} снят с вывода {pin}.', { signal: result.displaced, pin })
          : pin
            ? t('{signal} → {pin}.', { signal, pin })
            : t('Порт {signal} снят с вывода.', { signal }),
      });
    } catch (cause) {
      setNotice({
        text: cause instanceof Error ? cause.message : t('Не удалось сохранить назначение.'),
        error: true,
      });
    }
  }

  const compatible = (direction: PinDirection | undefined) =>
    saylinxResources.filter((item) => !direction || directionFits(direction, item.direction));

  return (
    <div className="saylinx-pins">
      <section className="saylinx-pin-list" aria-labelledby="saylinx-pin-heading">
        <h2 id="saylinx-pin-heading">Saylinx Cyclone IV</h2>
        <p>{t('Выберите вывод на схеме платы или назначьте его порту в таблице.')}</p>
        <a href={saylinxSchematic} target="_blank" rel="noreferrer">
          {t('Схема PIAX301-V2')}
        </a>
        <ul aria-live="polite" className="saylinx-pin-issues">
          {syntax.map((issue) => (
            <li key={issue} className="error">
              {issue}
            </li>
          ))}
          {problems.map((issue) => (
            <li key={`${issue.signal}${issue.pin}${issue.message}`} className={issue.level}>
              {issue.message}
            </li>
          ))}
        </ul>
        <p className="saylinx-notice" role={notice?.error ? 'alert' : 'status'}>
          {notice?.text}
        </p>
        {tooMany && (
          <p className="saylinx-muted" role="status">
            {t('В верхнем модуле больше {limit} битов портов. Назначьте выводы в файле .qsf.', {
              limit: SAYLINX_PORT_LIMIT,
            })}
          </p>
        )}
        {!tooMany && rows.length > 0 && (
          <table aria-label={t('Назначения выводов')}>
            <thead>
              <tr>
                <th scope="col">{t('Порт схемы')}</th>
                <th scope="col">{t('Вывод')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ name, direction }) => {
                const pin = pinOf.get(name) ?? '';
                const list = compatible(direction);
                return (
                  <tr key={name} className={port === name ? 'current' : undefined}>
                    <td>
                      <button
                        type="button"
                        className="saylinx-port"
                        aria-pressed={port === name}
                        onClick={() => setPort(port === name ? undefined : name)}
                      >
                        <code>{name}</code>
                      </button>
                      {direction && <small>{directionTitle(direction)}</small>}
                    </td>
                    <td>
                      <select
                        aria-label={t('Вывод для {signal}', { signal: name })}
                        value={pin}
                        onChange={(event) => place(name, event.target.value)}
                      >
                        <option value="">{t('— не назначен —')}</option>
                        {pin && !list.some((item) => item.pin === pin) && (
                          <option value={pin}>{pin}</option>
                        )}
                        {groupsOf(list).map((group) => (
                          <optgroup key={group} label={groupTitle(group)}>
                            {list
                              .filter((item) => item.group === group)
                              .map((item) => (
                                <option key={item.id} value={item.pin}>
                                  {resourceLabel(item)} · {item.pin}
                                  {assigned.has(item.pin) && assigned.get(item.pin) !== name
                                    ? ` · ${assigned.get(item.pin)}`
                                    : ''}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!ports && !tooMany && (
          <p className="saylinx-muted">
            {t('Порты верхнего модуля не прочитаны. Выберите вывод на схеме и введите имя порта.')}
          </p>
        )}
        {!ports && !tooMany && resource && (
          <form
            className="saylinx-manual"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const signal = manual.trim();
              if (!saylinxSignalName.test(signal)) {
                setManualError(true);
                return;
              }
              place(signal, resource.pin);
            }}
          >
            <input
              aria-label={t('Имя порта')}
              value={manual}
              aria-invalid={manualError}
              aria-describedby={manualError ? 'saylinx-manual-error' : undefined}
              onChange={(event) => {
                setManual(event.target.value);
                setManualError(false);
              }}
            />
            <button type="submit" className="button">
              {t('Назначить')}
            </button>
          </form>
        )}
        {manualError && !ports && !tooMany && resource && (
          <p id="saylinx-manual-error" className="saylinx-notice" role="alert">
            {t('Введите имя порта без пробелов, например led или led[1].')}
          </p>
        )}
      </section>
      <div className="saylinx-pin-editor">
        <SaylinxBoardMap
          assigned={assigned}
          states={states}
          selected={selected}
          mine={new Set(port && pinOf.get(port) ? [pinOf.get(port)!] : [])}
          onSelect={(id) => setSelected((current) => (current === id ? undefined : id))}
        />
        <section className="saylinx-detail" aria-live="polite">
          {resource ? (
            <>
              <h3>
                {resourceLabel(resource)} · {resource.pin}
              </h3>
              <p>
                {groupTitle(resource.group)} · {directionTitle(resource.direction)}
                {resource.alias ? ` · ${resource.alias}` : ''}
              </p>
              <p>
                {assignedPort
                  ? t('Назначен порту {signal}.', { signal: assignedPort })
                  : t('Свободен.')}
              </p>
              {ports && (
                <label>
                  {t('Порт')}{' '}
                  <select
                    value={assignedPort ?? ''}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (next) place(next, resource.pin);
                      else if (assignedPort) place(assignedPort, '');
                    }}
                  >
                    <option value="">{t('— свободен —')}</option>
                    {assignedPort && !resourcePorts.some((item) => item.name === assignedPort) && (
                      <option value={assignedPort}>{assignedPort}</option>
                    )}
                    {resourcePorts.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.name}
                        {pinOf.has(item.name) && pinOf.get(item.name) !== resource.pin
                          ? ` · ${pinOf.get(item.name)}`
                          : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          ) : (
            <p>
              {t(
                'Нажмите на светодиод, кнопку, сегмент или вывод разъёма, чтобы увидеть его описание.',
              )}
            </p>
          )}
        </section>
        <details className="saylinx-file">
          <summary>{t('Файл ограничений')}</summary>
          {source ? (
            <>
              <div className="saylinx-file-label">
                <label htmlFor="saylinx-constraints-file">{t('Файл')}</label>
                <select
                  id="saylinx-constraints-file"
                  value={source.name}
                  onChange={(event) => onSelectFile(event.target.value)}
                >
                  {project.files
                    .filter(({ name }) => /\.(qsf|sdc)$/.test(name))
                    .map(({ name }) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                </select>
              </div>
              <ProjectSourceEditor source={source} {...editor} />
            </>
          ) : (
            <p>{t('Добавьте .qsf через «Файлы проекта».')}</p>
          )}
        </details>
      </div>
    </div>
  );
}
