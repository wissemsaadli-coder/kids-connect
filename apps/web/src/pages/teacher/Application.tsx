import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ALLOWED_DOCUMENT_MIME,
  DOCUMENT_MAX_BYTES,
  TEACHER_DOCUMENT_TYPES,
  requiredDocumentGroups,
  type Language,
  type TeacherDocumentType,
} from '@kc/shared';
import { api } from '../../api/client';
import type { ApplicationSummary, TeacherDocument } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { formatSize, useDocumentViewer } from '../../components/DocumentViewer';
import { Alert, Badge, Button, Card, PageLoader } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,' + ALLOWED_DOCUMENT_MIME.join(',');

/** A teacher's proof documents, uploaded and submitted for the director's review. */
export default function Application() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const qc = useQueryClient();
  const { setUser } = useAuth();
  const viewer = useDocumentViewer();
  const [error, setError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['application'],
    queryFn: () => api<ApplicationSummary>('/teacher-application'),
  });

  const refresh = (data?: ApplicationSummary) => {
    if (data) {
      qc.setQueryData(['application'], data);
      setUser(data.user);
    } else void qc.invalidateQueries({ queryKey: ['application'] });
  };

  const uploadDoc = useMutation({
    mutationFn: ({ type, file }: { type: TeacherDocumentType; file: File }) => {
      const form = new FormData();
      form.append('type', type);
      form.append('file', file);
      return api('/teacher-application/documents', { method: 'POST', body: form });
    },
    onMutate: () => setError(null),
    onSuccess: () => refresh(),
    onError: (err) => setError(errorMessage(t, err)),
  });

  const removeDoc = useMutation({
    mutationFn: (id: string) => api(`/teacher-application/documents/${id}`, { method: 'DELETE' }),
    onMutate: () => setError(null),
    onSuccess: () => refresh(),
    onError: (err) => setError(errorMessage(t, err)),
  });

  const submit = useMutation({
    mutationFn: () => api<ApplicationSummary>('/teacher-application/submit', { method: 'POST' }),
    onMutate: () => setError(null),
    onSuccess: (data) => refresh(data),
    onError: (err) => setError(errorMessage(t, err)),
  });

  if (query.isLoading) return <PageLoader />;
  if (query.error || !query.data) return <Alert>{errorMessage(t, query.error)}</Alert>;
  const { user, school, documents, missing, editable } = query.data;

  const groups = requiredDocumentGroups(school?.type ?? 'public');
  const requiredTypes = new Set(groups.flat());
  const optionalTypes = TEACHER_DOCUMENT_TYPES.filter(
    (d) => !requiredTypes.has(d) && d !== 'private_school_certificate',
  );
  const byType = new Map(documents.filter((d) => !d.deleted).map((d) => [d.type, d]));

  const pick = (type: TeacherDocumentType, file: File | undefined) => {
    if (!file) return;
    if (file.size > DOCUMENT_MAX_BYTES) return setError(t('errors.PAYLOAD_TOO_LARGE'));
    if (file.type && !(ALLOWED_DOCUMENT_MIME as readonly string[]).includes(file.type)) {
      return setError(t('errors.FILE_INVALID'));
    }
    uploadDoc.mutate({ type, file });
  };

  const row = (type: TeacherDocumentType) => (
    <DocumentRow
      key={type}
      type={type}
      doc={byType.get(type)}
      editable={editable}
      busy={
        (uploadDoc.isPending && uploadDoc.variables?.type === type) ||
        (removeDoc.isPending && removeDoc.variables === byType.get(type)?.id)
      }
      viewing={viewer.loadingId === byType.get(type)?.id}
      onPick={(f) => pick(type, f)}
      onRemove={(d) => removeDoc.mutate(d.id)}
      onView={(d) => void viewer.open(`/teacher-application/documents/${d.id}/file`, d)}
    />
  );

  const status = user.applicationStatus ?? 'draft';
  // School directors apply the same way; an admin reviews them.
  const v = user.role === 'director' ? '_director' : '';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black">{t(`application.title${v}`)}</h1>
        <Badge
          tone={
            user.status === 'active'
              ? 'green'
              : status === 'submitted'
                ? 'blue'
                : status === 'changes_requested'
                  ? 'amber'
                  : 'slate'
          }
        >
          {user.status === 'active' ? t('application.approved') : t(`application.s_${status}`)}
        </Badge>
      </div>

      {user.status === 'active' ? (
        <Alert tone="success">{t('application.approved_text')}</Alert>
      ) : status === 'submitted' ? (
        <Alert tone="success">
          {t(`application.submitted_text${v}`, {
            date: user.submittedAt
              ? new Date(user.submittedAt).toLocaleDateString(lang === 'ar' ? 'ar-TN' : lang)
              : '',
          })}
        </Alert>
      ) : status === 'changes_requested' ? (
        <Alert tone="error">
          <p className="font-bold">{t(`application.changes_title${v}`)}</p>
          <p className="mt-1" dir="auto">
            {user.changesReason}
          </p>
        </Alert>
      ) : (
        <Alert tone="info">{t(`application.intro${v}`)}</Alert>
      )}

      {school && (
        <Card className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-slate-500">{t('auth.school')}</p>
          <p className="text-lg font-black">
            {lang === 'ar' && school.nameAr ? school.nameAr : school.name}
          </p>
          <p className="text-slate-500">{t(`application.school_${school.type}`)}</p>
        </Card>
      )}

      {error && <Alert>{error}</Alert>}
      {viewer.viewer}

      <section aria-labelledby="req-docs" className="flex flex-col gap-3">
        <h2 id="req-docs" className="text-xl font-black">
          {t('application.required')}
        </h2>
        <p className="text-slate-600">{t('application.formats')}</p>
        {groups.map((g) =>
          g.length === 1 ? (
            row(g[0]!)
          ) : (
            <Card key={g.join()} className="flex flex-col gap-3 bg-slate-50">
              <p className="font-bold text-slate-700">{t('application.one_of')}</p>
              {g.map(row)}
            </Card>
          ),
        )}
      </section>

      <section aria-labelledby="opt-docs" className="flex flex-col gap-3">
        <h2 id="opt-docs" className="text-xl font-black">
          {t('application.optional')}
        </h2>
        {optionalTypes.map(row)}
      </section>

      {editable && (
        <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-slate-600">
            {missing.length
              ? t('application.missing', { count: missing.length })
              : t('application.ready')}
          </p>
          <Button
            size="lg"
            variant="sun"
            disabled={missing.length > 0}
            loading={submit.isPending}
            onClick={() => submit.mutate()}
          >
            {t('application.submit')}
          </Button>
        </Card>
      )}
    </div>
  );
}

function DocumentRow({
  type,
  doc,
  editable,
  busy,
  viewing,
  onPick,
  onRemove,
  onView,
}: {
  type: TeacherDocumentType;
  doc: TeacherDocument | undefined;
  editable: boolean;
  busy: boolean;
  viewing: boolean;
  onPick: (file: File | undefined) => void;
  onRemove: (doc: TeacherDocument) => void;
  onView: (doc: TeacherDocument) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const inputId = `file-${type}`;
  return (
    <Card
      className={cn(
        'flex flex-col gap-3 md:flex-row md:items-center md:justify-between',
        doc && 'ring-emerald-200',
      )}
    >
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="text-2xl">
          {doc ? '✅' : '📄'}
        </span>
        <div>
          <p className="font-black">{t(`docs.${type}`)}</p>
          <p className="text-sm text-slate-500">{t(`docs.${type}_hint`)}</p>
          {doc && (
            <p className="mt-1 text-sm text-slate-600">
              <bdi dir="ltr">
                {doc.originalName} · {formatSize(doc.size)}
              </bdi>
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {doc && (
          <Button variant="secondary" loading={viewing} onClick={() => onView(doc)}>
            {t('application.view')}
          </Button>
        )}
        {editable && (
          <>
            <input
              ref={input}
              id={inputId}
              type="file"
              accept={ACCEPT}
              className="sr-only"
              aria-label={t(`docs.${type}`)}
              onChange={(e) => {
                onPick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button
              variant={doc ? 'ghost' : 'primary'}
              loading={busy}
              onClick={() => input.current?.click()}
            >
              {doc ? t('application.replace') : t('application.upload')}
            </Button>
            {doc && (
              <Button variant="ghost" className="text-rose-700" onClick={() => onRemove(doc)}>
                {t('application.remove')}
              </Button>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
