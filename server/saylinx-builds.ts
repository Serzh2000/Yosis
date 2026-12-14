import { constants } from 'node:fs';
import {
  access,
  copyFile,
  cp,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SAYLINX_RBF_BYTES, type SaylinxBuildResult } from '../shared/saylinx-programming';
import { quartusProjectFiles } from '../shared/saylinx-project';
import type { Project } from '../shared/types';
import { environmentApiOptions, LOOPBACK_HOSTS, type ApiOptions } from './api-security';
import { JobManager, type JobRecord } from './job-manager';
import { captureTool, stopProcess } from './process-limits';
import { BitstreamCache, bitstreamKey, type CachedBitstream } from './saylinx-cache';
import { RequestError } from './validation';

interface Toolchain {
  root: string;
  identity: string;
}
type Record = JobRecord<SaylinxBuildResult> & { key: string; toolchainIdentity?: string };
const bitstream = 'design.rbf';
const artifacts = new Set([bitstream]);
const unavailable = 'Сборка Saylinx недоступна на сервере.';

/** The installed release and the device database's file revisions. */
export async function quartusIdentity(root: string, local: boolean) {
  const version = await readFile(path.join(root, 'version.txt'), 'utf8');
  const database = path.join(root, 'common', 'devinfo');
  const family = path.join(database, 'cycloneive');
  const entries = [
    ...(await readdir(database, { withFileTypes: true })),
    ...(await readdir(family, { withFileTypes: true, recursive: true })),
  ];
  const files = entries
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) => path.join(entry.parentPath, entry.name));
  for (const tool of ['quartus_sh', 'quartus_map', 'quartus_fit', 'quartus_asm', 'quartus_cpf'])
    files.push(path.join(root, local ? 'bin64' : 'bin', tool + (local ? '.exe' : '')));
  const revisions = await Promise.all(
    files.sort().map(async (file) => {
      const info = await stat(file, { bigint: true });
      return [path.relative(root, file), `${info.size}`, `${info.mtimeNs}`, `${info.ctimeNs}`];
    }),
  );
  return createHash('sha256')
    .update(JSON.stringify([root, version, revisions]))
    .digest('hex');
}

export function allowsLocalQuartus(
  host: string,
  { publicOrigin, standalone, users }: Pick<ApiOptions, 'publicOrigin' | 'standalone' | 'users'>,
): boolean {
  return (
    LOOPBACK_HOSTS.has(host) && !publicOrigin && !standalone && !Object.keys(users ?? {}).length
  );
}

// Generated QSF is constrained separately. Accept literal clock definitions only,
// and re-emit them so no user-supplied Tcl runs inside Quartus.
export function saylinxClockConstraints(name: string, content: string) {
  const clock =
    /^create_clock[ \t]+-name[ \t]+([A-Za-z_][\w.-]*)[ \t]+-period[ \t]+(\d+(?:\.\d+)?)[ \t]+\[get_ports[ \t]+\{([A-Za-z_][\w]*(?:\[\d+\])?)\}\]$/;
  const safe: string[] = [];
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const text = raw.trim();
    if (!text || text.startsWith('#')) continue;
    const match = clock.exec(text);
    if (!match || !(Number(match[2]) > 0 && Number(match[2]) <= 1e9))
      throw new RequestError(
        `${name}:${index + 1} — для Saylinx ожидается create_clock -name clk -period 20 [get_ports {clk}].`,
      );
    safe.push(`create_clock -name {${match[1]}} -period ${match[2]} [get_ports {${match[3]}}]`);
  }
  return safe.join('\n') + '\n';
}

function quartusArguments(root: string, mounts: string[], command: string[]) {
  return [
    '--unshare-all',
    '--die-with-parent',
    '--new-session',
    '--clearenv',
    '--ro-bind',
    '/usr/bin',
    '/usr/bin',
    '--ro-bind',
    '/usr/lib',
    '/usr/lib',
    '--ro-bind-try',
    '/usr/lib64',
    '/usr/lib64',
    '--ro-bind-try',
    '/usr/share/locale',
    '/usr/share/locale',
    '--ro-bind-try',
    '/bin',
    '/bin',
    '--ro-bind-try',
    '/lib',
    '/lib',
    '--ro-bind-try',
    '/lib64',
    '/lib64',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--size',
    '268435456',
    '--tmpfs',
    '/tmp',
    '--dir',
    '/tmp/home',
    '--setenv',
    'HOME',
    '/tmp/home',
    '--setenv',
    'TMPDIR',
    '/tmp',
    '--setenv',
    'PATH',
    '/usr/bin:/bin',
    '--setenv',
    'LANG',
    'C',
    '--setenv',
    'QUARTUS_ROOTDIR',
    '/quartus',
    '--ro-bind',
    root,
    '/quartus',
    '--size',
    '536870912',
    '--tmpfs',
    '/project',
    ...mounts,
    '--chdir',
    '/project',
    '--',
    ...command,
  ];
}

export class SaylinxBuildManager extends JobManager<SaylinxBuildResult, Record> {
  protected readonly notFound = 'Сборка Saylinx не найдена.';
  protected readonly transientFields = ['logs'];
  protected readonly persistenceStage = 'Ошибка сохранения сборки Saylinx';
  protected readonly shutdownStage = 'Сервис завершает работу';
  protected readonly logOverflow = {
    stage: 'Журнал сборки Saylinx превышает 4 МБ.',
    error: 'Журнал сборки Saylinx превышает 4 МБ.',
  };
  private readonly timerError = 'Сборка Saylinx превысила лимит времени.';
  private readonly quartusRoot = process.env.YOSIS_QUARTUS_ROOT;
  private readonly sandbox = process.env.YOSIS_BWRAP ?? '/usr/bin/bwrap';
  /** Windows without a sandbox: set YOSIS_QUARTUS_LOCAL=1 for a single-user PC. */
  protected readonly local =
    process.platform === 'win32' && process.env.YOSIS_QUARTUS_LOCAL === '1';
  private check?: Promise<Toolchain>;
  private checkedIdentity?: string;
  private retryToolchainAt = 0;
  private readonly cache: BitstreamCache;
  /** Builds in progress by sources: an identical one waits for it instead of running Quartus. */
  private readonly building = new Map<string, Promise<void>>();

  constructor(
    root: string,
    private readonly localAllowed = allowsLocalQuartus(
      process.env.YOSIS_LISTEN_HOST ?? '127.0.0.1',
      environmentApiOptions(),
    ),
  ) {
    super(root, { capacity: 3, executor: 'saylinx', timeoutMs: 300_000 });
    this.cache = new BitstreamCache(path.join(path.dirname(this.root), '.saylinx-cache'));
    if (this.localBlocked)
      console.error(
        'Saylinx Quartus: YOSIS_QUARTUS_LOCAL=1 requires a single-user loopback server.',
      );
  }

  private quartusEnv(root: string, temp: string): NodeJS.ProcessEnv {
    const system = process.env.SystemRoot ?? 'C:\\Windows';
    return {
      SystemRoot: system,
      QUARTUS_ROOTDIR: root,
      TEMP: temp,
      TMP: temp,
      PATH: `${path.join(root, 'bin64')};${path.join(system, 'System32')}`,
    };
  }

  protected async localToolchain(root: string) {
    const bin = path.join(root, 'bin64');
    await access(path.join(bin, 'quartus_cpf.exe'), constants.X_OK);
    const dir = await mkdtemp(path.join(tmpdir(), 'logra-quartus-'));
    try {
      const probe = path.join(dir, 'device.tcl');
      await writeFile(probe, 'load_package device\nputs [get_part_list -family {Cyclone IV E}]\n');
      const result = await captureTool(path.join(bin, 'quartus_sh.exe'), ['-t', probe], {
        env: this.quartusEnv(root, dir),
        timeoutMs: 60_000,
        timeoutMessage: unavailable,
        tail: 128_000,
      });
      if (!/\bEP4CE6F17C8\b/.test(result))
        throw new Error('Quartus Cyclone IV E: EP4CE6F17C8 missing');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private get localBlocked() {
    return this.local && !this.localAllowed;
  }

  protected toolchain(): Promise<Toolchain> {
    if (this.localBlocked) return Promise.reject(new RequestError(unavailable, 503));
    if (this.check) return this.check;
    if (Date.now() < this.retryToolchainAt)
      return Promise.reject(new RequestError(unavailable, 503));
    this.check = this.installation()
      .then(async (toolchain) => {
        if (this.checkedIdentity !== toolchain.identity) {
          await (this.local
            ? this.localToolchain(toolchain.root)
            : this.sandboxedToolchain(toolchain.root));
          this.checkedIdentity = toolchain.identity;
        }
        return toolchain;
      })
      .catch((error: unknown) => {
        this.retryToolchainAt = Date.now() + 1000;
        if (this.local || (process.platform === 'linux' && this.quartusRoot))
          console.error('Saylinx Quartus:', error);
        throw new RequestError(unavailable, 503);
      })
      .finally(() => {
        this.check = undefined;
      });
    return this.check;
  }

  protected async installation(): Promise<Toolchain> {
    if (
      !this.quartusRoot ||
      !path.isAbsolute(this.quartusRoot) ||
      (!this.local && (process.platform !== 'linux' || !path.isAbsolute(this.sandbox)))
    )
      throw new Error(unavailable);
    const root = await realpath(this.quartusRoot);
    if (root === path.parse(root).root) throw new Error(unavailable);
    return { root, identity: await quartusIdentity(root, this.local) };
  }

  private async sandboxedToolchain(root: string) {
    await access(path.join(root, 'bin/quartus_cpf'), constants.X_OK);
    const dir = await mkdtemp(path.join(tmpdir(), 'logra-quartus-'));
    const probe = path.join(dir, 'device.tcl');
    try {
      await writeFile(probe, 'load_package device\nputs [get_part_list -family {Cyclone IV E}]\n');
      const args = quartusArguments(
        root,
        ['--ro-bind', probe, '/device.tcl'],
        ['/quartus/bin/quartus_sh', '-t', '/device.tcl'],
      );
      const result = await captureTool(this.sandbox, args, {
        env: {},
        timeoutMs: 15_000,
        timeoutMessage: unavailable,
        tail: 128_000,
      });
      if (!/\bEP4CE6F17C8\b/.test(result))
        throw new Error('Quartus Cyclone IV E: EP4CE6F17C8 missing');
    } finally {
      await rm(probe, { force: true });
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** `available`: Quartus builds any project. `demo`: the shipped demo needs no Quartus. */
  async health() {
    if (this.localBlocked) return { available: false, demo: false };
    return {
      available: await this.toolchain().then(
        () => true,
        () => false,
      ),
      demo: await this.cache.hasShipped(),
    };
  }

  private projectSources(project: Project) {
    try {
      return Object.entries(quartusProjectFiles(project)).map(([name, content]) => ({
        name,
        content: name.endsWith('.sdc') ? saylinxClockConstraints(name, content) : content,
      }));
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw new RequestError(error instanceof Error ? error.message : 'Ошибка проекта Saylinx.');
    }
  }

  /** A job that is already done: the bitstream was built earlier or ships with the server. */
  private async createFinished(
    sources: { name: string; content: string }[],
    key: string,
    hit: CachedBitstream,
  ) {
    const { id, directory } = await this.prepareDirectory(sources, { 'logs.txt': '' });
    await copyFile(hit.file, path.join(directory, bitstream));
    const now = new Date().toISOString();
    const record: Record = {
      directory,
      key,
      persistence: Promise.resolve(),
      result: {
        id,
        projectHash: key,
        status: 'queued',
        stage: 'Сохранение битстрима Cyclone IV',
        startedAt: now,
        finishedAt: now,
        elapsedMs: 0,
        logs: '',
        sha256: hit.sha256,
      },
    };
    this.records.set(id, record);
    await this.finish(record, 'success', 'Битстрим Cyclone IV готов (без Quartus)');
    this.trimMemory(record);
    void this.retention.sweep();
    return structuredClone(record.result);
  }

  async create(project: Project) {
    if (this.localBlocked) throw new RequestError(unavailable, 503);
    if (project.board !== 'saylinx') throw new RequestError('Выберите проект Saylinx Cyclone IV.');
    const sources = this.projectSources(project);
    const demoKey = bitstreamKey(sources);
    const shipped = await this.cache.shipped(demoKey);
    if (shipped) return this.createFinished(sources, demoKey, shipped);
    const toolchain = await this.toolchain();
    const key = bitstreamKey(sources, toolchain.identity);
    const hit = await this.cache.find(key);
    if (hit) return this.createFinished(sources, key, hit);
    const release = this.scheduler.reserve();
    try {
      const { id, directory } = await this.prepareDirectory(sources, { 'logs.txt': '' });
      return await this.enqueue(
        {
          directory,
          key,
          toolchainIdentity: toolchain.identity,
          persistence: Promise.resolve(),
          result: {
            id,
            projectHash: key,
            status: 'queued',
            stage: 'Ожидает сборки Quartus',
            startedAt: new Date().toISOString(),
            logs: '',
          },
        },
        release,
      );
    } finally {
      release();
    }
  }

  protected start(record: Record) {
    void this.compile(record);
  }

  protected async copyLocalSources(sources: string, work: string) {
    await cp(sources, work, { recursive: true });
  }

  private async compile(record: Record) {
    const sources = path.join(record.directory, 'sources');
    const artifact = path.join(record.directory, bitstream);
    record.result.status = 'running';
    record.result.stage = 'Сборка Quartus';
    void this.save(record);
    let release: (() => void) | undefined;
    try {
      // An identical build, started earlier, is waited for and its file is taken from the cache.
      for (;;) {
        const hit = await this.cache.find(record.key);
        if (this.isFinishing(record)) return;
        if (hit) {
          await copyFile(hit.file, artifact);
          record.result.sha256 = hit.sha256;
          await this.finish(record, 'success', 'Битстрим Cyclone IV готов (из кэша)');
          return;
        }
        const other = this.building.get(record.key);
        if (!other) {
          this.building.set(
            record.key,
            new Promise<void>((resolve) => {
              release = resolve;
            }),
          );
          break;
        }
        record.result.stage = 'Ждёт такую же сборку';
        await other;
      }
      record.result.stage = 'Сборка Quartus';
      const { root, identity } = await this.toolchain();
      if (record.toolchainIdentity !== identity) throw new RequestError(unavailable, 503);
      if (this.isFinishing(record)) return;
      await writeFile(artifact, '', { flag: 'wx' });
      if (this.isFinishing(record)) return;
      if (this.local) {
        const work = path.join(record.directory, 'work');
        await this.copyLocalSources(sources, work);
        if (this.isFinishing(record)) return;
        const bin = path.join(root, 'bin64');
        const env = this.quartusEnv(root, work);
        const failure = (tool: string, code: number | null) =>
          `Quartus: ${tool} exit ${code ?? 'signal'}`;
        await this.runTool(
          record,
          path.join(bin, 'quartus_sh.exe'),
          ['--flow', 'compile', path.join(work, 'yosis')],
          { env, failure },
        );
        if (this.isFinishing(record)) return;
        await this.runTool(
          record,
          path.join(bin, 'quartus_cpf.exe'),
          [
            '-c',
            '-o',
            'bitstream_compression=off',
            path.join(work, 'output_files', 'yosis.sof'),
            path.join(work, 'design.rbf'),
          ],
          { env, failure },
        );
        if (this.isFinishing(record)) return;
        await copyFile(path.join(work, 'design.rbf'), artifact);
      } else {
        const args = quartusArguments(
          root,
          ['--ro-bind', sources, '/sources', '--bind', artifact, '/artifact.rbf'],
          [
            '/bin/sh',
            '-ec',
            [
              'cp -R /sources/. .',
              '/quartus/bin/quartus_sh --flow compile yosis',
              '/quartus/bin/quartus_cpf -c -o bitstream_compression=off output_files/yosis.sof design.rbf',
              'cat design.rbf > /artifact.rbf',
            ].join('\n'),
          ],
        );
        if (this.isFinishing(record)) return;
        await this.runTool(record, this.sandbox, args, {
          env: {},
          addressSpaceMb: 8192,
          failure: (_executable, code) => `Quartus: exit ${code ?? 'signal'}`,
        });
      }
      if (this.isFinishing(record)) return;
      if ((await this.toolchain()).identity !== identity) throw new RequestError(unavailable, 503);
      if (this.isFinishing(record)) return;
      const file = await open(
        artifact,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size !== SAYLINX_RBF_BYTES)
          throw new Error('Quartus вернул битстрим неожиданного размера.');
        const bytes = await file.readFile();
        if (bytes.length !== SAYLINX_RBF_BYTES)
          throw new Error('Quartus вернул битстрим неожиданного размера.');
        record.result.sha256 = createHash('sha256').update(bytes).digest('hex');
      } finally {
        await file.close();
      }
      // A failed store only costs a rebuild later; it must not fail this build.
      await this.cache.store(record.key, artifact, record.result.sha256).catch((error: unknown) => {
        console.error('Saylinx cache:', error);
      });
      await this.finish(record, 'success', 'Битстрим Cyclone IV готов');
    } catch (error) {
      await this.finish(
        record,
        'error',
        'Ошибка сборки Saylinx',
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      // Only the build that registered itself clears the entry; waiters wake up afterwards.
      if (release) {
        this.building.delete(record.key);
        release();
      }
    }
  }

  async artifact(id: string) {
    if ((await this.get(id)).status !== 'success')
      throw new RequestError('Артефакт пока не создан.', 404);
    return this.artifactPath(id, bitstream, artifacts);
  }

  protected stop(record: Record) {
    return stopProcess(record.child, { untilClosed: true });
  }

  protected onTimeout(record: Record) {
    void this.finish(record, 'error', 'Таймаут Quartus', this.timerError);
  }

  protected interrupt(result: SaylinxBuildResult) {
    result.status = 'error';
    result.stage = 'Сборка Saylinx прервана перезапуском сервера.';
    result.error = result.stage;
  }

  protected readonly incompleteStage =
    'Битстрим Saylinx повреждён или отсутствует. Повторите сборку.';
  protected requiredArtifacts(result: SaylinxBuildResult) {
    return [
      { name: bitstream, min: SAYLINX_RBF_BYTES, max: SAYLINX_RBF_BYTES, sha256: result.sha256 },
    ];
  }
  protected async attachStored() {}

  protected cancelRecord(record: Record) {
    return this.finish(record, 'cancelled', 'Сборка Saylinx отменена');
  }
}
