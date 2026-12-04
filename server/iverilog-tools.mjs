// @ts-check
import path from 'node:path';

/** Use the server's explicit paths first, then the aliases accepted by setup. */
export function iverilogTools(
  /** @type {string} */ workspace,
  env = process.env,
  platform = process.platform,
) {
  const portable = path.join(workspace, '.tools', 'iverilog', 'mingw64');
  const bin = path.join(portable, 'bin');
  const win = platform === 'win32';
  const childEnv = { ...env };
  if (win) {
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
    childEnv[pathKey] = `${bin}${path.delimiter}${env[pathKey] ?? ''}`;
  }
  return {
    compiler:
      env.IVERILOG_PATH ??
      env.YOSIS_IVERILOG ??
      (win ? path.join(bin, 'iverilog.exe') : 'iverilog'),
    runtime: env.VVP_PATH ?? env.YOSIS_VVP ?? (win ? path.join(bin, 'vvp.exe') : 'vvp'),
    library: env.IVERILOG_LIB ?? (win ? path.join(portable, 'lib', 'ivl') : undefined),
    env: childEnv,
  };
}
