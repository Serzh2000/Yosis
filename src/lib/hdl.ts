import { localStore, STORAGE_KEYS } from './storage';

/**
 * Язык, на котором ученик описывает схемы. Настройка одна на студию: по ней учебник показывает
 * листинги и задания, а панель «Обучение» — шаги курса.
 */
export type Hdl = 'verilog' | 'systemverilog';

const listeners = new Set<() => void>();
let current: Hdl | null = null;

/** Выбранный язык; без сохранённого значения — Verilog. */
export function loadHdl(): Hdl {
  if (current) return current;
  current = localStore.getItem(STORAGE_KEYS.hdl) === 'systemverilog' ? 'systemverilog' : 'verilog';
  return current;
}

export function saveHdl(next: Hdl): void {
  if (current === next) return;
  current = next;
  // Без хранилища язык продолжает действовать в памяти.
  localStore.setItem(STORAGE_KEYS.hdl, next);
  listeners.forEach((notify) => notify());
}

/** Подписка на смену языка; отказ от неё возвращается. */
export function subscribeHdl(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Имя файла верхнего модуля в уроке: сервер читает `.sv` как SystemVerilog. */
export const topFile = (hdl: Hdl): 'top.v' | 'top.sv' =>
  hdl === 'systemverilog' ? 'top.sv' : 'top.v';
