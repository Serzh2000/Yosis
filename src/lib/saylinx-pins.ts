import { t } from '../../shared/i18n';
import { saylinxPinStatement, saylinxSignalName } from '../../shared/saylinx-constraints';
import type { SourceFile } from '../../shared/types';

export {
  checkSaylinxPins,
  resourceLabel,
  saylinxPortPlan,
  SAYLINX_PORT_LIMIT,
} from '../../shared/saylinx-pins';

const isQsf = (file: SourceFile) => file.name.endsWith('.qsf');

function pinLine(signal: string, pin: string) {
  return `set_location_assignment PIN_${pin} -to ${signal}`;
}

function keepQsfLines(file: SourceFile, keep: (line: string) => boolean): SourceFile {
  if (!isQsf(file)) return file;
  const lines = file.content.split(/(?<=\n)/);
  const kept = lines.filter(keep);
  return kept.length === lines.length ? file : { ...file, content: kept.join('') };
}

/**
 * Put `signal` on `pin` in the project's .qsf. A line that held the port or the pin is replaced;
 * other lines and comments stay. `displaced` is the port that lost the pin, if any.
 */
export function assignSaylinxPin(
  files: SourceFile[],
  signal: string,
  pin: string,
): { files: SourceFile[]; displaced?: string } {
  if (!saylinxSignalName.test(signal))
    throw new Error(t('Введите имя порта без пробелов, например led или led[1].'));
  let displaced: string | undefined;
  let home: string | undefined;
  const cleaned = files.map((file) =>
    keepQsfLines(file, (line) => {
      const match = saylinxPinStatement.exec(line.trim());
      if (!match) return true;
      const lineSignal = match[2] ?? match[3] ?? match[4];
      if (lineSignal !== signal && match[1] !== pin) return true;
      home ??= file.name;
      if (lineSignal !== signal) displaced = lineSignal;
      return false;
    }),
  );
  const target = home ?? cleaned.find(isQsf)?.name ?? 'board.qsf';
  const line = pinLine(signal, pin);
  if (!cleaned.some((file) => file.name === target))
    return { files: [...cleaned, { name: target, content: `${line}\n` }], displaced };
  const newline = files.find((file) => file.name === target)?.content.includes('\r\n')
    ? '\r\n'
    : '\n';
  const updated = cleaned.map((file) => {
    if (file.name !== target) return file;
    const separator = file.content && !file.content.endsWith('\n') ? newline : '';
    return { ...file, content: `${file.content}${separator}${line}${newline}` };
  });
  return { files: updated, displaced };
}

export function releaseSaylinxPin(files: SourceFile[], signal: string): SourceFile[] {
  return files.map((file) =>
    keepQsfLines(file, (line) => {
      const match = saylinxPinStatement.exec(line.trim());
      return !match || (match[2] ?? match[3] ?? match[4]) !== signal;
    }),
  );
}
