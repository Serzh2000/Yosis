import {
  Activity,
  ArrowRight,
  Braces,
  Code,
  Cpu,
  GraduationCap,
  Pin,
  Plug,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Dialog } from './Dialog';
import { t } from '../lib/i18n';
const steps: Array<[LucideIcon, string, string]> = [
  [Code, 'Код.', 'Создайте проект или откройте пример. Изменения сохраняются автоматически.'],
  [
    Braces,
    'Verilog и SystemVerilog.',
    'Два языка: Verilog в файле .v и SystemVerilog в файле .sv. Студия читает, моделирует и собирает оба; как включить SystemVerilog в Gowin EIDE — в справочнике учебника.',
  ],
  [
    Cpu,
    'RTL и Gowin.',
    'Синтез покажет схемные элементы и реальные примитивы FPGA. Щёлкните LUT для таблицы истинности.',
  ],
  [Pin, 'Выводы .cst.', 'Опишите физические выводы по схеме платы перед размещением.'],
  [
    Activity,
    'Диаграммы и виртуальная плата.',
    'Настройте такты и входные воздействия. Проверяйте поведение в настоящей функциональной симуляции Icarus.',
  ],
  [Plug, 'Кристалл и подключение.', 'Изучайте данные размещения и подключайте настоящую плату.'],
  [
    GraduationCap,
    'Обучение.',
    'Пройдите интерактивный маршрут: от первого бита до регистров, счётчика и автомата состояний.',
  ],
];
export function StudioGuide({ onClose }: { onClose: () => void }) {
  return (
    <Dialog className="dialog guide-dialog" onClose={onClose} labelledBy="guide-heading">
      <div className="dialog-heading">
        <Cpu size={21} />
        <h2 id="guide-heading">{t('От Verilog к FPGA')}</h2>
        <button className="icon-button" aria-label={t('Закрыть справку')} onClick={() => onClose()}>
          <X size={18} />
        </button>
      </div>
      <ol className="guide-steps">
        {steps.map(([Icon, title, text]) => (
          <li key={title}>
            <span className="guide-step-icon" aria-hidden="true">
              <Icon size={15} />
            </span>
            <span>
              <strong>{t(title)}</strong> {t(text)}
            </span>
          </li>
        ))}
      </ol>
      <div className="guide-footer">
        <div className="guide-shortcuts">
          <span>
            <kbd>Ctrl ↵</kbd> {t('Синтез')}
          </span>
          <span>
            <kbd>Ctrl S</kbd> {t('Сохранить')}
          </span>
        </div>
        <button className="button primary" onClick={() => onClose()}>
          {t('К экспериментам')}
          <ArrowRight size={14} />
        </button>
      </div>
    </Dialog>
  );
}
