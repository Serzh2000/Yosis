// The big topics of the course, for the topic medals of the cabinet. A topic gathers chapters of
// the books that teach the same thing; it is done when every task of those chapters is done.
import type { Glyph, Tier } from '../../../shared/activity';
import { t } from '../../lib/i18n';

export interface TopicDef {
  id: string;
  tier: Tier;
  glyph: Glyph;
  title: () => string;
  text: () => string;
  /** Chapters per book. */
  chapters: Record<string, string[]>;
}

export const topics: TopicDef[] = [
  {
    id: 'topic-comb',
    tier: 'silver',
    glyph: 'link',
    title: () => t('Комбинационная логика'),
    text: () => t('Выполни все задания о логических элементах, выборе и распределении.'),
    chapters: { verilog: ['comb'], schematic: ['gates', 'mux'] },
  },
  {
    id: 'topic-arith',
    tier: 'silver',
    glyph: 'bolt',
    title: () => t('Арифметика'),
    text: () => t('Выполни все задания о сложении, сравнении и кодах.'),
    chapters: { verilog: ['arith'], schematic: ['arith', 'compare'] },
  },
  {
    id: 'topic-seq',
    tier: 'silver',
    glyph: 'clock',
    title: () => t('Память и такт'),
    text: () => t('Выполни все задания о триггерах и регистрах.'),
    chapters: { verilog: ['seq', 'memory'], schematic: ['flops'] },
  },
  {
    id: 'topic-counters',
    tier: 'silver',
    glyph: 'wave',
    title: () => t('Счётчики и частоты'),
    text: () => t('Выполни все задания о счётчиках, делителях и сдвиговых регистрах.'),
    chapters: { verilog: ['counters'], schematic: ['counters', 'shift'] },
  },
  {
    id: 'topic-fsm',
    tier: 'silver',
    glyph: 'gear',
    title: () => t('Конечные автоматы'),
    text: () => t('Выполни все задания об автоматах.'),
    chapters: { verilog: ['fsm'], schematic: ['fsm'] },
  },
  {
    id: 'topic-board',
    tier: 'gold',
    glyph: 'button',
    title: () => t('Работа с платой'),
    text: () => t('Выполни все задания о кнопках, светодиодах и выводах платы.'),
    chapters: { verilog: ['board', 'to-board', 'real'], schematic: ['bench'] },
  },
  {
    id: 'topic-fpga',
    tier: 'silver',
    glyph: 'eye',
    title: () => t('Внутри ПЛИС'),
    text: () => t('Выполни все задания о том, что внутри микросхемы.'),
    chapters: { verilog: ['fpga'] },
  },
  {
    id: 'topic-sv',
    tier: 'gold',
    glyph: 'screen',
    title: () => t('SystemVerilog'),
    text: () => t('Выполни все задания о том, что добавил SystemVerilog.'),
    chapters: { verilog: ['sv'] },
  },
];
