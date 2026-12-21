import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { School } from '../../api/types';
import { PictureUpload } from '../../components/PictureUpload';
import { Alert, Button, Card, Field, Input } from '../../components/ui';
import { errorMessage } from '../../lib/errors';

interface Form {
  nameAr: string;
  delegation: string;
  regionalDirectorate: string;
  phone: string;
  address: string;
}

const formOf = (s: School): Form => ({
  nameAr: s.nameAr ?? '',
  delegation: s.delegation,
  regionalDirectorate: s.regionalDirectorate ?? '',
  phone: s.phone ?? '',
  address: s.address ?? '',
});

/**
 * The school's profile as its director keeps it: logo, Arabic name,
 * delegation, regional directorate and contact. The name, type, governorate
 * and ministry code identify the school and are changed by an admin.
 */
export function SchoolProfile({ schoolId }: { schoolId?: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ['school', 'profile', schoolId ?? 'own'];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<{ school: School }>('/school', { query: { schoolId } }),
  });
  const [form, setForm] = useState<Form | null>(null);
  useEffect(() => {
    if (q.data) setForm(formOf(q.data.school));
  }, [q.data]);
  const save = useMutation({
    mutationFn: (f: Form) => {
      const s = q.data!.school;
      const body: Record<string, string | null> = {};
      if (f.nameAr.trim() && f.nameAr.trim() !== (s.nameAr ?? '')) body.nameAr = f.nameAr.trim();
      if (f.delegation.trim() !== s.delegation) body.delegation = f.delegation.trim();
      if (
        f.regionalDirectorate.trim() &&
        f.regionalDirectorate.trim() !== (s.regionalDirectorate ?? '')
      )
        body.regionalDirectorate = f.regionalDirectorate.trim();
      if (f.phone.trim() !== (s.phone ?? '')) body.phone = f.phone.trim() || null;
      if (f.address.trim() !== (s.address ?? '')) body.address = f.address.trim() || null;
      if (!Object.keys(body).length) return Promise.resolve(q.data!);
      return api<{ school: School }>('/school', { method: 'PATCH', query: { schoolId }, body });
    },
    onSuccess: (r) => qc.setQueryData(key, r),
  });
  if (!q.data || !form) return q.error ? <Alert>{errorMessage(t, q.error)}</Alert> : null;
  const s = q.data.school;
  const logoEndpoint = schoolId
    ? `/school/logo?schoolId=${encodeURIComponent(schoolId)}`
    : '/school/logo';
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });
  return (
    <Card className="flex flex-col gap-5">
      <h2 className="text-xl font-black">{t('school.profile_title')}</h2>
      <PictureUpload<{ school: School }>
        kind="logo"
        url={s.logoUrl}
        endpoint={logoEndpoint}
        label={t('school.logo_of', { name: s.name })}
        onChange={(r) => r && qc.setQueryData(key, r)}
      />
      <p className="text-slate-600">
        <strong>{s.name}</strong> · {t(`school.type_${s.type}`)}
        {s.code && (
          <>
            {' · '}
            <bdi dir="ltr">{s.code}</bdi>
          </>
        )}
      </p>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(form);
        }}
      >
        {save.isSuccess && <Alert tone="success">{t('admin.saved')}</Alert>}
        {save.error && <Alert>{errorMessage(t, save.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('school.name_ar')}>
            {(p) => (
              <Input
                {...p}
                dir="rtl"
                maxLength={150}
                value={form.nameAr}
                onChange={set('nameAr')}
              />
            )}
          </Field>
          <Field label={t('school.delegation')}>
            {(p) => (
              <Input
                {...p}
                required
                minLength={2}
                maxLength={80}
                value={form.delegation}
                onChange={set('delegation')}
              />
            )}
          </Field>
          <Field label={t('school.regional_directorate')}>
            {(p) => (
              <Input
                {...p}
                maxLength={120}
                value={form.regionalDirectorate}
                onChange={set('regionalDirectorate')}
              />
            )}
          </Field>
          <Field label={t('school.phone')}>
            {(p) => (
              <Input
                {...p}
                type="tel"
                dir="ltr"
                maxLength={20}
                value={form.phone}
                onChange={set('phone')}
              />
            )}
          </Field>
          <Field label={t('school.address')}>
            {(p) => <Input {...p} maxLength={200} value={form.address} onChange={set('address')} />}
          </Field>
        </div>
        <Button type="submit" className="w-fit" loading={save.isPending}>
          {t('admin.save')}
        </Button>
      </form>
    </Card>
  );
}
