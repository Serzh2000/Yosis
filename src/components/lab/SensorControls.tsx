import { useId } from 'react';
import { FlaskConical } from 'lucide-react';
import { decimal, type PartDef, type PartOptions } from '../../lib/lab/catalog';
import { binarySensorOn, sensorFields, sensorFieldValue } from '../../lib/lab/sensor-controls';
import type { LabPart, LabRuntime } from '../../lib/lab/runtime';
import { toolsForSensor } from '../../lib/lab/sensor-stimuli';
import { t } from '../../lib/i18n';
import { BusPartBody } from './BusPartView';
import { toolInfo, type ToolKind } from './reference/src/mcu/environment';

interface Props {
  part: LabPart;
  def: PartDef;
  effective: PartOptions;
  runtime: LabRuntime | null;
  onCheck: (kind: ToolKind) => void;
  onChange: (key: string, value: unknown) => void;
  act: (name: string, value?: unknown) => void;
}

export function SensorControls({ part, def, effective, runtime, onCheck, onChange, act }: Props) {
  const id = useId();
  const fields = sensorFields(def.id);
  const binary = def.shape === 'sensor' && !fields.length;
  const tools = toolsForSensor(def.id);
  const device = runtime?.devices.get(part.uid);
  const remote = def.id === 'ir-receiver' && device;
  if (!binary && !fields.length && !remote) return null;
  const wiredCh0 =
    def.id === 'adc-mcp3008' && device && runtime?.analogInput(device, 'CH0') !== undefined;
  const ao = def.shape === 'sensor' ? runtime?.analogVoltage(`${part.uid}:AO`) : undefined;
  const formatValue = (value: number, unit: string) =>
    `${decimal(String(value))}${unit ? ` ${unit}` : ''}`;

  return (
    <section className="lab-sensor-controls" aria-labelledby={id}>
      <h4 id={id}>{t(def.id === 'adc-mcp3008' ? 'Измерение' : 'Проверить датчик')}</h4>
      {binary && (
        <label className="lab-sensor-toggle">
          <input
            type="checkbox"
            checked={binarySensorOn(part.opts)}
            onChange={(event) => onChange('on', [event.target.checked])}
          />
          {String(def.params?.hit)}
          <output>OUT {binarySensorOn(effective) ? 1 : 0}</output>
        </label>
      )}
      {fields.map((field) => {
        const value = sensorFieldValue(def.id, part.opts, field);
        const current = sensorFieldValue(def.id, effective, field);
        return (
          <label key={field.key} className="lab-sensor-range">
            <span>{field.label}</span>
            <output>{formatValue(value, field.unit)}</output>
            <input
              type="range"
              aria-label={field.label}
              aria-valuetext={formatValue(value, field.unit)}
              min={field.min}
              max={field.max}
              step={field.step}
              value={value}
              disabled={Boolean(wiredCh0)}
              onChange={(event) => onChange(field.key, Number(event.target.value))}
            />
            {current !== value && (
              <small>
                {t('С воздействием: {value}', { value: formatValue(current, field.unit) })}
              </small>
            )}
          </label>
        );
      })}
      {typeof ao === 'number' && <small>AO {t('{n} В', { n: decimal(ao.toFixed(2)) })}</small>}
      {wiredCh0 && <small>{t('CH0 получает сигнал по проводу.')}</small>}
      {remote && <BusPartBody device={remote} version={remote.viewVersion} act={act} />}
      {tools.length > 0 && (
        <div className="lab-sensor-tools">
          {tools.map((kind) => (
            <button
              key={kind}
              type="button"
              className="button subtle"
              onClick={() => onCheck(kind)}
            >
              <FlaskConical size={14} aria-hidden="true" /> {t(toolInfo[kind].name)}
            </button>
          ))}
        </div>
      )}
      {device && runtime?.unpowered.has(part.uid) && (
        <small className="lab-warn">{t('Подключите питание VCC и GND.')}</small>
      )}
    </section>
  );
}
