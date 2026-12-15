import { useId } from 'react';
import {
  BookOpen,
  ChevronRight,
  CircuitBoard,
  FileCode2,
  FolderOpen,
  Upload,
  Workflow,
} from 'lucide-react';
import { boards } from '../../shared/boards';
import { t } from '../lib/i18n';
import './project-create-choices.css';

export interface ProjectCreateChoicesProps {
  onBlank: () => void;
  onSchematic: () => void;
  onExamples: () => void;
  onTang: () => void;
  onSaylinx: () => void;
  onImport: () => void;
  onImportFolder?: () => void;
}

export function ProjectCreateChoices({
  onBlank,
  onSchematic,
  onExamples,
  onTang,
  onSaylinx,
  onImport,
  onImportFolder,
}: ProjectCreateChoicesProps) {
  const id = useId();
  const sources = [
    {
      title: t('На основе примера'),
      description: t('Откройте рабочую схему с кодом и назначенными выводами.'),
      Icon: BookOpen,
      select: onExamples,
    },
    {
      title: t('Импорт проекта'),
      description: t('Продолжите работу из сохранённого файла JSON.'),
      Icon: Upload,
      select: onImport,
    },
    ...(onImportFolder
      ? [
          {
            title: t('Папка проекта Gowin'),
            description: t('Откройте папку с файлом .gprj или просто с файлами Verilog и .cst.'),
            Icon: FolderOpen,
            select: onImportFolder,
          },
        ]
      : []),
  ];

  return (
    <section className="project-create" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('С чего начнём?')}</h3>
      <div className="project-create-primary">
        <button type="button" data-create-choice onClick={onBlank}>
          <FileCode2 size={22} aria-hidden="true" />
          <ChevronRight className="project-create-arrow" size={17} aria-hidden="true" />
          <strong>{t('С нуля')}</strong>
          <span>{t('Выберите плату и напишите код на Verilog или SystemVerilog.')}</span>
        </button>
        <button type="button" onClick={onSchematic}>
          <Workflow size={22} aria-hidden="true" />
          <ChevronRight className="project-create-arrow" size={17} aria-hidden="true" />
          <strong>{t('Из логических элементов')}</strong>
          <span>{t('Соберите схему на холсте. Приложение создаст Verilog для сборки.')}</span>
        </button>
      </div>
      <section className="project-create-group" aria-labelledby={`${id}-sources`}>
        <h4 id={`${id}-sources`}>{t('Примеры и импорт')}</h4>
        <div className="project-create-rows">
          {sources.map(({ title, description, Icon, select }) => (
            <button key={title} type="button" className="project-create-row" onClick={select}>
              <Icon size={19} aria-hidden="true" />
              <span>
                <strong>{title}</strong>
                <small>{description}</small>
              </span>
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>
      <section className="project-create-group" aria-labelledby={`${id}-board`}>
        <h4 id={`${id}-board`}>{t('Быстрый старт с платой')}</h4>
        <div className="project-create-rows">
          <button type="button" className="project-create-row" onClick={onTang}>
            <CircuitBoard size={21} aria-hidden="true" />
            <span>
              <strong>Sipeed Tang Nano / Primer / Mega / Console</strong>
              <small>
                {t('Выберите модель для примера с миганием светодиодов и готовыми выводами.')}
              </small>
            </span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
          <button type="button" className="project-create-row" onClick={onSaylinx}>
            <CircuitBoard size={21} aria-hidden="true" />
            <span>
              <strong>{boards.saylinx.name}</strong>
              <small>{t('Проверка кнопок, светодиодов, зуммера и четырёх разрядов.')}</small>
            </span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </div>
      </section>
    </section>
  );
}
