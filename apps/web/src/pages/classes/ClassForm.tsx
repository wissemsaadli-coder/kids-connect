import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { createClassSchema, currentSchoolYear, GRADES } from '@kc/shared';
import type { z } from 'zod';
import { api } from '../../api/client';
import type { ClassSummary } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Button, Field, Input, Select } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';

type FormValues = z.input<typeof createClassSchema>;

function Choice({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        'min-h-11 rounded-2xl px-4 text-start font-bold ring-2 transition',
        selected
          ? 'bg-brand-700 text-white ring-brand-700'
          : 'bg-white text-slate-700 ring-slate-200 hover:ring-brand-500',
      )}
    >
      {children}
    </button>
  );
}

/** Create or edit a class. */
export function ClassForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: ClassSummary;
  onSaved: (c: ClassSummary) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const year = currentSchoolYear();
  const nextYear = `${Number(year.slice(0, 4)) + 1}-${Number(year.slice(0, 4)) + 2}`;

  const { register, handleSubmit, control, watch, formState } = useForm<FormValues>({
    resolver: zodResolver(createClassSchema),
    defaultValues: initial
      ? {
          name: initial.name,
          grade: initial.grade,
          subjects: initial.subjects,
          schoolYear: initial.schoolYear,
          description: initial.description ?? '',
          visibility: initial.visibility,
          joinMode: initial.joinMode,
        }
      : { grade: 1, subjects: [], schoolYear: year, visibility: 'private', joinMode: 'request' },
  });
  const e = formState.errors;
  const grade = Number(watch('grade'));
  const visibility = watch('visibility');
  const subjects = (labels.reference?.subjects ?? []).filter(
    // Hidden subjects are only kept on work that already uses them.
    (s) =>
      s.grades.includes(grade as never) && (s.active || (watch('subjects') ?? []).includes(s.code)),
  );

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const res = await api<{ class: ClassSummary }>(
        initial ? `/classes/${initial.id}` : '/classes',
        {
          method: initial ? 'PATCH' : 'POST',
          body: { ...values, description: values.description || undefined },
        },
      );
      void qc.invalidateQueries({ queryKey: ['classes'] });
      onSaved(res.class);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-5 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Field
            label={t('classes.name')}
            hint={t('classes.name_hint')}
            error={e.name && t('errors.invalid')}
          >
            {(p) => <Input {...p} {...register('name')} maxLength={60} />}
          </Field>
        </div>
        <Field label={t('classes.school_year')}>
          {(p) => (
            <Select {...p} {...register('schoolYear')} dir="ltr">
              {[
                year,
                nextYear,
                ...(initial && ![year, nextYear].includes(initial.schoolYear)
                  ? [initial.schoolYear]
                  : []),
              ].map((y) => (
                <option key={y}>{y}</option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label={t('classes.grade')}>
        {(p) => (
          <Select {...p} {...register('grade', { valueAsNumber: true })}>
            {GRADES.map((g) => (
              <option key={g} value={g}>
                {labels.grade(g)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-slate-700">{t('classes.subjects')}</legend>
        <Controller
          control={control}
          name="subjects"
          render={({ field }) => (
            <div className="flex flex-wrap gap-2">
              {subjects.map((s) => {
                const on = field.value.includes(s.code);
                return (
                  <Choice
                    key={s.code}
                    selected={on}
                    onClick={() =>
                      field.onChange(
                        on ? field.value.filter((v) => v !== s.code) : [...field.value, s.code],
                      )
                    }
                  >
                    {labels.subject(s.code)}
                  </Choice>
                );
              })}
            </div>
          )}
        />
        {e.subjects && (
          <p className="text-sm font-semibold text-rose-700">{t('classes.pick_subject')}</p>
        )}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-slate-700">{t('classes.visibility')}</legend>
        <Controller
          control={control}
          name="visibility"
          render={({ field }) => (
            <div className="grid gap-2 sm:grid-cols-2">
              {(['private', 'public'] as const).map((v) => (
                <Choice key={v} selected={field.value === v} onClick={() => field.onChange(v)}>
                  <span className="block">{t(`classes.${v}`)}</span>
                  <span className="block text-sm font-normal opacity-80">
                    {t(`classes.${v}_hint`)}
                  </span>
                </Choice>
              ))}
            </div>
          )}
        />
      </fieldset>
      {visibility === 'public' && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 font-semibold text-slate-700">{t('classes.join_mode')}</legend>
          <Controller
            control={control}
            name="joinMode"
            render={({ field }) => (
              <div className="grid gap-2 sm:grid-cols-2">
                {(['request', 'code'] as const).map((m) => (
                  <Choice key={m} selected={field.value === m} onClick={() => field.onChange(m)}>
                    <span className="block">{t(`classes.mode_${m}`)}</span>
                    <span className="block text-sm font-normal opacity-80">
                      {t(`classes.mode_${m}_hint`)}
                    </span>
                  </Choice>
                ))}
              </div>
            )}
          />
        </fieldset>
      )}
      <Field label={t('classes.description')} error={e.description && t('errors.invalid')}>
        {(p) => <Input {...p} {...register('description')} maxLength={500} />}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" loading={formState.isSubmitting}>
          {initial ? t('admin.save') : t('classes.create')}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('admin.cancel')}
        </Button>
      </div>
    </form>
  );
}
