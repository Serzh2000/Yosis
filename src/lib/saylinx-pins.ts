import {
  directionFits,
  saylinxConfigurationPins,
  saylinxDedicatedPins,
  saylinxResourceByPin,
  type PinDirection,
  type SaylinxResource,
} from '../../shared/saylinx-board';
import type { Project, SourceFile } from '../../shared/types';
import { t } from '../../shared/i18n';
import { parsePortsFromSource } from './pin-hints';
import { readSaylinxConstraints, saylinxPinStatement } from './saylinx';

/** The name of a board resource in the current language. */
export function resourceLabel(resource: SaylinxResource): string {
  return /[А-Яа-яЁё]/.test(resource.label) ? t(resource.label) : resource.label;
}

export interface PinIssue {
  level: 'error' | 'warning';
  message: string;
  signal?: string;
  pin?: string;
}

const isQsf = (file: SourceFile) => file.name.endsWith('.qsf');

/** Ports of the top module with their directions; null when the header cannot be read. */
export function saylinxPorts(project: Project): { name: string; direction: PinDirection }[] | null {
  return parsePortsFromSource(project);
}

function pinLine(signal: string, pin: string) {
  return `set_location_assignment PIN_${pin} -to ${signal}`;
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
  let displaced: string | undefined;
  let home: string | undefined;
  const cleaned = files.map((file) => {
    if (!isQsf(file)) return file;
    const lines = file.content.split(/\r?\n/);
    const kept = lines.filter((line) => {
      const match = saylinxPinStatement.exec(line.trim());
      if (!match) return true;
      const lineSignal = match[2] ?? match[3] ?? match[4];
      if (lineSignal !== signal && match[1] !== pin) return true;
      home ??= file.name;
      if (lineSignal !== signal) displaced = lineSignal;
      return false;
    });
    return kept.length === lines.length ? file : { ...file, content: kept.join('\n') };
  });
  const target = home ?? cleaned.find(isQsf)?.name ?? 'board.qsf';
  const line = pinLine(signal, pin);
  if (!cleaned.some((file) => file.name === target))
    return { files: [...cleaned, { name: target, content: `${line}\n` }], displaced };
  return {
    files: cleaned.map((file) =>
      file.name === target
        ? { ...file, content: `${file.content.replace(/\s*$/, '')}\n${line}\n` }
        : file,
    ),
    displaced,
  };
}

export function releaseSaylinxPin(files: SourceFile[], signal: string): SourceFile[] {
  return files.map((file) => {
    if (!isQsf(file)) return file;
    const lines = file.content.split(/\r?\n/);
    const kept = lines.filter((line) => {
      const match = saylinxPinStatement.exec(line.trim());
      return !match || (match[2] ?? match[3] ?? match[4]) !== signal;
    });
    return kept.length === lines.length ? file : { ...file, content: kept.join('\n') };
  });
}

/** Problems of the current pin plan: ports and pins that cannot work together on this board. */
export function checkSaylinxPins(project: Project): PinIssue[] {
  const issues: PinIssue[] = [];
  const { pins } = readSaylinxConstraints(project.files);
  const ports = saylinxPorts(project);
  const direction = new Map(ports?.map((port) => [port.name, port.direction]));
  for (const { signal, pin } of pins) {
    const dedicated = saylinxDedicatedPins[pin];
    if (dedicated) {
      issues.push({
        level: 'error',
        signal,
        pin,
        message: t('Вывод {pin} служебный ({name}) и не доступен как обычный.', {
          pin,
          name: dedicated,
        }),
      });
      continue;
    }
    const special = saylinxConfigurationPins[pin];
    if (special)
      issues.push({
        level: 'warning',
        signal,
        pin,
        message: t(
          'Вывод {pin} используется при загрузке ({name}); Quartus может потребовать отдельной настройки.',
          {
            pin,
            name: special,
          },
        ),
      });
    if (ports && !direction.has(signal))
      issues.push({
        level: 'error',
        signal,
        pin,
        message: t('Порта {signal} нет у верхнего модуля.', { signal }),
      });
    const resource = saylinxResourceByPin(pin);
    if (!resource) {
      if (!special)
        issues.push({
          level: 'warning',
          signal,
          pin,
          message: t(
            'Вывод {pin} никуда не подключён на плате по списку ресурсов. Проверьте схему.',
            { pin },
          ),
        });
      continue;
    }
    const port = direction.get(signal);
    if (port && !directionFits(port, resource.direction))
      issues.push({
        level: 'error',
        signal,
        pin,
        message:
          port === 'input'
            ? t('{signal} — вход, а {label} — выход платы.', {
                signal,
                label: resourceLabel(resource),
              })
            : port === 'output'
              ? t('{signal} — выход, а {label} — вход платы.', {
                  signal,
                  label: resourceLabel(resource),
                })
              : t('{signal} — двунаправленный порт, а {label} не двунаправленный.', {
                  signal,
                  label: resourceLabel(resource),
                }),
      });
  }
  const placed = new Set(pins.map((item) => item.signal));
  for (const port of ports ?? [])
    if (!placed.has(port.name))
      issues.push({
        level: 'warning',
        signal: port.name,
        message: t('Порт {signal} не назначен на вывод: Quartus выберет вывод сам.', {
          signal: port.name,
        }),
      });
  return issues;
}
