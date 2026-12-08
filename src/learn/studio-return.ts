import { sessionStore } from '../lib/storage';

const studioReturnKey = 'yosis.learn.studio-return';

export function rememberStudioPlace(search: string) {
  sessionStore.setItem(studioReturnKey, search.startsWith('?') ? `/${search}` : '/');
}

export function studioReturnHref() {
  const path = sessionStore.getItem(studioReturnKey);
  const query = new URLSearchParams(path?.startsWith('/?') ? path.slice(2) : '');
  const lang = new URLSearchParams(location.search).get('lang');
  if (lang === 'en' || lang === 'ru') query.set('lang', lang);
  else query.delete('lang');
  return query.size ? `/?${query}` : '/';
}
