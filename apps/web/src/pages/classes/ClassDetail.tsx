import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MAX_STUDENTS_PER_CLASS, studentInputSchema } from '@kc/shared';
import { api, mediaSrc } from '../../api/client';
import { PictureUpload } from '../../components/PictureUpload';
import type {
  ClassSummary,
  JoinRequestRow,
  Page,
  StudentCredentials,
  StudentRow,
} from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Badge, Button, Card, Field, Input, PageLoader, Select } from '../../components/ui';
import { WelcomeCards } from '../../components/WelcomeCards';
import { HandoverPicker, type Colleague } from '../../components/HandoverPicker';
import { cn } from '../../lib/cn';
import { parseStudentsCsv, type ParsedStudent } from '../../lib/csv';
import { errorMessage } from '../../lib/errors';
import { ClassForm } from './ClassForm';
import { isolate } from '../../lib/bidi';
import { useAuth } from '../../auth/AuthContext';

type Tab = 'students' | 'requests' | 'attendance' | 'settings';

export default function ClassDetail() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const labels = useLabels();
  const [tab, setTab] = useState<Tab>('students');
  const [cards, setCards] = useState<StudentCredentials[] | null>(null);

  const query = useQuery({
    queryKey: ['classes', 'detail', id],
    queryFn: () => api<{ class: ClassSummary }>(`/classes/${id}`),
  });
  if (query.isLoading) return <PageLoader />;
  if (query.error || !query.data) return <Alert>{errorMessage(t, query.error)}</Alert>;
  const c = query.data.class;
  const isOwner = c.access === 'owner';

  const tabs: Tab[] = isOwner
    ? [
        'students',
        ...(c.visibility === 'public' && c.joinMode === 'request' ? (['requests'] as Tab[]) : []),
        'attendance',
        'settings',
      ]
    : ['students', 'attendance'];

  if (cards) {
    return <WelcomeCards cards={cards} className={c.name} onClose={() => setCards(null)} />;
  }

  return (
    <div className="flex flex-col gap-6">
      {c.coverUrl && (
        <img
          src={mediaSrc(c.coverUrl)}
          alt=""
          className="aspect-[3/1] max-h-56 w-full rounded-3xl object-cover"
        />
      )}
      <div>
        <Link to="/app/classes" className="font-bold text-brand-700 hover:underline">
          ← {t('classes.title')}
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-black">{c.name}</h1>
          <Badge tone={c.visibility === 'public' ? 'green' : 'slate'}>
            {t(`classes.${c.visibility}`)}
          </Badge>
          {c.archived && <Badge tone="amber">{t('classes.archived_badge')}</Badge>}
        </div>
        <p className="mt-1 text-slate-600">
          {labels.grade(c.grade)} · {c.subjects.map(labels.subject).join(', ')} ·{' '}
          <bdi dir="ltr">{c.schoolYear}</bdi>
        </p>
        {!isOwner && c.teacher && (
          <p className="text-slate-600">
            <Link to={`/app/teacher/${c.teacher.id}`} className="hover:underline">
              {t('classes.teacher_name', {
                name: isolate(`${c.teacher.firstName} ${c.teacher.lastName}`),
              })}
            </Link>
          </p>
        )}
      </div>

      {isOwner && c.joinCode && <JoinCodeCard c={c} />}

      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map((tb) => (
          <button
            key={tb}
            role="tab"
            aria-selected={tab === tb}
            onClick={() => setTab(tb)}
            className={cn(
              'min-h-11 rounded-2xl px-4 font-bold',
              tab === tb ? 'bg-brand-700 text-white' : 'bg-white ring-1 ring-slate-200',
            )}
          >
            {t(`classes.tab_${tb}`)}
          </button>
        ))}
      </div>

      {tab === 'students' && <StudentsTab c={c} onCards={setCards} />}
      {tab === 'requests' && <RequestsTab c={c} />}
      {tab === 'attendance' && <AttendanceTab c={c} />}
      {tab === 'settings' && <SettingsTab c={c} />}
      {c.access === 'school' && <TransferCard c={c} />}
    </div>
  );
}

/** Gives the class to a colleague of the same school (teacher, director or admin). */
function TransferCard({ c }: { c: ClassSummary }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const colleagues = useQuery({
    queryKey: ['classes', 'colleagues', c.id],
    queryFn: () => api<{ teachers: Colleague[] }>(`/classes/${c.id}/colleagues`),
  });
  const transfer = useMutation({
    mutationFn: (teacherId: string) =>
      api(`/classes/${c.id}/transfer`, { method: 'POST', body: { teacherId } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['classes'] });
      // The teacher no longer has this class; directors and admins stay on its page.
      if (user?.role === 'teacher') navigate('/app/classes');
      else await qc.invalidateQueries({ queryKey: ['classes', 'detail', c.id] });
    },
  });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-black">{t('handover.class_title')}</h2>
      <p className="text-slate-600">{t('handover.class_hint')}</p>
      {transfer.isSuccess ? (
        <Alert tone="success">{t('handover.done')}</Alert>
      ) : colleagues.data ? (
        <HandoverPicker
          teachers={colleagues.data.teachers}
          question={(name) => t('handover.class_confirm', { name: isolate(name), cls: c.name })}
          loading={transfer.isPending}
          onConfirm={(id) => transfer.mutate(id)}
        />
      ) : null}
      {(transfer.error || colleagues.error) && (
        <Alert>{errorMessage(t, transfer.error ?? colleagues.error)}</Alert>
      )}
    </Card>
  );
}

function JoinCodeCard({ c }: { c: ClassSummary }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const regen = useMutation({
    mutationFn: () => api<{ joinCode: string }>(`/classes/${c.id}/join-code`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['classes', 'detail', c.id] }),
  });
  return (
    <Card className="flex flex-col gap-2 bg-sun-300/30 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-bold">{t('classes.code_for_students')}</p>
        <p className="font-mono text-3xl font-black tracking-[0.3em]" dir="ltr">
          {c.joinCode}
        </p>
      </div>
      <Button variant="secondary" loading={regen.isPending} onClick={() => regen.mutate()}>
        {t('classes.new_code')}
      </Button>
    </Card>
  );
}

// ---- Students ------------------------------------------------------------------

function StudentsTab({
  c,
  onCards,
}: {
  c: ClassSummary;
  onCards: (cards: StudentCredentials[]) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isOwner = c.access === 'owner';
  const [adding, setAdding] = useState<'one' | 'import' | 'existing' | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const students = useQuery({
    queryKey: ['classes', 'students', c.id],
    queryFn: () => api<{ items: StudentRow[] }>(`/classes/${c.id}/students`),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['classes', 'students', c.id] });
    void qc.invalidateQueries({ queryKey: ['classes', 'detail', c.id] });
  };
  const count = students.data?.items.length ?? 0;

  return (
    <section className="flex flex-col gap-4">
      {isOwner && !c.archived && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={adding === 'one' ? 'primary' : 'secondary'}
            onClick={() => setAdding(adding === 'one' ? null : 'one')}
          >
            ➕ {t('classes.add_student')}
          </Button>
          <Button
            variant={adding === 'import' ? 'primary' : 'secondary'}
            onClick={() => setAdding(adding === 'import' ? null : 'import')}
          >
            📋 {t('classes.import')}
          </Button>
          <Button
            variant={adding === 'existing' ? 'primary' : 'secondary'}
            onClick={() => setAdding(adding === 'existing' ? null : 'existing')}
          >
            🔗 {t('classes.add_existing')}
          </Button>
        </div>
      )}
      {adding === 'one' && (
        <AddOne
          classId={c.id}
          onDone={(cards) => {
            refresh();
            setAdding(null);
            onCards(cards);
          }}
        />
      )}
      {adding === 'import' && (
        <ImportList
          classId={c.id}
          room={MAX_STUDENTS_PER_CLASS - count}
          onDone={(cards) => {
            refresh();
            setAdding(null);
            onCards(cards);
          }}
        />
      )}
      {adding === 'existing' && (
        <AddExisting
          classId={c.id}
          onDone={() => {
            refresh();
            setAdding(null);
          }}
        />
      )}

      {students.isLoading && <PageLoader />}
      {students.error && <Alert>{errorMessage(t, students.error)}</Alert>}
      {students.data && (
        <p className="text-slate-600">
          {t('classes.student_count', { count })} / {MAX_STUDENTS_PER_CLASS}
        </p>
      )}
      {count === 0 && students.data && (
        <Card className="text-center text-slate-500">{t('classes.no_students')}</Card>
      )}
      <ul className="flex flex-col gap-2">
        {students.data?.items.map((s) => (
          <li key={s.id}>
            <Card className="flex flex-col gap-3 p-4 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-lg font-black">
                    <Link to={`/app/progress/${s.id}`} className="hover:underline">
                      {s.firstName} {s.lastName}
                    </Link>
                  </p>
                  <p className="text-sm text-slate-500">
                    <bdi dir="ltr">{s.username}</bdi> ·{' '}
                    {s.parentsLinked
                      ? t('classes.parents_linked', { count: s.parentsLinked })
                      : t('classes.no_parent')}
                  </p>
                </div>
                {isOwner && (
                  <Button
                    variant="ghost"
                    aria-expanded={openRow === s.id}
                    onClick={() => setOpenRow(openRow === s.id ? null : s.id)}
                  >
                    {openRow === s.id ? t('common.close') : t('classes.manage')}
                  </Button>
                )}
              </div>
              {openRow === s.id && (
                <StudentActions c={c} s={s} onCards={onCards} onChanged={refresh} />
              )}
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddOne({
  classId,
  onDone,
}: {
  classId: string;
  onDone: (cards: StudentCredentials[]) => void;
}) {
  const { t } = useTranslation();
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const valid = studentInputSchema.safeParse({ firstName: first, lastName: last }).success;
  const create = useMutation({
    mutationFn: () =>
      api<{ students: StudentCredentials[] }>(`/classes/${classId}/students`, {
        method: 'POST',
        body: { students: [{ firstName: first, lastName: last }] },
      }),
    onSuccess: (r) => onDone(r.students),
  });
  return (
    <Card>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        {create.error && <Alert>{errorMessage(t, create.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('auth.first_name')}>
            {(p) => (
              <Input
                {...p}
                value={first}
                onChange={(e) => setFirst(e.target.value)}
                autoComplete="off"
              />
            )}
          </Field>
          <Field label={t('auth.last_name')}>
            {(p) => (
              <Input
                {...p}
                value={last}
                onChange={(e) => setLast(e.target.value)}
                autoComplete="off"
              />
            )}
          </Field>
        </div>
        <p className="text-sm text-slate-500">{t('classes.add_student_hint')}</p>
        <Button type="submit" disabled={!valid} loading={create.isPending} className="self-start">
          {t('classes.create_account')}
        </Button>
      </form>
    </Card>
  );
}

function ImportList({
  classId,
  room,
  onDone,
}: {
  classId: string;
  room: number;
  onDone: (cards: StudentCredentials[]) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const rows: (ParsedStudent & { ok: boolean })[] = parseStudentsCsv(text).map((r) => ({
    ...r,
    ok: studentInputSchema.safeParse(r).success,
  }));
  const good = rows.filter((r) => r.ok);
  const tooMany = good.length > room;
  const create = useMutation({
    mutationFn: () =>
      api<{ students: StudentCredentials[] }>(`/classes/${classId}/students`, {
        method: 'POST',
        body: { students: good.map(({ firstName, lastName }) => ({ firstName, lastName })) },
      }),
    onSuccess: (r) => onDone(r.students),
  });
  return (
    <Card className="flex flex-col gap-4">
      <p className="text-slate-600">{t('classes.import_help')}</p>
      <label className="flex flex-col gap-2">
        <span className="font-semibold">{t('classes.import_file')}</span>
        <input
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f && f.size < 200_000) setText(await f.text());
          }}
          className="text-sm"
        />
      </label>
      <Field label={t('classes.import_paste')}>
        {(p) => (
          <textarea
            {...p}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder={'Ali;Ben Salah\nأميرة;الطرابلسي'}
            className="w-full rounded-2xl border-2 border-slate-200 p-3 font-mono text-sm outline-none focus:border-brand-500"
          />
        )}
      </Field>
      {rows.length > 0 && (
        <>
          <p className="font-bold">
            {t('classes.import_preview', { count: good.length })}
            {rows.length > good.length &&
              ` · ${t('classes.import_bad', { count: rows.length - good.length })}`}
          </p>
          <ul className="grid max-h-64 gap-1 overflow-auto rounded-2xl bg-slate-50 p-3 sm:grid-cols-2">
            {rows.map((r, i) => (
              <li key={i} className={cn('text-sm', r.ok ? '' : 'text-rose-700 line-through')}>
                {r.firstName} {r.lastName}
              </li>
            ))}
          </ul>
          {tooMany && <Alert>{t('errors.CLASS_FULL')}</Alert>}
        </>
      )}
      {create.error && <Alert>{errorMessage(t, create.error)}</Alert>}
      <Button
        className="self-start"
        disabled={!good.length || tooMany}
        loading={create.isPending}
        onClick={() => create.mutate()}
      >
        {t('classes.import_create', { count: good.length })}
      </Button>
    </Card>
  );
}

function AddExisting({ classId, onDone }: { classId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const add = useMutation({
    mutationFn: () => api(`/classes/${classId}/members`, { method: 'POST', body: { username } }),
    onSuccess: onDone,
  });
  return (
    <Card>
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <div className="flex-1">
          <Field label={t('cards.username')} hint={t('classes.add_existing_hint')}>
            {(p) => (
              <Input
                {...p}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                dir="ltr"
                autoCapitalize="none"
                autoComplete="off"
              />
            )}
          </Field>
        </div>
        <Button type="submit" disabled={username.trim().length < 3} loading={add.isPending}>
          {t('classes.add')}
        </Button>
      </form>
      {add.error && (
        <div className="mt-3">
          <Alert>{errorMessage(t, add.error)}</Alert>
        </div>
      )}
    </Card>
  );
}

function StudentActions({
  c,
  s,
  onCards,
  onChanged,
}: {
  c: ClassSummary;
  s: StudentRow;
  onCards: (cards: StudentCredentials[]) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const base = `/classes/${c.id}/students/${s.id}`;
  const [key, setKey] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const others = useQuery({
    queryKey: ['classes', 'list', false],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived: false, limit: 100 } }),
  });
  const reset = useMutation({
    mutationFn: () =>
      api<{ password: string; parentKey: string; student: StudentRow }>(`${base}/reset-password`, {
        method: 'POST',
      }),
    onSuccess: (r) =>
      onCards([
        {
          firstName: s.firstName,
          lastName: s.lastName,
          username: s.username ?? '',
          password: r.password,
          parentKey: r.parentKey,
        },
      ]),
  });
  const showKey = useMutation({
    mutationFn: () => api<{ parentKey: string }>(`${base}/parent-key`),
    onSuccess: (r) => setKey(r.parentKey),
  });
  const newKey = useMutation({
    mutationFn: () => api<{ parentKey: string }>(`${base}/parent-key`, { method: 'POST' }),
    onSuccess: (r) => setKey(r.parentKey),
  });
  const move = useMutation({
    mutationFn: () => api(`${base}/move`, { method: 'POST', body: { toClassId: moveTo } }),
    onSuccess: onChanged,
  });
  const remove = useMutation({
    mutationFn: () => api(base, { method: 'DELETE' }),
    onSuccess: onChanged,
  });
  const error = reset.error ?? showKey.error ?? newKey.error ?? move.error ?? remove.error;

  return (
    <div className="flex flex-col gap-3 border-t border-slate-100 pt-3">
      {error && <Alert>{errorMessage(t, error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" loading={reset.isPending} onClick={() => reset.mutate()}>
          🔄 {t('classes.reset_password')}
        </Button>
        <Button variant="secondary" loading={showKey.isPending} onClick={() => showKey.mutate()}>
          🔑 {t('classes.show_key')}
        </Button>
      </div>
      {key && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-sun-300/40 p-3">
          <span className="font-mono text-xl font-black tracking-wider" dir="ltr">
            {key}
          </span>
          <Button variant="ghost" loading={newKey.isPending} onClick={() => newKey.mutate()}>
            {t('classes.new_key')}
          </Button>
          <p className="w-full text-sm text-slate-600">{t('classes.new_key_hint')}</p>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Field label={t('classes.move_to')}>
            {(p) => (
              <Select {...p} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                <option value="">—</option>
                {others.data?.items
                  .filter((o) => o.id !== c.id)
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        </div>
        <Button
          variant="secondary"
          disabled={!moveTo}
          loading={move.isPending}
          onClick={() => move.mutate()}
        >
          {t('classes.move')}
        </Button>
      </div>
      {confirmRemove ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-rose-50 p-3">
          <p className="w-full text-rose-800">
            {t('classes.remove_confirm', { name: isolate(s.firstName) })}
          </p>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            {t('classes.remove')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirmRemove(false)}>
            {t('admin.cancel')}
          </Button>
        </div>
      ) : (
        <Button
          variant="ghost"
          className="self-start text-rose-700"
          onClick={() => setConfirmRemove(true)}
        >
          {t('classes.remove_from_class')}
        </Button>
      )}
    </div>
  );
}

// ---- Join requests --------------------------------------------------------------

function RequestsTab({ c }: { c: ClassSummary }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['classes', 'requests', c.id],
    queryFn: () => api<{ items: JoinRequestRow[] }>(`/classes/${c.id}/join-requests`),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: 'accept' | 'reject' }) =>
      api(`/classes/${c.id}/join-requests/${v.id}`, {
        method: 'POST',
        body: { decision: v.decision },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['classes', 'requests', c.id] });
      void qc.invalidateQueries({ queryKey: ['classes', 'students', c.id] });
    },
  });
  if (list.isLoading) return <PageLoader />;
  return (
    <section className="flex flex-col gap-3">
      {(list.error ?? decide.error) && <Alert>{errorMessage(t, list.error ?? decide.error)}</Alert>}
      {list.data?.items.length === 0 && (
        <Card className="text-center text-slate-500">{t('classes.no_requests')}</Card>
      )}
      {list.data?.items.map((r) => (
        <Card
          key={r.id}
          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="text-lg font-black">
              {r.student.firstName} {r.student.lastName}
            </p>
            <p className="text-sm text-slate-500">
              <bdi dir="ltr">{r.student.username}</bdi> ·{' '}
              {new Date(r.createdAt).toLocaleDateString(
                i18n.language === 'ar' ? 'ar-TN' : i18n.language,
              )}
            </p>
            {r.message && (
              <p className="mt-1 text-slate-700" dir="auto">
                “{r.message}”
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              loading={decide.isPending && decide.variables?.id === r.id}
              onClick={() => decide.mutate({ id: r.id, decision: 'accept' })}
            >
              {t('classes.accept')}
            </Button>
            <Button
              variant="ghost"
              className="text-rose-700"
              onClick={() => decide.mutate({ id: r.id, decision: 'reject' })}
            >
              {t('classes.decline')}
            </Button>
          </div>
        </Card>
      ))}
    </section>
  );
}

// ---- Attendance -------------------------------------------------------------------

type Status = 'present' | 'absent' | 'late';

function AttendanceTab({ c }: { c: ClassSummary }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [date, setDate] = useState(today);
  const [edits, setEdits] = useState<Record<string, Status>>({});
  const isOwner = c.access === 'owner' && !c.archived;
  const students = useQuery({
    queryKey: ['classes', 'students', c.id],
    queryFn: () => api<{ items: StudentRow[] }>(`/classes/${c.id}/students`),
  });
  const sheet = useQuery({
    queryKey: ['classes', 'attendance', c.id, date],
    queryFn: () =>
      api<{ saved: boolean; records: { student: string; status: Status }[] }>(
        `/classes/${c.id}/attendance`,
        {
          query: { date },
        },
      ),
  });
  const saved = new Map(sheet.data?.records.map((r) => [r.student, r.status]));
  const statusOf = (id: string): Status => edits[id] ?? saved.get(id) ?? 'present';
  const save = useMutation({
    mutationFn: () =>
      api(`/classes/${c.id}/attendance`, {
        method: 'PUT',
        body: {
          date,
          records: (students.data?.items ?? []).map((s) => ({
            student: s.id,
            status: statusOf(s.id),
          })),
        },
      }),
    onSuccess: () => {
      setEdits({});
      void qc.invalidateQueries({ queryKey: ['classes', 'attendance', c.id, date] });
    },
  });
  const tone: Record<Status, string> = {
    present: 'bg-emerald-600 text-white ring-emerald-600',
    absent: 'bg-rose-600 text-white ring-rose-600',
    late: 'bg-amber-500 text-white ring-amber-500',
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('classes.date')}>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={date}
              max={today}
              onChange={(e) => {
                setDate(e.target.value || today);
                setEdits({});
              }}
              className="w-auto"
            />
          )}
        </Field>
        {sheet.data && (
          <Badge tone={sheet.data.saved ? 'green' : 'amber'}>
            {sheet.data.saved ? t('classes.att_saved') : t('classes.att_not_saved')}
          </Badge>
        )}
      </div>
      {(students.error ?? sheet.error ?? save.error) && (
        <Alert>{errorMessage(t, students.error ?? sheet.error ?? save.error)}</Alert>
      )}
      <ul className="flex flex-col gap-2">
        {students.data?.items.map((s) => (
          <li
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white p-3 ring-1 ring-slate-100"
          >
            <span className="font-bold">
              {s.firstName} {s.lastName}
            </span>
            <div
              role="radiogroup"
              aria-label={`${s.firstName} ${s.lastName}`}
              className="flex gap-1.5"
            >
              {(['present', 'absent', 'late'] as Status[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  role="radio"
                  aria-checked={statusOf(s.id) === st}
                  disabled={!isOwner}
                  onClick={() => setEdits((e) => ({ ...e, [s.id]: st }))}
                  className={cn(
                    'min-h-10 rounded-xl px-3 text-sm font-bold ring-2 transition disabled:cursor-default',
                    statusOf(s.id) === st ? tone[st] : 'bg-white text-slate-600 ring-slate-200',
                  )}
                >
                  {t(`classes.att_${st}`)}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {isOwner && (students.data?.items.length ?? 0) > 0 && (
        <Button
          size="lg"
          className="self-start"
          loading={save.isPending}
          onClick={() => save.mutate()}
        >
          {t('classes.att_save')}
        </Button>
      )}
    </section>
  );
}

// ---- Settings ----------------------------------------------------------------------

function SettingsTab({ c }: { c: ClassSummary }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  const archive = useMutation({
    mutationFn: () =>
      api(`/classes/${c.id}/archive`, { method: 'POST', body: { archived: !c.archived } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['classes'] }),
  });
  return (
    <section className="flex flex-col gap-4">
      <Card>
        <h2 className="mb-3 text-lg font-black">{t('pictures.cover')}</h2>
        <PictureUpload<{ coverUrl: string }>
          kind="cover"
          url={c.coverUrl}
          endpoint={`/classes/${c.id}/cover`}
          label={t('pictures.cover_of', { name: c.name })}
          onChange={() => void qc.invalidateQueries({ queryKey: ['classes'] })}
        />
      </Card>
      <Card>
        {saved && (
          <div className="mb-4">
            <Alert tone="success">{t('admin.saved')}</Alert>
          </div>
        )}
        <ClassForm
          key={JSON.stringify(c)}
          initial={c}
          onCancel={() => setSaved(false)}
          onSaved={() => {
            setSaved(true);
            void qc.invalidateQueries({ queryKey: ['classes', 'detail', c.id] });
          }}
        />
      </Card>
      <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-slate-600">
          {c.archived ? t('classes.unarchive_hint') : t('classes.archive_hint')}
        </p>
        <Button
          variant={c.archived ? 'secondary' : 'danger'}
          loading={archive.isPending}
          onClick={() => archive.mutate()}
        >
          {c.archived ? t('classes.unarchive') : t('classes.archive')}
        </Button>
      </Card>
      {archive.error && <Alert>{errorMessage(t, archive.error)}</Alert>}
      <TransferCard c={c} />
    </section>
  );
}
