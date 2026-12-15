import { useEffect, useRef, useState } from 'react';
import { Cable, Link2, Unplug, Send, ExternalLink, Download, Layers } from 'lucide-react';
import type { Project } from '../../shared/types';
import type { PhysicalResult } from '../../shared/physical';
import { parseCstPins } from '../lib/physical';
import { ProgrammingPanel } from './ProgrammingPanel';
import { SaylinxProgramming } from './SaylinxProgramming';
import { boards, isRgb, ledConnector } from '../../shared/boards';
import { getProjectSnapshot } from '../lib/projects';
import { physicalIsFresh, sha256Text } from '../lib/programming-client';
import './physical.css';
import { t } from '../lib/i18n';

interface BrowserSerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}
interface BrowserSerial {
  requestPort(): Promise<BrowserSerialPort>;
  addEventListener(type: 'disconnect', listener: (event: Event) => void): void;
  removeEventListener(type: 'disconnect', listener: (event: Event) => void): void;
}
type SerialNavigator = Navigator & { serial?: BrowserSerial; usb?: unknown };

// Keep the 20K-only WebUSB panel and its debugger entirely unmounted on GW1 boards.
function TangDownload({
  project,
  physical,
  snapshot,
  configMatches,
  onOpenChip,
}: {
  project: Project;
  physical?: PhysicalResult | null;
  snapshot: string;
  configMatches: boolean;
  onOpenChip?: () => void;
}) {
  const [hash, setHash] = useState('');
  useEffect(() => {
    let current = true;
    setHash('');
    if (snapshot)
      void sha256Text(snapshot)
        .then((value) => {
          if (current) setHash(value);
        })
        .catch(() => {
          /* The chip tab can still serve its current job without Web Crypto. */
        });
    return () => {
      current = false;
    };
  }, [snapshot]);
  const ready =
    configMatches && physicalIsFresh(physical, snapshot, getProjectSnapshot(project), hash);
  const { name, device } = boards[project.board];
  return (
    <section className="physical-card tang-download">
      <h3>{t('Загрузка внешним программатором')}</h3>
      <p>
        {t(
          'Для {name} скачайте файл .fs и откройте его в Gowin Programmer. Прямая загрузка из браузера для этой платы недоступна.',
          { name },
        )}
      </p>
      {ready && physical ? (
        <div className="programming-artifact is-ready">
          <strong>
            {project.name} · {device}
          </strong>
          <a
            className="button primary"
            href={`/api/physical/${encodeURIComponent(physical.id)}/artifacts/design.fs`}
            download={`${project.board}-${project.top}.fs`}
          >
            <Download size={15} />
            {t('Битстрим .fs')}
          </a>
        </div>
      ) : (
        <p className="physical-muted">
          {t('Соберите проект для выбранной платы во вкладке «Кристалл».')}
        </p>
      )}
      <button
        type="button"
        className={ready ? 'button subtle' : 'button primary'}
        onClick={onOpenChip}
      >
        <Layers size={15} />
        {t('Открыть «Кристалл»')}
      </button>
    </section>
  );
}

export function BoardPanel({
  project,
  physical,
  cstFile,
  configMatches,
  physicalSnapshot = '',
  onOpenChip,
  onIdentity,
  onProgrammed,
}: {
  project: Project;
  physical?: PhysicalResult | null;
  cstFile: string;
  configMatches: boolean;
  physicalSnapshot?: string;
  onOpenChip?: () => void;
  onIdentity?: (identity: import('../lib/gowin-jtag').JtagIdentity | null) => void;
  onProgrammed?: (snapshot: string) => void;
}) {
  const serial = (navigator as SerialNavigator).serial;
  const isSaylinx = project.board === 'saylinx';
  const external = !isSaylinx && project.board !== 'tangnano20k';
  const profile = boards[project.board];
  const [connected, setConnected] = useState(false);
  const [view, setView] = useState<'program' | 'uart' | 'maintenance'>('program');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [programmingBusy, setProgrammingBusy] = useState(false);
  const [baudRate, setBaudRate] = useState(115200);
  const [identity, setIdentity] = useState('');
  const [terminal, setTerminal] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const portRef = useRef<BrowserSerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const mounted = useRef(true);
  const receive = useRef<Promise<void> | null>(null);
  const writePending = useRef<Promise<void> | null>(null);
  const pins = parseCstPins(project.files.filter((file) => file.name === cstFile));

  async function closePort(strict = false) {
    const port = portRef.current;
    portRef.current = null;
    try {
      await readerRef.current?.cancel();
    } catch {
      /* A physically detached port is already closed. */
    }
    try {
      await receive.current;
    } catch {
      /* The reader reports its error in the terminal. */
    }
    try {
      await writePending.current;
    } catch {
      /* A physically detached port may reject an active write. */
    }
    try {
      await port?.close();
    } catch (cause) {
      if (strict) {
        portRef.current = port;
        throw new Error(
          t('Не удалось закрыть UART перед загрузкой: {reason}', {
            reason: cause instanceof Error ? cause.message : t('порт занят'),
          }),
          { cause },
        );
      }
    }
    if (mounted.current) {
      setConnected(false);
      setBusy(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    const disconnected = (event: Event) => {
      if (event.target === portRef.current) {
        setError(t('USB-порт отключён.'));
        void closePort();
      }
    };
    serial?.addEventListener('disconnect', disconnected);
    return () => {
      mounted.current = false;
      serial?.removeEventListener('disconnect', disconnected);
      void closePort();
    };
  }, [serial]);

  async function connect() {
    if (!serial || busy) return;
    setBusy(true);
    setError('');
    let port: BrowserSerialPort | null = null;
    try {
      port = await serial.requestPort();
      if (!mounted.current) return;
      await port.open({ baudRate });
      if (!mounted.current) {
        await port.close();
        return;
      }
      portRef.current = port;
      const info = port.getInfo();
      setIdentity(
        info.usbVendorId === undefined
          ? t('Последовательный порт')
          : `USB ${info.usbVendorId.toString(16).padStart(4, '0')}:${(info.usbProductId ?? 0).toString(16).padStart(4, '0')}`,
      );
      setConnected(true);
      setTerminal('');
      receive.current = (async () => {
        const decoder = new TextDecoder();
        if (!port?.readable) return;
        const reader = port.readable.getReader();
        readerRef.current = reader;
        try {
          while (portRef.current === port) {
            const chunk = await reader.read();
            if (chunk.done) break;
            const text = decoder.decode(chunk.value, { stream: true });
            if (mounted.current) setTerminal((previous) => (previous + text).slice(-32768));
          }
        } catch (cause) {
          if (mounted.current && portRef.current === port)
            setError(cause instanceof Error ? cause.message : t('Ошибка чтения UART.'));
        } finally {
          reader.releaseLock();
          if (readerRef.current === reader) readerRef.current = null;
        }
      })();
    } catch (cause) {
      if (mounted.current && !(cause instanceof DOMException && cause.name === 'NotFoundError'))
        setError(cause instanceof Error ? cause.message : t('Не удалось открыть порт.'));
      if (port && portRef.current !== port) {
        try {
          await port.close();
        } catch {
          /* Not opened. */
        }
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function send() {
    const port = portRef.current;
    if (!port?.writable || !message || writePending.current) return;
    const line = message;
    setSending(true);
    const pending = (async () => {
      let writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
      try {
        writer = port.writable!.getWriter();
        await writer.write(new TextEncoder().encode(`${line}\r\n`));
        if (mounted.current && portRef.current === port)
          setMessage((current) => (current === line ? '' : current));
      } catch (cause) {
        if (mounted.current && portRef.current === port)
          setError(cause instanceof Error ? cause.message : t('Ошибка отправки UART.'));
      } finally {
        writer?.releaseLock();
      }
    })();
    writePending.current = pending;
    try {
      await pending;
    } finally {
      if (writePending.current === pending) writePending.current = null;
      if (mounted.current) setSending(false);
    }
  }

  return (
    <section className="physical-workspace board-workspace">
      <header className="physical-heading">
        <div>
          <h2>{t('Подключение платы')}</h2>
          <p>
            {isSaylinx
              ? `${boards.saylinx.name} · ${boards.saylinx.device} · PIAX301-V2`
              : `${profile.name} · ${profile.device}`}
          </p>
        </div>
        <nav className="board-mode-nav" aria-label={t('Работа с платой')}>
          {(
            [
              ['program', external ? t('Битстрим .fs') : t('Загрузить схему')],
              ['uart', t('UART-терминал')],
              ['maintenance', t('Отладчик')],
            ] as const
          )
            .filter(([id]) => project.board === 'tangnano20k' || id !== 'maintenance')
            .map(([id, label]) => (
              <button
                key={id}
                aria-pressed={view === id}
                disabled={programmingBusy || busy}
                onClick={() => setView(id)}
              >
                {label}
              </button>
            ))}
        </nav>
      </header>
      <div className="board-single-workspace">
        <div className="board-program-layout" hidden={view === 'uart'}>
          {project.board === 'saylinx' ? (
            <SaylinxProgramming key={project.id} project={project} />
          ) : (
            <>
              {external ? (
                <TangDownload
                  project={project}
                  physical={physical}
                  snapshot={physicalSnapshot}
                  configMatches={configMatches}
                  onOpenChip={onOpenChip}
                />
              ) : (
                <ProgrammingPanel
                  mode={view === 'maintenance' ? 'maintenance' : 'program'}
                  onOpenSetup={() => setView('maintenance')}
                  project={project}
                  physical={physical}
                  configMatches={configMatches}
                  physicalSnapshot={physicalSnapshot}
                  uartConnected={connected}
                  uartBusy={busy}
                  closeUart={() => closePort(true)}
                  onBusyChange={setProgrammingBusy}
                  onOpenChip={onOpenChip}
                  onIdentity={onIdentity}
                  onProgrammed={onProgrammed}
                />
              )}
              <aside className="physical-card board-profile-card">
                <h3>{t('Паспорт платы')}</h3>
                <dl className="board-profile">
                  <div>
                    <dt>{t('Семейство')}</dt>
                    <dd>{boards[project.board].family}</dd>
                  </div>
                  <div>
                    <dt>{t('Корпус')}</dt>
                    <dd>{boards[project.board].package}</dd>
                  </div>
                  <div>
                    <dt>{t('Такт {mhz} МГц', { mhz: boards[project.board].clockMHz })}</dt>
                    <dd>{boards[project.board].clock}</dd>
                  </div>
                  <div>
                    <dt>{t('Светодиоды')}</dt>
                    <dd>
                      {isRgb(project.board) && 'RGB · '}
                      {ledConnector(project.board) && ledConnector(project.board) + ' · '}
                      {project.board === 'tangprimer25k' && 'READY · '}
                      {boards[project.board].leds.join(', ')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Кнопки')}</dt>
                    <dd>{boards[project.board].buttons.join(' / ')}</dd>
                  </div>
                  <div>
                    <dt>{t('Назначения .cst')}</dt>
                    <dd>{pins.length}</dd>
                  </div>
                </dl>
                <a href={boards[project.board].pinoutUrl} target="_blank" rel="noreferrer">
                  {t('Схема выводов платы')} <ExternalLink size={12} />
                </a>
              </aside>
            </>
          )}
        </div>
        <section className="physical-card uart-card" hidden={view !== 'uart'}>
          <div className="physical-card-title">
            <Cable size={19} />
            <h3>{t('UART в браузере')}</h3>
            <span className={`connection-badge ${connected ? 'is-connected' : ''}`}>
              {connected ? t('Подключено') : t('Нет подключения')}
            </span>
          </div>
          <p>
            {project.board !== 'saylinx' && !boards[project.board].uart
              ? t(
                  'Для этой модели нужен отдельный адаптер USB–UART. Выберите его последовательный порт.',
                )
              : t(
                  'Выберите USB Serial-порт платы. Терминал читает данные устройства и отправляет строки с окончанием CRLF.',
                )}
          </p>
          <div className="physical-controls">
            <label>
              {t('Скорость')}
              <select
                aria-label={t('Скорость UART')}
                value={baudRate}
                disabled={connected || busy || programmingBusy}
                onChange={(event) => setBaudRate(Number(event.target.value))}
              >
                {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="button primary"
              disabled={!serial || busy || programmingBusy}
              onClick={() => (connected ? void closePort() : void connect())}
            >
              {connected ? <Unplug size={15} /> : <Link2 size={15} />}{' '}
              {busy ? t('Подключение…') : connected ? t('Отключить') : t('Выбрать порт')}
            </button>
          </div>
          {!serial && (
            <div className="physical-note">
              {t(
                t(
                  'Этот браузер не предоставляет Web Serial. Откройте приложение в браузере с поддержкой Web Serial (например, Chrome или Edge) на localhost.',
                ),
              )}
            </div>
          )}
          {connected && (
            <small className="physical-muted">
              {identity} · {baudRate} {t('бод')}
            </small>
          )}
          {error && (
            <div className="physical-error" role="alert">
              {error}
            </div>
          )}
          <pre className="uart-terminal" aria-label={t('Данные UART')}>
            {terminal ||
              (connected
                ? t('Порт открыт. Ожидаем данные…')
                : t('Здесь появятся сообщения подключённого устройства.'))}
          </pre>
          <form
            className="uart-send"
            onSubmit={(event) => {
              event.preventDefault();
              if (!programmingBusy) void send();
            }}
          >
            <input
              aria-label={t('Строка для UART')}
              placeholder={t('Строка для устройства')}
              value={message}
              maxLength={4096}
              disabled={!connected || programmingBusy}
              onChange={(event) => setMessage(event.target.value)}
            />
            <button
              className="button subtle"
              disabled={!connected || !message || sending || programmingBusy}
            >
              <Send size={15} />
              {sending ? t('Отправка…') : t('Отправить')}
            </button>
            <button type="button" className="button subtle" onClick={() => setTerminal('')}>
              {t('Очистить')}
            </button>
          </form>
        </section>
      </div>
    </section>
  );
}
