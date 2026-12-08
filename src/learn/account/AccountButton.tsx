import { t, withUrlLanguage } from '../../lib/i18n';
import { UserRound } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from './AccountProvider';

/** In the book's navigation: «Войти» for a guest, the way to the cabinet for an account. Hidden when the server has no accounts. */
export function AccountButton() {
  const account = useAccount();
  const [opening, setOpening] = useState(false);
  if (account.status === 'off') return null;
  const label =
    account.status === 'user' && account.user
      ? t('Кабинет: {name}', { name: account.user.displayName })
      : t('Войти в аккаунт');
  return (
    <button
      type="button"
      className="acct-nav-dot"
      data-state={account.status}
      aria-label={label}
      title={label}
      disabled={account.status === 'loading' || opening}
      onClick={() => {
        if (!account.user) {
          account.openAuth();
          return;
        }
        const target = account.user.role === 'teacher' ? '/learn/teacher' : '/learn/cabinet';
        setOpening(true);
        void account.sync
          .flush()
          .catch(() => undefined)
          .finally(() => {
            location.assign(withUrlLanguage(target));
          });
      }}
    >
      <UserRound size={17} aria-hidden="true" />
      <span>
        {account.user?.role === 'teacher'
          ? t('Кабинет учителя')
          : account.user
            ? t('Мой кабинет')
            : t('Войти')}
      </span>
    </button>
  );
}
