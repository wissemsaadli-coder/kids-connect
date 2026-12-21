import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { z } from 'zod';
import { GRADES, createCourseSchema } from '@kc/shared';
import { api } from '../../api/client';
import type { ClassSummary, CourseDetail, Page } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Button, Field, Input, Select } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';

type FormValues = z.input<typeof createCourseSchema>;

function Toggle({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'min-h-11 rounded-2xl px-4 font-bold ring-2 transition',
        on
          ? 'bg-brand-700 text-white ring-brand-700'
          : 'bg-white text-slate-700 ring-slate-200 hover:ring-brand-500',
      )}
    >
      {children}
    </button>
  );
}

/** Create or edit a course's title, subject, grade, classes and description. */
export function CourseForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: CourseDetail;
  onSaved: (c: CourseDetail) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const classes = useQuery({
    queryKey: ['classes', 'list', false],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived: false, limit: 100 } }),
  });
  const { register, handleSubmit, control, watch, formState } = useForm<FormValues>({
    resolver: zodResolver(createCourseSchema),
    defaultValues: initial
      ? {
          title: initial.title,
          description: initial.description ?? '',
          subject: initial.subject,
          grade: initial.grade,
          classes: initial.classIds,
        }
      : { title: '', description: '', grade: 1, classes: [] },
  });
  const e = formState.errors;
  const grade = Number(watch('grade'));
  const subjects = (labels.reference?.subjects ?? []).filter(
    // Hidden subjects are only kept on work that already uses them.
    (s) => s.grades.includes(grade as never) && (s.active || watch('subject') === s.code),
  );
  const myClasses = (classes.data?.items ?? []).filter((c) => c.access === 'owner');

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const res = await api<{ course: CourseDetail }>(
        initial ? `/courses/${initial.id}` : '/courses',
        {
          method: initial ? 'PATCH' : 'POST',
          body: { ...values, description: values.description || undefined },
        },
      );
      void qc.invalidateQueries({ queryKey: ['courses'] });
      onSaved(res.course);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {error && <Alert>{error}</Alert>}
      <Field label={t('courses.title_label')} error={e.title && t('errors.invalid')}>
        {(p) => <Input {...p} {...register('title')} maxLength={120} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('classes.grade')}>
          {(p) => (
            <Select {...p} {...register('grade')}>
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {labels.grade(g)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('courses.subject')} error={e.subject && t('courses.pick_one_subject')}>
          {(p) => (
            <Select {...p} {...register('subject')}>
              <option value="">—</option>
              {subjects.map((s) => (
                <option key={s.code} value={s.code}>
                  {labels.subject(s.code)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-slate-700">{t('courses.for_classes')}</legend>
        {classes.isSuccess && !myClasses.length && (
          <Alert tone="info">{t('courses.no_classes_yet')}</Alert>
        )}
        <Controller
          control={control}
          name="classes"
          render={({ field }) => (
            <div className="flex flex-wrap gap-2">
              {myClasses.map((c) => {
                const on = field.value.includes(c.id);
                return (
                  <Toggle
                    key={c.id}
                    on={on}
                    onClick={() =>
                      field.onChange(
                        on ? field.value.filter((v) => v !== c.id) : [...field.value, c.id],
                      )
                    }
                  >
                    {c.name}
                  </Toggle>
                );
              })}
            </div>
          )}
        />
        {e.classes && (
          <p className="text-sm font-semibold text-rose-700">{t('courses.pick_class')}</p>
        )}
      </fieldset>
      <Field label={t('classes.description')}>
        {(p) => (
          <textarea
            {...p}
            {...register('description')}
            rows={3}
            maxLength={1000}
            className="w-full rounded-2xl border-2 border-slate-200 p-3 outline-none focus:border-brand-500"
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" loading={formState.isSubmitting}>
          {initial ? t('admin.save') : t('courses.create')}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
