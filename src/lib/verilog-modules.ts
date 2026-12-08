const spaces = (token: string) => token.replace(/[^\r\n]/g, ' ');

/** Ignore comments, strings and macro definitions while keeping the original source offsets. */
export function maskVerilogSource(source: string): string {
  return source
    .replace(/"(?:\\[\s\S]|[^"\\\r\n])*"|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*/g, spaces)
    .replace(/\x60define\b(?:\\\r?\n|[^\r\n])*/g, spaces);
}

/** Keep source offsets so that only a real declaration, never an explanation, is renamed. */
export function moduleDeclarations(source: string): Array<{ name: string; start: number }> {
  const masked = maskVerilogSource(source);
  return [
    ...masked.matchAll(
      /(?<![\w$\\])(?:macro)?module\s+(?:(?:automatic|static)\s+)?(?:\\([A-Za-z_][\w$]*)(?=\s)|([A-Za-z_][\w$]*))/g,
    ),
  ].map((match) => {
    const name = match[1] ?? match[2];
    return { name, start: match.index + match[0].length - name.length };
  });
}
