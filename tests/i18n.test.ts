import assert from 'node:assert/strict';
import test from 'node:test';
import { language, languageFor, registerEnglish, setLanguage, t, tx } from '../shared/i18n';
import { english } from '../src/i18n/en';
import { loadLanguage, readLanguage, switchLanguage } from '../src/lib/i18n';
import { localStore, STORAGE_KEYS } from '../src/lib/storage';

test('Russian is the source text; English is looked up and falls back to Russian', () => {
  registerEnglish({ 'Привет, {name}': 'Hello, {name}' });
  setLanguage('ru');
  assert.equal(t('Привет, {name}', { name: 'Аня' }), 'Привет, Аня');
  setLanguage('en');
  assert.equal(t('Привет, {name}', { name: 'Ann' }), 'Hello, Ann');
  assert.equal(t('Нет перевода'), 'Нет перевода');
  setLanguage('ru');
});

test('the browser language picks the interface language', () => {
  assert.equal(languageFor(['ru-RU', 'en']), 'ru');
  assert.equal(languageFor(['en-US']), 'en');
  assert.equal(languageFor(['de']), 'en');
  assert.equal(languageFor(undefined), 'ru');
});

test('the English dictionary is clean: translated, no Cyrillic left, placeholders kept', () => {
  for (const [ru, en] of Object.entries(english)) {
    assert.ok(en.trim(), ru);
    assert.doesNotMatch(en, /[А-Яа-яЁё]/, `${ru} → ${en}`);
    assert.deepEqual(
      [...en.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort(),
      [...ru.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort(),
      ru,
    );
  }
});

test('a context picks the meaning of an ambiguous word, Russian is unaffected', () => {
  registerEnglish({ Вход: 'Input', 'вход в аккаунт|Вход': 'Sign in' });
  setLanguage('en');
  assert.equal(t('Вход'), 'Input');
  assert.equal(tx('вход в аккаунт', 'Вход'), 'Sign in');
  assert.equal(tx('другой контекст', 'Вход'), 'Input');
  setLanguage('ru');
  assert.equal(tx('вход в аккаунт', 'Вход'), 'Вход');
});

test('a failed English import falls back to Russian and the saved choice can be retried', async (ctx) => {
  ctx.mock.method(localStore, 'getItem', (key: string) =>
    key === STORAGE_KEYS.language ? 'en' : null,
  );
  try {
    assert.equal(
      await loadLanguage(async () => {
        throw new Error('chunk unavailable');
      }),
      false,
    );
    assert.equal(language(), 'ru');
    assert.equal(await loadLanguage(async () => {}), true);
    assert.equal(language(), 'en');
  } finally {
    setLanguage('ru');
  }
});

test('switching languages with blocked storage reloads with the new choice in the URL', (ctx) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const location = {
    href: 'http://localhost/learn/verilog?keep=1#exercise',
    get search() {
      return new URL(this.href).search;
    },
    reload: ctx.mock.fn(),
    replace(url: string) {
      this.href = url;
    },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location } });
  ctx.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  ctx.mock.method(localStore, 'getItem', () => 'ru');
  ctx.mock.method(localStore, 'setItem', () => false);
  assert.equal(readLanguage(), 'ru');
  switchLanguage('en');
  assert.equal(location.href, 'http://localhost/learn/verilog?keep=1&lang=en#exercise');
  assert.equal(readLanguage(), 'en');
  assert.equal(location.reload.mock.callCount(), 0);
  ctx.mock.method(localStore, 'setItem', () => true);
  switchLanguage('ru');
  assert.equal(location.href, 'http://localhost/learn/verilog?keep=1#exercise');
  assert.equal(readLanguage(), 'ru');
});
