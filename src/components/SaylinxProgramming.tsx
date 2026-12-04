import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, Usb, Workflow } from 'lucide-react';
import type { Project } from '../../shared/types';
import { SAYLINX_RBF_BYTES, type SaylinxBuildResult } from '../../shared/saylinx-programming';
import { ApiError, download as downloadArtifact, request } from '../lib/api';
import { USB_BLASTER_FILTER, UsbBlasterWebUsbTransport } from '../lib/usbblaster-webusb';
import type { WebUsbDevice } from '../lib/ftdi-webusb';
import type { ProgrammingProgress } from '../lib/gowin-jtag';
import { t } from '../lib/i18n';
import { pollJob } from '../lib/job-client';
import { sha256, sha256Text } from '../lib/programming-client';
import { downloadBlob } from '../lib/projects';
import { SaylinxJtag } from '../lib/saylinx-jtag';
import { quartusProjectFiles, saylinxSchematic } from '../lib/saylinx';

import { localStore, STORAGE_KEYS } from '../lib/storage';

const builds = '/api/saylinx/builds';
const submitting = new Map<string, Promise<SaylinxBuildResult>>();

function submitBuild(key: string, project: Project) {
  const existing = submitting.get(key);
  if (existing) return existing;
  // Capture the id even if the build panel unmounts during the POST.
  const pending = request<SaylinxBuildResult>(builds, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
  })
    .then((result) => {
      localStore.setItem(key, result.id);
      return result;
    })
    .finally(() => submitting.delete(key));
  submitting.set(key, pending);
  return pending;
}
const active = (job: SaylinxBuildResult) => job.status === 'queued' || job.status === 'running';
type Source = readonly [Project['id'], Project['top'], Project['files']];
const sourceKeys = new WeakMap<Source, Promise<string>>();
function keyFor(source: Source) {
  const existing = sourceKeys.get(source);
  if (existing) return existing;
  const key = sha256Text(JSON.stringify(source)).then(STORAGE_KEYS.saylinxBuild, (cause) => {
    sourceKeys.delete(source);
    throw cause;
  });
  sourceKeys.set(source, key);
  return key;
}
const webUsb = () =>
  (
    navigator as Navigator & {
      usb?: EventTarget & {
        requestDevice(options: {
          filters: { vendorId: number; productId: number }[];
        }): Promise<WebUsbDevice>;
      };
    }
  ).usb;

export function SaylinxProgramming({ project }: { project: Project }) {
  const [available, setAvailable] = useState<boolean>();
  const [demoOnly, setDemoOnly] = useState(false);
  const [healthRetry, setHealthRetry] = useState(0);
  const [job, setJob] = useState<SaylinxBuildResult>();
  const [image, setImage] = useState<{ source: Source; bytes: Uint8Array }>();
  const [resumeKey, setResumeKey] = useState<{ source: Source; key: string }>();
  const [device, setDevice] = useState<WebUsbDevice>();
  const [idCode, setIdCode] = useState<number>();
  const [progress, setProgress] = useState<ProgrammingProgress>();
  const [operation, setOperation] = useState<'build' | 'usb'>();
  const [error, setError] = useState('');
  const work = useRef<AbortController>(null);
  const connectedDevice = useRef<WebUsbDevice>(undefined);
  const { id, top, files } = project;
  const source = useMemo((): Source => [id, top, files], [id, top, files]);
  const currentSource = useRef(source);
  const attempted = useRef<Source>(null);
  const canLoad = image?.source === source;
  const usb = webUsb();

  useLayoutEffect(() => {
    currentSource.current = source;
  }, [source]);
  useLayoutEffect(
    () => () => {
      work.current?.abort();
      work.current = null;
    },
    [],
  );
  useEffect(() => {
    const disconnect = (event: Event) => {
      const { device } = event as Event & { device?: WebUsbDevice };
      if (!device || device !== connectedDevice.current) return;
      connectedDevice.current = undefined;
      setDevice(undefined);
      setIdCode(undefined);
      setError(t('USB-плата отключена. Подключите её и выберите снова.'));
    };
    usb?.addEventListener('disconnect', disconnect);
    return () => usb?.removeEventListener('disconnect', disconnect);
  }, [usb]);

  useEffect(() => {
    const check = new AbortController();
    void request<{ available: boolean; demo?: boolean }>('/api/saylinx/health', {
      signal: check.signal,
    }).then(
      (result) => {
        setAvailable(result.available);
        setDemoOnly(!result.available && !!result.demo);
      },
      () => {
        if (!check.signal.aborted) setAvailable(false);
      },
    );
    return () => check.abort();
  }, [healthRetry]);

  const begin = useCallback((kind: 'build' | 'usb') => {
    if (work.current) return;
    const controller = new AbortController();
    work.current = controller;
    setOperation(kind);
    setError('');
    setProgress(undefined);
    return controller;
  }, []);

  const end = useCallback((controller: AbortController) => {
    if (work.current !== controller) return;
    work.current = null;
    if (!controller.signal.aborted) setOperation(undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void keyFor(source).then(
        (key) => {
          if (!cancelled) setResumeKey({ source, key });
        },
        () => {},
      );
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source]);

  const build = useCallback(
    async (project: Project, snapshot: Source, key?: string) => {
      const saved = key ? localStore.getItem(key) : null;
      const pending = key ? submitting.get(key) : undefined;
      if (key && !saved && !pending) {
        attempted.current = snapshot;
        return;
      }
      const controller = begin('build');
      if (!controller) return;
      attempted.current = snapshot;
      const { signal } = controller;
      setImage(undefined);
      setJob(undefined);
      let buildKey = key;
      try {
        buildKey ??= await keyFor(snapshot);
        signal.throwIfAborted();
        let result = await (saved
          ? request<SaylinxBuildResult>(`${builds}/${encodeURIComponent(saved)}`, { signal })
          : (pending ?? submitBuild(buildKey, project)));
        signal.throwIfAborted();
        const endpoint = `${builds}/${result.id}`;
        setJob(result);
        while (active(result)) {
          await new Promise((resolve) => setTimeout(resolve, 850));
          signal.throwIfAborted();
          result = await pollJob(endpoint, result, signal);
          setJob(result);
        }
        if (result.status !== 'success') {
          localStore.removeItem(buildKey);
          throw new Error(result.error || result.stage);
        }
        const bytes = await downloadArtifact(`${endpoint}/artifacts/design.rbf`, { signal });
        if (bytes.length !== SAYLINX_RBF_BYTES)
          throw new Error(t('Quartus вернул битстрим неожиданного размера.'));
        const hash = await sha256(bytes);
        if (hash !== result.sha256) throw new Error(t('Контрольная сумма битстрима не совпала.'));
        signal.throwIfAborted();
        setImage({ source: snapshot, bytes });
      } catch (cause) {
        if (!signal.aborted) {
          if (key && cause instanceof ApiError && cause.status === 404) localStore.removeItem(key);
          else setError(cause instanceof Error ? cause.message : String(cause));
        }
      } finally {
        end(controller);
      }
    },
    [begin, end],
  );

  useEffect(() => {
    if (operation || work.current || resumeKey?.source !== source || attempted.current === source)
      return;
    void build(project, source, resumeKey.key);
  }, [build, operation, project, resumeKey, source]);

  async function runJtag(action: 'select' | 'program') {
    const controller = begin('usb');
    if (!controller) return;
    const { signal } = controller;
    let transport: UsbBlasterWebUsbTransport | undefined;
    let selected: WebUsbDevice | undefined;
    try {
      selected =
        action === 'select'
          ? await usb?.requestDevice({ filters: [USB_BLASTER_FILTER] })
          : connectedDevice.current;
      if (!selected) return;
      signal.throwIfAborted();
      connectedDevice.current = selected;
      setIdCode(undefined);
      transport = await UsbBlasterWebUsbTransport.open(selected);
      signal.throwIfAborted();
      if (connectedDevice.current !== selected) return;
      const jtag = new SaylinxJtag(transport);
      if (action === 'program') {
        if (!image || image.source !== currentSource.current) {
          setError(t('Проект изменился. Соберите его снова перед загрузкой.'));
          return;
        }
        await jtag.program(image.bytes, setProgress, signal);
      } else {
        const id = await jtag.probe();
        signal.throwIfAborted();
        if (connectedDevice.current !== selected) return;
        setIdCode(id);
      }
      if (connectedDevice.current === selected) setDevice(selected);
    } catch (cause) {
      if (signal.aborted || (cause instanceof DOMException && cause.name === 'NotFoundError'))
        return;
      if (selected && connectedDevice.current !== selected) return;
      connectedDevice.current = undefined;
      setDevice(undefined);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      try {
        const warnings = await transport?.close();
        if (warnings?.length && !signal.aborted)
          setError((current) => current || warnings.join('\n'));
      } finally {
        end(controller);
      }
    }
  }

  async function exportProject() {
    try {
      const files = quartusProjectFiles(project);
      const { strToU8, zipSync } = await import('fflate');
      const zip = zipSync(
        Object.fromEntries(
          Object.entries(files).map(([name, content]) => [name, strToU8(content)]),
        ),
      );
      downloadBlob(
        'saylinx-quartus.zip',
        new Blob([new Uint8Array(zip)], { type: 'application/zip' }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Не удалось скачать проект Quartus.'));
    }
  }

  return (
    <>
      <section className="physical-card saylinx-program-card">
        <h3>{t('Сборка и загрузка Saylinx')}</h3>
        <p>
          {t(
            'Запитайте Saylinx через её USB-разъём, включите SW1 и подключите USB-Blaster к разъёму JTAG.',
          )}
        </p>
        <div className="saylinx-program-actions">
          <button
            type="button"
            className="button"
            disabled={!!operation || (!available && !demoOnly)}
            onClick={() => void build(project, source)}
          >
            <Workflow size={16} aria-hidden="true" />
            {t('Собрать битстрим')}
          </button>
          <button
            type="button"
            className="button"
            disabled={!!operation || !usb}
            onClick={() => void runJtag('select')}
          >
            <Usb size={16} aria-hidden="true" />
            {t('Выбрать USB-Blaster')}
          </button>
          <button
            type="button"
            className="button primary"
            disabled={!!operation || !device || !canLoad}
            onClick={() => void runJtag('program')}
          >
            {t('Загрузить в SRAM')}
          </button>
        </div>
        {available === false && (
          <>
            <p className="physical-muted">
              {demoOnly
                ? t('Quartus на сервере недоступен: можно собрать только готовое демо.')
                : t('Сборка Saylinx недоступна на сервере.')}
            </p>
            <button
              type="button"
              className="button"
              disabled={!!operation}
              onClick={() => {
                setAvailable(undefined);
                setDemoOnly(false);
                setHealthRetry((retry) => retry + 1);
              }}
            >
              {t('Проверить доступность сборки')}
            </button>
          </>
        )}
        {!usb && (
          <p className="physical-muted">
            {t('Для доступа к JTAG откройте Logra по HTTPS в Chrome или Edge.')}
          </p>
        )}
        <details>
          <summary>{t('Драйвер WinUSB для USB-Blaster')}</summary>
          <p>
            {t(
              'Chrome открывает USB-Blaster только с драйвером WinUSB. В Zadig выберите «Altera USB-Blaster» (09FB:6001), драйвер WinUSB и нажмите Replace Driver. Quartus после этого адаптер не увидит: чтобы вернуть штатный драйвер, удалите устройство в диспетчере устройств вместе с драйвером и переподключите его.',
            )}
          </p>
          <p>
            {t(
              'JTAG на PIAX301-V2 работает на 2,5 В. Подключайте адаптер к разъёму JTAG платы. Встроенный USB-UART работает отдельно, во вкладке «UART-терминал».',
            )}
          </p>
        </details>
        <div role="status" aria-live="polite">
          {job && <p>{job.stage}</p>}
          {image && !canLoad && <p>{t('Исходники изменились. Соберите битстрим заново.')}</p>}
          {idCode !== undefined && (
            <p>USB-Blaster · JTAG ID 0x{idCode.toString(16).toUpperCase().padStart(8, '0')}</p>
          )}
          {progress && (
            <p>
              {progress.stage} · {progress.percent}%
            </p>
          )}
        </div>
        {progress && (
          <progress max={100} value={progress.percent} aria-label={t('Передача битстрима')} />
        )}
        {error && (
          <div className="physical-error" role="alert">
            {error}
          </div>
        )}
        {job?.logs && (
          <details>
            <summary>{t('Журнал Quartus')}</summary>
            <pre className="saylinx-build-log">{job.logs}</pre>
          </details>
        )}
      </section>
      <aside className="physical-card board-profile-card">
        <h3>{t('Проверка демо')}</h3>
        <ul className="saylinx-demo-list">
          <li>{t('Левые четыре разряда показывают 1234.')}</li>
          <li>
            {t(
              'Каждая кнопка зажигает свой светодиод и точку на индикаторе. K4 также включает зуммер.',
            )}
          </li>
          <li>{t('В UART-терминале демо возвращает отправленный текст.')}</li>
        </ul>
        <a href={saylinxSchematic} target="_blank" rel="noreferrer">
          {t('Схема PIAX301-V2')} <ExternalLink size={12} aria-hidden="true" />
        </a>
        <button type="button" className="button" onClick={() => void exportProject()}>
          <Download size={16} aria-hidden="true" />
          {t('Скачать проект Quartus')}
        </button>
      </aside>
    </>
  );
}
