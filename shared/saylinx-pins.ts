import { t } from './i18n';
import {
  directionFits,
  saylinxConfigurationPins,
  saylinxDedicatedPins,
  saylinxResourceByPin,
  type SaylinxResource,
} from './saylinx-board';
import { readSaylinxConstraints } from './saylinx-constraints';
import type { Project } from './types';
import { expandPortDeclarations, inspectPortDeclarations } from './verilog-ports';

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

export const SAYLINX_PORT_LIMIT = 512;

export function saylinxPortPlan(project: Project) {
  const parsed = inspectPortDeclarations(project);
  const declarations = parsed?.declarations ?? null;
  const count = declarations?.reduce((total, { range }) => total + (range?.width ?? 1), 0) ?? 0;
  const tooMany = count > SAYLINX_PORT_LIMIT;
  const ports = declarations && !tooMany ? expandPortDeclarations(declarations) : null;
  return {
    declarations,
    ports,
    tooMany,
    conditional: parsed?.conditional ?? false,
    complete: parsed?.complete ?? false,
  };
}

/** Problems of the current pin plan: ports and pins that cannot work together on this board. */
export function checkSaylinxPins(
  project: Project,
  pins = readSaylinxConstraints(project.files).pins,
  { declarations, ports, conditional, complete } = saylinxPortPlan(project),
): PinIssue[] {
  const issues: PinIssue[] = [];
  const portIssue = conditional ? 'warning' : 'error';
  const byName = new Map(declarations?.map((port) => [port.name, port]));
  const declaration = (signal: string) => {
    const indexed = /^(.*)\[(0|[1-9]\d*)\]$/.exec(signal);
    const port = byName.get(indexed?.[1] ?? signal);
    if (!port) return;
    if (port.range === undefined) return port;
    if (port.range === null) return indexed ? undefined : port;
    const bit = indexed ? Number(indexed[2]) - port.range.low : -1;
    if (bit >= 0 && bit < port.range.width) return port;
  };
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
    const declared = declaration(signal);
    const port = declared?.direction;
    if (!port && (complete || byName.size > 0))
      issues.push({
        level: complete ? portIssue : 'warning',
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
    if (resource.direction === 'input' && (!port || declared?.conditional)) {
      issues.push({
        level: 'error',
        signal,
        pin,
        message: t(
          'Для вывода {pin} ({label}) подтвердите направление порта {signal}: объявите его входом.',
          { signal, pin, label: resourceLabel(resource) },
        ),
      });
    } else if (port && !directionFits(port, resource.direction))
      issues.push({
        level: declared?.conditional ? 'warning' : 'error',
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
