import React from 'react';
import ReactDOM from 'react-dom/client';
import { loadLanguage, t } from './lib/i18n';
import { isLearnPath } from './learn/routes';
import { canonicalLocalUrl } from './lib/canonical-origin';
import '@fontsource-variable/golos-text/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './styles.css';
import './design.css';
import './mobile.css';
import './learn/account/account.css';

const LearnApp = React.lazy(() => import('./learn/LearnApp'));

// Один локальный адрес: иначе у localhost и 127.0.0.1 будут разные библиотеки проектов.
const canonical = canonicalLocalUrl(window.location);
if (canonical) {
  window.location.replace(canonical);
} else {
  // Английские словари грузятся до приложения: тексты собираются при загрузке его модулей.
  void loadLanguage().then(async (loaded) => {
    const learn = isLearnPath(window.location.pathname);
    const App = learn ? null : (await import('./App')).default;
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        {!loaded && (
          <div className="acct-notice" role="status">
            <span>{t('Английский перевод не загрузился. Интерфейс открыт на русском.')}</span>
            <button type="button" onClick={() => window.location.reload()}>
              {t('Повторить загрузку перевода')}
            </button>
          </div>
        )}
        {App ? (
          <App />
        ) : (
          <React.Suspense fallback={null}>
            <LearnApp />
          </React.Suspense>
        )}
      </React.StrictMode>,
    );
  });
}
