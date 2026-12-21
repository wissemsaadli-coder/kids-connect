import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Select } from './ui';

export interface Colleague {
  id: string;
  name: string;
}

/**
 * Picks the teacher who takes over a class (or all of a teacher's classes),
 * then asks once more before doing it: the class leaves its teacher's list.
 */
export function HandoverPicker({
  teachers,
  question,
  onConfirm,
  loading,
}: {
  teachers: Colleague[];
  question: (name: string) => string;
  onConfirm: (teacherId: string) => void;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const [to, setTo] = useState('');
  const [asking, setAsking] = useState(false);
  if (!teachers.length) return <Alert tone="info">{t('handover.nobody')}</Alert>;
  const chosen = teachers.find((x) => x.id === to);
  return (
    <div className="flex flex-col gap-3">
      <Field label={t('handover.to')}>
        {(p) => (
          <Select
            {...p}
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setAsking(false);
            }}
          >
            <option value="">{t('handover.choose')}</option>
            {teachers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {chosen && !asking && (
        <Button className="w-fit" onClick={() => setAsking(true)}>
          {t('handover.go')}
        </Button>
      )}
      {chosen && asking && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 p-3">
          <span className="font-semibold text-amber-900">{question(chosen.name)}</span>
          <Button size="sm" loading={loading} onClick={() => onConfirm(chosen.id)}>
            {t('common.yes')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
            {t('common.no')}
          </Button>
        </div>
      )}
    </div>
  );
}
