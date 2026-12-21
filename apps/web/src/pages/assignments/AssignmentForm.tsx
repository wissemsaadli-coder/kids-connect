import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { z } from 'zod';
import { ASSIGNMENT_KINDS, GRADES, createAssignmentSchema } from '@kc/shared';
import { api } from '../../api/client';
import type {
  AssignmentTeacherDetail,
  ClassSummary,
  CourseSummary,
  Page,
  StudentRow,
} from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Button, Field, Input, Select } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';

type FormValues = z.input<typeof createAssignmentSchema>;

export const KIND_ICONS = { exercise: '✏️', homework: '🏠', quiz: '⏱️', exam: '📝' } as const;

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

/** Students of one class, to pick some of them by name. */
function StudentPicker({
  classId,
  value,
  onChange,
}: {
  classId: string;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const students = useQuery({
    queryKey: ['classes', classId, 'students'],
    queryFn: () => api<{ items: StudentRow[] }>(`/classes/${classId}/students`),
  });
  return (
    <div className="flex flex-wrap gap-2">
      {(students.data?.items ?? []).map((s) => {
        const on = value.includes(s.id);
        return (
          <Toggle
            key={s.id}
            on={on}
            onClick={() => onChange(on ? value.filter((v) => v !== s.id) : [...value, s.id])}
          >
            <bdi>
              {s.firstName} {s.lastName}
            </bdi>
          </Toggle>
        );
      })}
    </div>
  );
}

/** Create an assignment, or edit its title, kind, subject and who it is for. */
export function AssignmentForm({
  initial,
  courseId,
  onSaved,
  onCancel,
}: {
  initial?: AssignmentTeacherDetail;
  courseId?: string;
  onSaved: (a: AssignmentTeacherDetail) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [pickFrom, setPickFrom] = useState('');
  const classes = useQuery({
    queryKey: ['classes', 'list', false],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived: false, limit: 100 } }),
  });
  const courses = useQuery({
    queryKey: ['courses', 'list'],
    queryFn: () => api<{ items: CourseSummary[] }>('/courses'),
  });
  const { register, handleSubmit, control, watch, formState } = useForm<FormValues>({
    resolver: zodResolver(createAssignmentSchema),
    defaultValues: initial
      ? {
          title: initial.title,
          kind: initial.kind,
          instructions: initial.instructions ?? '',
          subject: initial.subject,
          grade: initial.grade,
          classes: initial.classIds,
          students: initial.studentIds,
          course: initial.courseId ?? null,
        }
      : {
          title: '',
          kind: 'exercise',
          instructions: '',
          grade: 1,
          classes: [],
          students: [],
          course: courseId ?? null,
        },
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
      const body = {
        ...values,
        instructions: values.instructions || undefined,
        course: values.course || (initial ? null : undefined),
      };
      const res = await api<{ assignment: AssignmentTeacherDetail }>(
        initial ? `/assignments/${initial.id}` : '/assignments',
        { method: initial ? 'PATCH' : 'POST', body },
      );
      void qc.invalidateQueries({ queryKey: ['assignments'] });
      onSaved(res.assignment);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {error && <Alert>{error}</Alert>}
      <Field label={t('asg.title_label')} error={e.title && t('errors.invalid')}>
        {(p) => <Input {...p} dir="auto" {...register('title')} maxLength={120} />}
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-slate-700">{t('asg.kind')}</legend>
        <Controller
          control={control}
          name="kind"
          render={({ field }) => (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {ASSIGNMENT_KINDS.map((k) => (
                <Toggle key={k} on={field.value === k} onClick={() => field.onChange(k)}>
                  {KIND_ICONS[k]} {t('asg.kinds.' + k)}
                </Toggle>
              ))}
            </div>
          )}
        />
        {!initial && <p className="text-sm text-slate-500">{t('asg.kind_hint')}</p>}
      </fieldset>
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
        <legend className="mb-1.5 font-semibold text-slate-700">{t('asg.for_classes')}</legend>
        {classes.isSuccess && !myClasses.length && (
          <Alert tone="info">{t('courses.no_classes_yet')}</Alert>
        )}
        <Controller
          control={control}
          name="classes"
          render={({ field }) => (
            <div className="flex flex-wrap gap-2">
              {myClasses.map((c) => {
                const on = (field.value ?? []).includes(c.id);
                return (
                  <Toggle
                    key={c.id}
                    on={on}
                    onClick={() =>
                      field.onChange(
                        on
                          ? field.value!.filter((v) => v !== c.id)
                          : [...(field.value ?? []), c.id],
                      )
                    }
                  >
                    <bdi>{c.name}</bdi>
                  </Toggle>
                );
              })}
            </div>
          )}
        />
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-semibold text-slate-700">{t('asg.for_students')}</legend>
        <p className="text-sm text-slate-500">{t('asg.for_students_hint')}</p>
        <Select
          value={pickFrom}
          onChange={(ev) => setPickFrom(ev.target.value)}
          aria-label={t('asg.pick_from_class')}
          className="max-w-xs"
        >
          <option value="">{t('asg.pick_from_class')}</option>
          {myClasses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Controller
          control={control}
          name="students"
          render={({ field }) => (
            <>
              {pickFrom && (
                <StudentPicker
                  classId={pickFrom}
                  value={field.value ?? []}
                  onChange={field.onChange}
                />
              )}
              {(field.value?.length ?? 0) > 0 && (
                <p className="text-sm font-semibold text-brand-900">
                  {t('asg.students_picked', { count: field.value!.length })}{' '}
                  <button type="button" className="underline" onClick={() => field.onChange([])}>
                    {t('asg.clear')}
                  </button>
                </p>
              )}
            </>
          )}
        />
        {e.classes && <p className="text-sm font-semibold text-rose-700">{t('asg.pick_target')}</p>}
      </fieldset>
      {(courses.data?.items.length ?? 0) > 0 && (
        <Field label={t('asg.course')}>
          {(p) => (
            <Select {...p} {...register('course', { setValueAs: (v: string) => v || null })}>
              <option value="">{t('asg.no_course')}</option>
              {courses.data!.items.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      <Field label={t('asg.instructions')}>
        {(p) => (
          <textarea
            {...p}
            dir="auto"
            {...register('instructions')}
            rows={3}
            maxLength={2000}
            className="w-full rounded-2xl border-2 border-slate-200 p-3 outline-none focus:border-brand-500"
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" loading={formState.isSubmitting}>
          {initial ? t('common.save') : t('asg.create')}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
