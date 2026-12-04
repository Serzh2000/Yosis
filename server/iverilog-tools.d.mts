export function iverilogTools(
  workspace: string,
  env?: NodeJS.ProcessEnv,
  platform?: NodeJS.Platform,
): {
  compiler: string;
  runtime: string;
  library?: string;
  env: NodeJS.ProcessEnv;
};
