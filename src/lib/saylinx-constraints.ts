import { t } from '../../shared/i18n';
import type { Project } from '../../shared/types';

const signalName = String.raw`[\w$]+(?:\[\d+\])?`;
export const saylinxSignalName = new RegExp(`^${signalName}$`);
export const saylinxPinStatement = new RegExp(
  String.raw`^set_location_assignment\s+PIN_([A-Z]{1,2}[1-9][0-9]?)\s+-to\s+(?:\{(${signalName})\}|"(${signalName})"|(${signalName}))$`,
);

export const SAYLINX_DIAGNOSTIC_LIMIT = 20;

/** In Yosis .qsf files contain pin assignments. Quartus project settings are generated at export. */
export function readSaylinxConstraints(files: Project['files']) {
  const pins: { pin: string; signal: string }[] = [];
  const issues: string[] = [];
  let omitted = 0;
  const report = (message: () => string) => {
    if (issues.length < SAYLINX_DIAGNOSTIC_LIMIT) issues.push(message());
    else omitted++;
  };
  const usedPins = new Set<string>();
  const usedSignals = new Set<string>();
  for (const file of files.filter(({ name }) => name.endsWith('.qsf'))) {
    for (const [index, line] of file.content.split(/\r?\n/).entries()) {
      const statement = line.trim();
      if (!statement || statement.startsWith('#')) continue;
      const match = saylinxPinStatement.exec(statement);
      const location = `${file.name}:${index + 1}`;
      if (!match) {
        report(() =>
          t('{location} — ожидается set_location_assignment PIN_… -to {port}.', { location }),
        );
        continue;
      }
      const pin = match[1];
      const signal = match[2] ?? match[3] ?? match[4];
      if (usedPins.has(pin) || usedSignals.has(signal)) {
        report(() =>
          t('{location} — вывод {pin} или порт {signal} уже назначен.', { location, pin, signal }),
        );
        continue;
      }
      pins.push({ pin, signal });
      usedPins.add(pin);
      usedSignals.add(signal);
    }
  }
  if (omitted) issues.push(t('… и ещё {count}.', { count: omitted }));
  return { pins, issues };
}
