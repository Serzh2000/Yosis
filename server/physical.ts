import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Project, YosysNetlist } from '../shared/types';
import { boards, type TangBoardId } from '../shared/boards';
import type { PhysicalConfig, PhysicalResult, PhysicalToolStatus } from '../shared/physical';
import type { FlattenRequest, FlattenWorkerMessage } from '../shared/worker-protocol';
import { BuildManager } from './builds';
import { readStoredNetlist } from './stored-netlist';
import { JOB_ID, TERMINAL } from './job-constants';
import { JobManager, type JobRecord } from './job-manager';
import { captureTool, stopProcess } from './process-limits';
import { RequestError, projectHash } from './validation';
import { fixCarryHeads } from './carry-head';
import { dropUnconstrainedPads, reservedPinsUsed, configurationFlags } from './unconstrained';
import { pllClockConstraints, prepareSdc } from './sdc';
import { workspace } from './paths';

const RUNNER = fileURLToPath(new URL('./physical-yosys-runner.mjs', import.meta.url));
const ARTIFACTS: Record<string, string> = {
  'placement.json': 'application/json',
  'timing.json': 'application/json',
  'design.fs': 'application/octet-stream',
  'logs.txt': 'text/plain; charset=utf-8',
};
interface PhysicalJob extends JobRecord<PhysicalResult> {
  project: Project & { board: TangBoardId };
  technology: YosysNetlist;
  rtl?: YosysNetlist;
  /** Отмена ожиданий, которые не привязаны к дочернему процессу (проверка nextpnr). */
  abort: AbortController;
}

export function validatePhysicalConfig(value: unknown, project: Project): PhysicalConfig {
  if (!value || typeof value !== 'object')
    throw new RequestError('Укажите файл ограничений и частоту.');
  const config = value as Record<string, unknown>;
  if (
    typeof config.cstFile !== 'string' ||
    !/\.cst$/.test(config.cstFile) ||
    !project.files.some((file) => file.name === config.cstFile)
  )
    throw new RequestError('Выберите существующий .cst из проекта.');
  if (
    typeof config.frequencyMHz !== 'number' ||
    !Number.isFinite(config.frequencyMHz) ||
    config.frequencyMHz < 1 ||
    config.frequencyMHz > 500
  )
    throw new RequestError('Целевая частота должна быть от 1 до 500 МГц.');
  return { cstFile: config.cstFile, frequencyMHz: config.frequencyMHz };
}

export function timingFailures(log: string): string[] {
  const clocks = new Map<string, { line: string; failed: boolean }>();
  for (const match of log.matchAll(
    /^.*Max frequency for clock '([^']+)'.*\((PASS|FAIL) at [^\r\n]*$/gm,
  )) {
    clocks.set(match[1], { line: match[0], failed: match[2] === 'FAIL' });
  }
  return Array.from(clocks.values())
    .filter(({ failed }) => failed)
    .map(({ line }) => line);
}

/** The first command after the Apicula .fs preamble (0x06) identifies the chip. */
export function checkBitstreamTarget(content: Buffer, board: TangBoardId): string {
  const target = boards[board];
  const command = content
    .subarray(0, 4096)
    .toString('latin1')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//'))[3];
  const id = /^000001100{24}([01]{32})$/.exec(command ?? '')?.[1];
  if (!id || Number.parseInt(id, 2) !== Number.parseInt(target.deviceId, 16))
    throw new Error(
      `Идентификатор кристалла в .fs не соответствует плате ${target.name}. Проверьте выбор платы и сборку.`,
    );
  return createHash('sha256').update(content).digest('hex');
}

export class PhysicalManager extends JobManager<PhysicalResult, PhysicalJob> {
  protected readonly notFound = 'Размещение не найдено.';
  protected readonly logOverflow = {
    stage: 'Журнал размещения превышает 4 МБ.',
    error: 'Журнал размещения превышает 4 МБ.',
  };
  protected readonly shutdownStage = 'Сервис завершает работу';
  protected readonly persistenceStage = 'Ошибка сохранения размещения';
  protected readonly transientFields = ['placed', 'report', 'logs'];
  /** Журнал целиком пишется вместе с метаданными (см. snapshotWriter). */
  protected readonly appendsLogFile = false;
  private probe?: Promise<PhysicalToolStatus>;
  private probeChild?: ChildProcess;
  private toolsDirectory = path.join(workspace, '.tools/gowin');
  private nextpnr =
    process.env.YOSIS_NEXTPNR ??
    path.join(
      this.toolsDirectory,
      process.platform === 'win32'
        ? 'Scripts/yowasp-nextpnr-himbaechel-gowin.exe'
        : 'bin/yowasp-nextpnr-himbaechel-gowin',
    );
  private packer =
    process.env.YOSIS_GOWIN_PACK ??
    path.join(
      this.toolsDirectory,
      process.platform === 'win32' ? 'Scripts/gowin_pack.exe' : 'bin/gowin_pack',
    );

  constructor(
    root: string,
    private builds: BuildManager,
    timeoutMs = 240000,
  ) {
    super(root, { capacity: 4, executor: 'physical', timeoutMs });
  }

  health(): Promise<PhysicalToolStatus> {
    return (this.probe ??= (async () => {
      const result: PhysicalToolStatus = {
        available: false,
        engine: 'YoWASP nextpnr · himbaechel/gowin',
        bitstreamAvailable: false,
      };
      try {
        await access(this.nextpnr);
        const logs = await captureTool(this.nextpnr, ['--version'], {
          env: this.environment(),
          timeoutMs: 120000,
          timeoutMessage: 'Проверка nextpnr превысила 120 секунд.',
          name: 'nextpnr',
          tail: 256000,
          track: (child) => {
            this.probeChild = child;
          },
        });
        result.available = true;
        result.nextpnrVersion =
          logs
            .split(/\r?\n/)
            .find((line) => /nextpnr.*(?:version|\d+\.)/i.test(line))
            ?.trim() ?? logs.trim().slice(0, 200);
        try {
          await access(this.packer);
          result.bitstreamAvailable = true;
        } catch {
          /* Placement remains useful without the packer. */
        }
      } catch (cause) {
        result.error =
          cause instanceof Error && !/ENOENT/.test(cause.message)
            ? cause.message
            : 'Установите локальный Gowin-тулчейн командой npm run setup:gowin.';
        setTimeout(() => {
          this.probe = undefined;
        }, 10000).unref();
      }
      return result;
    })());
  }
  private environment(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      YOWASP_CACHE_DIR: process.env.YOWASP_CACHE_DIR ?? path.join(workspace, '.tools/gowin-cache'),
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME ?? path.join(workspace, '.tools/gowin-cache'),
      PYTHONUTF8: '1',
    };
  }
  async create(project: Project, buildId: string, value: unknown): Promise<PhysicalResult> {
    if (project.board === 'saylinx')
      throw new RequestError('Для Saylinx Cyclone IV соберите проект в Quartus Prime Lite.');
    const release = this.scheduler.reserve();
    try {
      const config = validatePhysicalConfig(value, project);
      const taken = reservedPinsUsed(
        project.files.find((file) => file.name === config.cstFile)?.content ?? '',
        project.board,
      )[0];
      if (taken && !taken.role)
        throw new RequestError(
          `Порту ${taken.port} назначен вывод ${taken.pin} вне корпуса ${boards[project.board].package}. Выберите другой вывод во вкладке «Выводы».`,
        );
      if (taken)
        throw new RequestError(
          `Порту ${taken.port} назначен вывод ${taken.pin} (${taken.role}): этот контакт недоступен для сигналов проекта. Выберите другой вывод во вкладке «Выводы».`,
        );
      if (typeof buildId !== 'string' || !JOB_ID.test(buildId))
        throw new RequestError('Сначала синтезируйте проект.');
      const build = await this.builds.get(buildId);
      if (build.status !== 'success' || !build.technology)
        throw new RequestError('Для размещения нужен завершённый синтез.');
      if (build.projectHash !== projectHash(project))
        throw new RequestError(
          'Исходники или .cst изменились после синтеза. Синтезируйте текущий проект.',
        );
      if (this.scheduler.stopping) throw new RequestError('Сервис завершает работу.', 503);
      const { id, directory } = await this.prepareDirectory(
        project.files.filter((file) => file.name === config.cstFile || file.name.endsWith('.sdc')),
        { 'project.json': JSON.stringify(project, null, 2) },
      );
      const result: PhysicalResult = {
        id,
        buildId,
        projectHash: build.projectHash,
        status: 'queued',
        stage: 'В очереди',
        startedAt: new Date().toISOString(),
        logs: '',
        config,
        engine: 'YoWASP nextpnr · himbaechel/gowin',
        bitstreamAvailable: false,
      };
      if (this.scheduler.stopping) throw new RequestError('Сервис завершает работу.', 503);
      return await this.enqueue(
        {
          result,
          project: structuredClone({ ...project, board: project.board }),
          technology: build.technology,
          rtl: build.rtl,
          directory,
          persistence: Promise.resolve(),
          abort: new AbortController(),
        },
        release,
      );
    } finally {
      release();
    }
  }

  /** Любая ошибка чтения сохранённого размещения означает «не найдено». */
  override async get(id: string): Promise<PhysicalResult> {
    try {
      return await super.get(id);
    } catch (cause) {
      if (cause instanceof RequestError) throw cause;
      throw new RequestError(this.notFound, 404);
    }
  }
  async artifact(
    id: string,
    name: string,
  ): Promise<{ filename: string; content: Buffer; mime: string }> {
    if (!JOB_ID.test(id) || !Object.hasOwn(ARTIFACTS, name))
      throw new RequestError('Артефакт не найден.', 404);
    const result = await this.get(id);
    if (!TERMINAL.has(result.status))
      throw new RequestError('Дождитесь завершения размещения.', 409);
    if (name === 'design.fs' && !result.bitstreamAvailable)
      throw new RequestError('Битстрим не создан.', 404);
    await this.records.get(id)?.persistence;
    try {
      return {
        filename: name,
        content: await readFile(path.join(this.root, id, name)),
        mime: ARTIFACTS[name],
      };
    } catch {
      throw new RequestError('Артефакт не создан.', 404);
    }
  }

  protected interrupt(result: PhysicalResult) {
    result.status = 'error';
    result.bitstreamAvailable = false;
    result.stage = 'Размещение прервано перезапуском сервиса';
    result.error = result.stage;
  }
  protected readonly incompleteStage =
    'Сохранённое размещение неполно. Запустите размещение заново.';
  protected requiredArtifacts(result: PhysicalResult) {
    return result.bitstreamAvailable
      ? [{ name: 'placement.json' }, { name: 'design.fs', sha256: result.bitstreamSha256 }]
      : [{ name: 'placement.json' }];
  }
  protected override incomplete(result: PhysicalResult) {
    super.incomplete(result);
    result.bitstreamAvailable = false;
  }
  protected async attachStored(result: PhysicalResult, directory: string) {
    result.placed = await readStoredNetlist(path.join(directory, 'placement.json'));
    if (!result.placed) this.incomplete(result);
    try {
      result.report = JSON.parse(await readFile(path.join(directory, 'timing.json'), 'utf8'));
    } catch {
      /* No clocks may produce no timing report. */
    }
  }
  protected async cancelRecord(job: PhysicalJob) {
    await this.finish(job, 'cancelled', 'Отменено');
  }
  protected onTimeout(job: PhysicalJob) {
    void this.finish(job, 'error', 'Размещение превысило лимит времени.');
  }
  protected start(job: PhysicalJob) {
    void this.perform(job);
  }
  protected async releaseTools() {
    if (this.probeChild) await this.stopChild(this.probeChild);
  }
  /** Сообщение об ошибке размещения совпадает с его стадией. */
  protected finish(
    job: PhysicalJob,
    status: 'success' | 'error' | 'cancelled',
    stage: string,
    error = status === 'error' ? stage : undefined,
  ) {
    return super.finish(job, status, stage, error);
  }
  protected async stop(job: PhysicalJob) {
    job.abort.abort();
    if (job.child) await this.stopChild(job.child);
  }
  protected finalize(_job: PhysicalJob, result: PhysicalResult) {
    if (result.status !== 'success') result.bitstreamAvailable = false;
  }
  protected afterFinish(job: PhysicalJob) {
    this.trimMemory(job);
  }
  /** Метаданные и журнал пишутся вместе: журнал размещения не дописывается по частям. */
  protected snapshotWriter(job: PhysicalJob, result = job.result) {
    const writeMetadata = super.snapshotWriter(job, result);
    const { logs } = result;
    return async () => {
      await writeFile(path.join(job.directory, 'logs.txt'), logs, 'utf8');
      await writeMetadata();
    };
  }
  private stopChild(child: ChildProcess) {
    return stopProcess(child, { untilClosed: true });
  }

  /** Встроенная SDRAM GW2AR даёт в каждом запуске полсотни строк «Cell … not found»: убираем их. */
  protected override appendLog(record: PhysicalJob, text: string) {
    super.appendLog(
      record,
      text
        .replace(/^Info: Cell (?:O|IO)_sdram_\S+ not found.*\r?\n/gm, '')
        .replace(/^.*Feature 'write_xaiger2' is experimental.*\r?\n/gm, ''),
    );
  }

  private async perform(job: PhysicalJob) {
    job.result.status = 'running';
    try {
      job.result.stage = 'Проверка nextpnr';
      await this.save(job);
      const health = await this.waitFor(job, this.health());
      if (this.isFinishing(job)) return;
      if (!health.available) throw new Error(health.error ?? 'nextpnr недоступен.');
      // The same project placed by another nextpnr may land differently: keep the version with the log.
      if (health.nextpnrVersion)
        this.appendLog(
          job,
          `Инструменты: ${health.nextpnrVersion}
`,
        );
      job.result.stage = 'Подготовка плоского нетлиста';
      await this.save(job);
      if (this.isFinishing(job)) return;
      const whole = await this.flatten(job);
      if (this.isFinishing(job)) return;
      const board = job.project.board;
      const target = boards[board];
      const cst =
        job.project.files.find((file) => file.name === job.result.config.cstFile)?.content ?? '';
      const {
        json: flat,
        dropped,
        cst: placedCst,
      } = dropUnconstrainedPads(whole, cst, job.project.top, board);
      if (dropped.length)
        this.appendLog(
          job,
          `\nПредупреждение: портам ${dropped.join(', ')} не назначен вывод в ${job.result.config.cstFile}. Они не попали в битстрим: выходы никуда не выведены, входы читаются как 0. Назначьте им выводы во вкладке «Выводы», если они нужны.\n`,
        );
      // A tri-state buffer that did not become TBUF/IOBUF cannot be placed: nextpnr would stop
      // with a message about an unknown cell type. Say what to do instead.
      if (flat.includes('"$_TBUF_"'))
        throw new Error(
          'Трёхстабильный выход (значение z) остался вне вывода платы: такой буфер можно разместить только на внешнем порту верхнего модуля. Выведите шину на порт (inout или output) или уберите z из внутренней логики.',
        );
      await writeFile(path.join(job.directory, 'flat.json'), flat);
      // The constraints nextpnr reads: the pupil's file plus pins for the N side of LVDS pairs.
      await writeFile(path.join(job.directory, 'placement.cst'), placedCst, 'utf8');
      const userSdc = prepareSdc(job.project.files, flat, job.project.top, (line) =>
        this.appendLog(job, line),
      );
      // Outputs of a PLL run at their own frequency, which nextpnr cannot work out by itself.
      const constrained = new Set(
        [...userSdc.matchAll(/get_nets \{([^}]+)\}/g)].map((match) => match[1]),
      );
      const pllSdc = pllClockConstraints(flat, job.project.top, constrained, (output) =>
        this.appendLog(
          job,
          `\nПредупреждение: для выхода rPLL ${output} не найдена однозначная скалярная тактовая сеть, ограничение не применено.\n`,
        ),
      );
      const sdcText = userSdc + pllSdc;
      const sdc = sdcText !== '';
      if (sdc) await writeFile(path.join(job.directory, 'placement.sdc'), sdcText, 'utf8');
      if (this.isFinishing(job)) return;
      job.result.stage = 'Размещение и трассировка';
      this.appendLog(job, `\n${target.name} · ${target.device} · ${target.family}\n`);
      await this.save(job);
      if (this.isFinishing(job)) return;
      const packFlags = configurationFlags(placedCst, board);
      await this.command(job, this.nextpnr, [
        '--device',
        target.device,
        '--vopt',
        `family=${target.family}`,
        '--vopt',
        'cst=placement.cst',
        // GW5A emits a PINCFG cell. Its SSPI selection must match the packer.
        ...(target.family.startsWith('GW5') && packFlags.includes('--sspi_as_gpio')
          ? ['--vopt', 'sspi_as_gpio']
          : []),
        '--json',
        'flat.json',
        '--write',
        'placement.json',
        '--report',
        'timing.json',
        '--freq',
        String(job.result.config.frequencyMHz),
        // Fmax below the target is not a failure of the design: the pupil still gets a placement,
        // a bitstream and a clear warning instead of a bare exit code.
        '--timing-allow-fail',
        // Timing constraints of the pupil (clock periods of derived clocks, false paths).
        ...(sdc ? ['--sdc', 'placement.sdc'] : []),
      ]);
      // nextpnr prints the figure twice (after placement and after routing): the last one counts.
      for (const line of timingFailures(job.result.logs))
        this.appendLog(
          job,
          `\nПредупреждение: схема не успевает на заданной частоте: ${line.replace(/^\s*Info:\s*/, '')}\n`,
        );
      if (this.isFinishing(job)) return;
      // Older nextpnr writes a wrong table into the head of some carry chains (apicula #541).
      const placement = fixCarryHeads(
        await readFile(path.join(job.directory, 'placement.json'), 'utf8'),
      );
      if (placement.fixed) {
        await writeFile(path.join(job.directory, 'placement.json'), placement.json, 'utf8');
        this.appendLog(
          job,
          `\nИсправлена таблица в начале цепочки переноса (${placement.fixed}): nextpnr этой версии ставит туда 0x505a, из-за чего результат зависел от места на кристалле.\n`,
        );
      }
      job.result.placed = JSON.parse(placement.json) as YosysNetlist;
      try {
        job.result.report = JSON.parse(
          await readFile(path.join(job.directory, 'timing.json'), 'utf8'),
        );
      } catch {
        /* Some combinational designs have no timed paths. */
      }
      if (health.bitstreamAvailable) {
        job.result.stage = 'Генерация битстрима Apicula';
        await this.save(job);
        if (this.isFinishing(job)) return;
        await this.command(job, this.packer, [
          '-d',
          target.family,
          '-o',
          'design.fs',
          // Only release SSPI pins that are actually used on this package.
          ...packFlags,
          'placement.json',
        ]);
        if (this.isFinishing(job)) return;
        job.result.bitstreamSha256 = checkBitstreamTarget(
          await readFile(path.join(job.directory, 'design.fs')),
          board,
        );
        job.result.bitstreamAvailable = true;
      }
      await this.finish(
        job,
        'success',
        job.result.bitstreamAvailable ? 'Битстрим готов' : 'Размещение готово',
      );
    } catch (cause) {
      if (!this.isFinishing(job))
        await this.finish(job, 'error', cause instanceof Error ? cause.message : String(cause));
    }
  }
  private waitFor<T>(job: PhysicalJob, operation: Promise<T>): Promise<T> {
    if (job.abort.signal.aborted) return Promise.reject(new Error('Размещение отменено.'));
    return new Promise((resolve, reject) => {
      const abort = () => reject(new Error('Размещение отменено.'));
      job.abort.signal.addEventListener('abort', abort, { once: true });
      operation
        .then(resolve, reject)
        .finally(() => job.abort.signal.removeEventListener('abort', abort));
    });
  }
  private flatten(job: PhysicalJob): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = fork(RUNNER, [], {
        execArgv: ['--max-old-space-size=2048'],
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      });
      job.child = child;
      let text: string | undefined, error: string | undefined;
      child.on('message', (message) => {
        const value = message as FlattenWorkerMessage;
        if (value.type === 'log') this.appendLog(job, value.text ?? '');
        else if (value.type === 'flat') text = value.text;
        else if (value.type === 'error') error = value.error;
      });
      child.stderr?.on('data', (data) => this.appendLog(job, String(data)));
      child.once('error', reject);
      child.once('close', (code) => {
        if (job.child === child) job.child = undefined;
        if (code === 0 && text) resolve(text);
        else reject(new Error(error ?? 'Не удалось подготовить нетлист.'));
      });
      child.send({
        board: job.project.board,
        technology: job.technology,
        rtl: job.rtl,
        top: job.project.top,
      } satisfies FlattenRequest);
    });
  }
  private command(job: PhysicalJob, executable: string, args: string[]) {
    return this.runTool(job, executable, args, {
      env: this.environment(),
      failure: (tool, code) => {
        const reason = [
          ...job.result.logs.matchAll(/^(?:ERROR|Exception|ValueError|[A-Za-z]*Error):\s*(.+)$/gm),
        ]
          .pop()?.[1]
          ?.trim();
        return reason
          ? `Инструмент ${tool} завершился с кодом ${code}: ${reason}`
          : `Инструмент ${tool} завершился с кодом ${code}. Подробности в журнале.`;
      },
    });
  }
}
