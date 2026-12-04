import { t } from '../../../shared/i18n';
import { analogSensors, sensorStimulus } from './analog-sensors';
import type { PartOptions } from './catalog';

interface SensorField {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  defaultValue: number;
  extra?: number;
}

const fields: Readonly<Record<string, readonly SensorField[]>> = {
  lm75: [
    {
      key: 'temp',
      label: t('Температура'),
      min: -25,
      max: 100,
      step: 0.5,
      unit: '°C',
      defaultValue: 25,
      extra: 0,
    },
  ],
  'hc-sr04': [
    {
      key: 'distance',
      label: t('Расстояние'),
      min: 2,
      max: 400,
      step: 1,
      unit: t('см'),
      defaultValue: 50,
    },
  ],
  dht11: [
    {
      key: 'temp',
      label: t('Температура'),
      min: 0,
      max: 50,
      step: 1,
      unit: '°C',
      defaultValue: 24,
      extra: 0,
    },
    {
      key: 'humidity',
      label: t('Влажность'),
      min: 20,
      max: 90,
      step: 1,
      unit: '%',
      defaultValue: 45,
      extra: 1,
    },
  ],
  'adc-mcp3008': [
    {
      key: 'value',
      label: t('Потенциометр, канал 0'),
      min: 0,
      max: 1023,
      step: 1,
      unit: '',
      defaultValue: 512,
    },
  ],
};

export function sensorFields(id: string): readonly SensorField[] {
  const analog = analogSensors[id];
  return analog ? [{ ...analog, key: 'stimulus' }] : (fields[id] ?? []);
}

export function boundSensorValue(field: SensorField, raw: number): number {
  const value = Math.min(field.max, Math.max(field.min, raw));
  const steps = Math.round((value - field.min) / field.step);
  return Number(Math.min(field.max, field.min + steps * field.step).toFixed(8));
}

export function sensorFieldValue(id: string, opts: PartOptions, field: SensorField): number {
  const raw = field.key === 'stimulus' ? sensorStimulus(id, opts) : opts[field.key];
  return typeof raw === 'number' && Number.isFinite(raw)
    ? boundSensorValue(field, raw)
    : field.defaultValue;
}

export function binarySensorOn(opts: PartOptions): boolean {
  return Array.isArray(opts.on) && opts.on[0] === true;
}
