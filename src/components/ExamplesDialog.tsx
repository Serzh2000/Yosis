import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, Search, X } from 'lucide-react';
import { examples as allExamples, isSvExample, svExampleId } from '../lib/examples';
import { useHdl } from '../hooks/useHdl';
import { filterExampleCatalog } from '../lib/example-catalog';
import {
  curriculumLevels,
  curriculumTopics,
  getExampleLesson,
  type CurriculumLevel,
  type CurriculumTopic,
} from '../lib/example-curriculum';
import { Dialog } from './Dialog';
import './examples-dialog.css';
import { language, t } from '../lib/i18n';

const fileLabels: Partial<Record<Intl.LDMLPluralRule, string>> = {
  one: '{count} файл',
  few: '{count} файла',
};

export function ExamplesDialog({
  onChoose,
  onClose,
  embedded = false,
  chooseLabel = t('Открыть проект'),
}: {
  onChoose: (id: string) => void;
  onClose: () => void;
  embedded?: boolean;
  chooseLabel?: string;
}) {
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState<CurriculumLevel | 'all'>(1);
  const [topic, setTopic] = useState<CurriculumTopic | 'all'>('all');
  const [hdl, setHdl] = useHdl();
  // The workshop shows one language at a time: the SystemVerilog twin of an example has the same
  // lesson, so the choice keeps its place when the language changes.
  const examples = useMemo(
    () => allExamples.filter((example) => isSvExample(example.id) === (hdl === 'systemverilog')),
    [hdl],
  );
  const idIn = (id: string) => {
    const base = isSvExample(id) ? id.slice(3) : id;
    return hdl === 'systemverilog' ? svExampleId(base) : base;
  };
  const [baseId, setBaseId] = useState('button');
  const selectedId = idIn(baseId);
  const setSelectedId = (id: string) => setBaseId(isSvExample(id) ? id.slice(3) : id);
  const filtered = useMemo(
    () => filterExampleCatalog(examples, { query, level, topic }),
    [examples, query, level, topic],
  );
  const selected = filtered.find((example) => example.id === selectedId) ?? filtered[0];
  // On a phone the cards run in one ribbon: the chosen card is brought into view.
  const grid = useRef<HTMLDivElement>(null);
  const shown = useRef(selected?.id);
  useEffect(() => {
    if (shown.current === selected?.id) return;
    shown.current = selected?.id;
    if (!window.matchMedia('(max-width: 760px)').matches) return;
    grid.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [selected?.id]);
  const locale = language();
  const filePlural = useMemo(() => new Intl.PluralRules(locale), [locale]);
  const fileCount = (count: number) =>
    t(fileLabels[filePlural.select(count)] ?? '{count} файлов', { count });
  const lesson = selected && getExampleLesson(selected.id);
  const activeLevel = curriculumLevels.find((item) => item.id === level);
  const levelCounts = useMemo(
    () =>
      curriculumLevels.map(
        (item) =>
          examples.filter((example) => getExampleLesson(example.id)?.level === item.id).length,
      ),
    [examples],
  );
  const topicCounts = useMemo(
    () =>
      curriculumTopics.map(
        (item) =>
          examples.filter((example) => {
            const metadata = getExampleLesson(example.id);
            return metadata?.topic === item.id && (level === 'all' || metadata.level === level);
          }).length,
      ),
    [examples, level],
  );

  const resetFilters = () => {
    setQuery('');
    setLevel('all');
    setTopic('all');
  };
  function showPrerequisite(id: string) {
    resetFilters();
    setSelectedId(id);
  }

  return (
    <Dialog
      embedded={embedded}
      className={embedded ? 'examples-dialog examples-dialog--embedded' : 'examples-dialog'}
      backdropClassName="examples-backdrop"
      labelledBy="examples-heading"
      onClose={onClose}
      initialFocus="input"
    >
      <header className="examples-heading">
        {!embedded && <BookOpen size={23} aria-hidden="true" />}
        <div>
          <h2 id="examples-heading">
            {t(embedded ? 'Готовые примеры' : 'Мастерская примеров')}
            {!embedded && <span>{examples.length}</span>}
          </h2>
          <p>{t('От первого вентиля до обработки сигналов и своего процессора')}</p>
        </div>
        <button
          type="button"
          className={embedded ? 'button subtle' : 'icon-button'}
          aria-label={embedded ? t('К выбору начала') : t('Закрыть примеры')}
          onClick={onClose}
        >
          {embedded ? (
            <>
              <ArrowLeft size={14} />
              {t('К выбору начала')}
            </>
          ) : (
            <X size={19} />
          )}
        </button>
      </header>
      <nav className="example-levels" aria-label={t('Уровни сложности')}>
        <button
          type="button"
          aria-pressed={level === 'all'}
          onClick={() => {
            setLevel('all');
            setTopic('all');
          }}
        >
          <span>{t('Все уровни')}</span>
          <small>{examples.length}</small>
        </button>
        {curriculumLevels.map((item, index) => (
          <button
            type="button"
            key={item.id}
            aria-pressed={level === item.id}
            onClick={() => {
              setLevel(item.id);
              setTopic('all');
            }}
          >
            <b>{item.id}</b>
            <span>{item.title}</span>
            <small>{levelCounts[index]}</small>
          </button>
        ))}
      </nav>
      <div className="examples-filters">
        <label className="examples-search">
          <Search size={15} />
          <input
            aria-label={t('Найти пример')}
            placeholder={t('Название, тема или чему хотите научиться…')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <label className="examples-topic">
          <span>{t('Тема')}</span>
          <select
            aria-label={t('Тема примеров')}
            value={topic}
            onChange={(event) => setTopic(event.target.value as CurriculumTopic | 'all')}
          >
            <option value="all">{t('Все темы')}</option>
            {curriculumTopics.map((item, index) => (
              <option key={item.id} value={item.id} disabled={!topicCounts[index]}>
                {item.title} · {topicCounts[index]}
              </option>
            ))}
          </select>
        </label>
        <div className="examples-lang" role="group" aria-label={t('Язык описания схем')}>
          <button type="button" aria-pressed={hdl === 'verilog'} onClick={() => setHdl('verilog')}>
            Verilog
          </button>
          <button
            type="button"
            aria-pressed={hdl === 'systemverilog'}
            onClick={() => setHdl('systemverilog')}
          >
            SystemVerilog
          </button>
        </div>
      </div>
      <div className="examples-results">
        <span>
          {activeLevel
            ? activeLevel.description
            : t('Выберите тему или изучайте примеры по учебному порядку.')}
        </span>
        <strong aria-live="polite">{t('Найдено: {count}', { count: filtered.length })}</strong>
      </div>
      <div className="examples-content">
        <div className="examples-grid" aria-label={t('Примеры в учебном порядке')} ref={grid}>
          {filtered.map((example) => {
            const metadata = getExampleLesson(example.id)!;
            return (
              <button
                type="button"
                className="example-card"
                key={example.id}
                aria-pressed={selected?.id === example.id}
                onClick={() => setSelectedId(example.id)}
              >
                <div className="example-card-heading">
                  <span className="example-level-badge">
                    {t('Уровень {level}', { level: metadata.level })}
                  </span>
                  <span>{curriculumTopics.find((item) => item.id === metadata.topic)?.title}</span>
                  {selected?.id === example.id && <Check size={13} />}
                </div>
                <h3>{example.title}</h3>
                <p>{example.description}</p>
                <footer>
                  <code>{hdl === 'systemverilog' ? 'SystemVerilog' : 'Verilog'} + CST</code>
                  <span>{fileCount(example.project.files.length)}</span>
                </footer>
              </button>
            );
          })}
          {!filtered.length && (
            <div className="examples-no-results">
              <strong>{t('В этом сочетании примеров нет')}</strong>
              <p>{t('Измените тему, уровень или поисковый запрос.')}</p>
              <button className="button subtle" onClick={resetFilters}>
                {t('Показать все примеры')}
              </button>
            </div>
          )}
        </div>
        {selected && lesson && (
          <aside className="example-lesson" aria-label={t('О выбранном примере')}>
            <div className="example-lesson-title">
              <span>
                {t('Уровень {level}', { level: lesson.level })} ·{' '}
                {curriculumTopics.find((item) => item.id === lesson.topic)?.title}
              </span>
              <h3>{selected.title}</h3>
              <button
                type="button"
                className="button primary example-open"
                onClick={() => onChoose(selected.id)}
              >
                {chooseLabel} <ArrowRight size={14} />
              </button>
              <small>
                {hdl === 'systemverilog'
                  ? t('Своя копия · SystemVerilog и .cst')
                  : t('Своя копия · Verilog и .cst')}
              </small>
            </div>
            <div>
              <h4>{t('Чему научитесь')}</h4>
              <p>{lesson.objective}</p>
            </div>
            <div>
              <h4>{t('Посмотрите на диаграммах')}</h4>
              <p>{lesson.observe}</p>
            </div>
            <div>
              <h4>{t('Попробуйте изменить')}</h4>
              <p>{lesson.experiment}</p>
            </div>
            <div className="example-prerequisites">
              <h4>{t('До этого полезно пройти')}</h4>
              {lesson.prerequisites.length ? (
                lesson.prerequisites.map((id) => (
                  <button type="button" key={id} onClick={() => showPrerequisite(id)}>
                    {examples.find((example) => example.id === idIn(id))?.title}
                    <ArrowRight size={12} />
                  </button>
                ))
              ) : (
                <p>{t('Можно начинать с этого примера.')}</p>
              )}
            </div>
          </aside>
        )}
      </div>
      <footer className="examples-footer">
        {t(
          t(
            'Уровень определяется нужными знаниями. Переходы к предыдущим примерам помогут заполнить пробелы.',
          ),
        )}
      </footer>
    </Dialog>
  );
}
