import { t } from '../../../shared/i18n';
import type { PartOptions } from './catalog';

export interface AnalogSensor {
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  defaultValue: number;
  /** AO as a share of VCC in the educational model. */
  fraction(value: number): number;
}

function sensor(
  label: string,
  min: number,
  max: number,
  unit: string,
  defaultValue: number,
  fraction: AnalogSensor['fraction'],
): AnalogSensor {
  return { label, min, max, step: 1, unit, defaultValue, fraction };
}

/** Transfer functions and physical controls from the CircuitLab sensor models. */
export const analogSensors: Readonly<Partial<Record<string, AnalogSensor>>> = {
  'sensor-light': sensor(t('Освещённость'), 0, 100, '%', 50, (value) => value / 100),
  'sensor-soil': sensor(t('Влажность'), 0, 100, '%', 40, (value) => 0.9 - (0.6 * value) / 100),
  'sensor-water': sensor(t('Уровень'), 0, 100, '%', 0, (value) => (0.7 * value) / 100),
  'sensor-sound': sensor(t('Громкость'), 0, 100, '%', 10, (value) => 0.1 + (0.8 * value) / 100),
  'sensor-rain': sensor(t('Намокание'), 0, 100, '%', 0, (value) => 1 - value / 100),
  'sensor-mq2': sensor(
    t('Дым / LPG'),
    200,
    10000,
    'ppm',
    300,
    (value) => Math.log(value / 200) / Math.log(50),
  ),
  'sensor-mq3': sensor(t('Алкоголь'), 0, 10, t('мг/л'), 0, (value) => value / 10),
  'sensor-mq7': sensor('CO', 20, 2000, 'ppm', 20, (value) => Math.log(value / 20) / Math.log(100)),
  'sensor-mq135': sensor(t('CO₂-экв.'), 10, 1000, 'ppm', 400, (value) => value / 1000),
  'sensor-hall49': sensor(
    t('Магнитное поле'),
    -100,
    100,
    t('мТл'),
    0,
    (value) => 0.5 + value / 250,
  ),
  'sensor-heat': sensor(t('Температура'), -20, 100, '°C', 25, (value) => (value + 20) / 120),
  'sensor-uv': sensor(t('УФ-индекс'), 0, 11, '', 3, (value) => value / 50),
};

export function sensorStimulus(id: string, opts: PartOptions): number | undefined {
  const model = Object.hasOwn(analogSensors, id) ? analogSensors[id] : undefined;
  if (!model) return undefined;
  const value = opts.stimulus;
  if (typeof value === 'number' && Number.isFinite(value))
    return Math.max(model.min, Math.min(model.max, value));
  const on: unknown = Array.isArray(opts.on) ? opts.on[0] : undefined;
  if (typeof on === 'boolean') return on ? model.max : model.min;
  return model.defaultValue;
}
