import {
  language as currentLanguage,
  languageFor,
  registerEnglish,
  setLanguage,
  type Language,
} from '../../shared/i18n';
import { localStore, STORAGE_KEYS } from './storage';

export { t, tx, language } from '../../shared/i18n';

/** Выбранный язык: из ссылки, хранилища или настроек браузера. */
export function readLanguage(): Language {
  const fromUrl =
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('lang');
  if (fromUrl === 'en' || fromUrl === 'ru') return fromUrl;
  const saved = localStore.getItem(STORAGE_KEYS.language);
  return saved === 'en' || saved === 'ru'
    ? saved
    : languageFor(typeof window === 'undefined' ? undefined : navigator.languages);
}

/** Carries an explicitly selected URL language across navigation. */
export function withUrlLanguage(path: string, search = globalThis.location?.search ?? ''): string {
  const lang = new URLSearchParams(search).get('lang');
  return lang === 'en' || lang === 'ru' ? path + '?lang=' + lang : path;
}

/** Запоминает язык и перезагружает страницу: тексты собираются при загрузке. */
export function switchLanguage(next: Language): void {
  const url = new URL(window.location.href);
  if (localStore.setItem(STORAGE_KEYS.language, next)) {
    if (!url.searchParams.has('lang')) {
      window.location.reload();
      return;
    }
    url.searchParams.delete('lang');
  } else url.searchParams.set('lang', next);
  window.location.replace(url.href);
}

/**
 * Английские словари тяжёлые (около 1,4 МБ), поэтому грузятся отдельным куском и только для
 * английского языка. Страница стартует после `loadLanguage()`: модули, собирающие тексты при
 * загрузке, к этому моменту уже видят словарь.
 */
let serverDictionary: Record<string, string> = {};
let serverPatterns: (typeof import('../i18n/server-patterns'))['serverPatterns'] = [];
let serverTexts: Map<string, string> | undefined;

/** Загружает и регистрирует английские словари (вызывается и тестами). */
export async function loadEnglish(): Promise<void> {
  const [{ english }, { server }, { serverPatterns: patterns }] = await Promise.all([
    import('../i18n/en'),
    import('../i18n/en-server'),
    import('../i18n/server-patterns'),
  ]);
  registerEnglish(english);
  serverDictionary = server;
  serverPatterns = patterns;
  serverTexts = undefined;
}

/** Готовит выбранный язык: для английского подгружает словари. */
export async function loadLanguage(load = loadEnglish): Promise<boolean> {
  const selected = readLanguage();
  let active = selected;
  if (selected === 'en') {
    try {
      await load();
    } catch {
      active = 'ru';
    }
  }
  setLanguage(active);
  if (typeof document !== 'undefined') document.documentElement.lang = active;
  return active === selected;
}

/** Перевод одной строки серверного сообщения; пробелы по краям сохраняются. */
function translateServerLine(line: string): string {
  if (!/[А-Яа-яЁё]/.test(line)) return line;
  const body = line.trim();
  if (!body) return line;
  serverTexts ??= new Map(
    Object.entries(serverDictionary).map(([ru, en]) => [ru.trim(), en.trim()] as const),
  );
  const exact = serverTexts.get(body);
  if (exact !== undefined) return line.replace(body, () => exact);
  for (const { pattern, en } of serverPatterns) {
    const match = pattern.exec(body);
    if (match) return line.replace(body, () => en(match));
  }
  return line;
}

/**
 * Серверное сообщение (ошибка, этап, журнал) на выбранном языке. Для русского текст не меняется;
 * для английского переводятся известные строки и шаблоны, остальное остаётся как есть.
 */
export function translateServerMessage(text: string): string {
  if (currentLanguage() !== 'en' || !text) return text;
  return text
    .split(/(\r?\n)/)
    .map((part, index) => (index % 2 ? part : translateServerLine(part)))
    .join('');
}

setLanguage(readLanguage());
if (typeof document !== 'undefined') document.documentElement.lang = readLanguage();
