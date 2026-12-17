import { useTranslation } from 'react-i18next';
import type { StudentCredentials } from '../api/types';
import { Alert, Button } from './ui';

/**
 * Printable cards with the child's sign-in and the parent key. Passwords are
 * only known right after creation or a reset, so cards are printed then.
 */
export function WelcomeCards({
  cards,
  className,
  onClose,
}: {
  cards: StudentCredentials[];
  className?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const origin = window.location.origin;
  return (
    <section aria-labelledby="cards-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h2 id="cards-title" className="text-xl font-black">
          {t('cards.title', { count: cards.length })}
        </h2>
        <div className="flex gap-2">
          <Button variant="sun" onClick={() => window.print()}>
            🖨️ {t('cards.print')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>
      <div className="print:hidden">
        <Alert tone="info">{t('cards.once')}</Alert>
      </div>
      <ul className="print-area grid gap-4 sm:grid-cols-2 print:grid-cols-2 print:gap-3">
        {cards.map((c) => (
          <li
            key={c.username}
            className="break-inside-avoid rounded-3xl border-2 border-dashed border-brand-500 bg-white p-5 print:rounded-xl print:p-4"
          >
            <p className="text-sm font-bold text-brand-700">
              Kids Connect{className ? ` · ${className}` : ''}
            </p>
            <p className="mt-1 text-2xl font-black">
              {c.firstName} {c.lastName}
            </p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-slate-500">{t('cards.username')}</dt>
              <dd className="font-mono text-lg font-bold" dir="ltr">
                {c.username}
              </dd>
              <dt className="text-slate-500">{t('cards.password')}</dt>
              <dd className="font-mono text-lg font-bold" dir="ltr">
                {c.password}
              </dd>
            </dl>
            <div className="mt-3 rounded-2xl bg-sun-300/40 p-3">
              <p className="text-sm font-bold">{t('cards.parent_key')}</p>
              <p className="font-mono text-xl font-black tracking-wider" dir="ltr">
                {c.parentKey}
              </p>
              <p className="text-xs text-slate-600">{t('cards.parent_help')}</p>
            </div>
            <p className="mt-2 text-xs text-slate-500" dir="ltr">
              {origin}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
