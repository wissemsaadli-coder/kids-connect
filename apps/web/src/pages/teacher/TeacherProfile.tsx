import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Language } from '@kc/shared';
import { api, mediaSrc } from '../../api/client';
import { useReference } from '../../api/hooks';
import { Alert, Badge, Card, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';

interface TeacherProfileData {
  teacher: {
    id: string;
    firstName: string;
    lastName: string;
    avatarUrl?: string;
    bio?: string;
    subjects: string[];
    grades: number[];
    yearsOfExperience?: number;
    verified?: boolean;
    school?: { id: string; name: string; nameAr?: string };
    since: string;
  };
  stats: { classes: number; pupils?: number; courses: number; assignments: number };
}

/** A teacher's page: photo, a few words, what they teach and their work on Kids Connect. */
export default function TeacherProfile() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const reference = useReference();
  const q = useQuery({
    queryKey: ['profiles', 'teacher', id],
    queryFn: () => api<TeacherProfileData>(`/profiles/teachers/${id}`),
  });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const { teacher: p, stats } = q.data;
  const name = `${p.firstName} ${p.lastName}`;
  const tiles: [string, string, number | undefined][] = [
    ['🏫', t('school.classes'), stats.classes],
    ['👧', t('school.pupils'), stats.pupils],
    ['📚', t('school.courses'), stats.courses],
    ['🧩', t('school.assignments'), stats.assignments],
  ];
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Card className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-start">
        <div className="size-28 shrink-0 overflow-hidden rounded-full bg-slate-100">
          {p.avatarUrl ? (
            <img
              src={mediaSrc(p.avatarUrl)}
              alt={t('pictures.photo_of', { name })}
              className="size-full object-cover"
            />
          ) : (
            <span className="grid size-full place-items-center text-5xl" aria-hidden="true">
              🧑‍🏫
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <h1 className="text-3xl font-black">{name}</h1>
            {p.verified && <Badge tone="green">✔ {t('tprofile.verified')}</Badge>}
          </div>
          {p.school && (
            <p className="font-semibold text-brand-900">
              🏫 {lang === 'ar' && p.school.nameAr ? p.school.nameAr : p.school.name}
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-1.5 sm:justify-start">
            {p.subjects.map((s) => (
              <Badge key={s} tone="blue">
                {reference.data?.subjects.find((x) => x.code === s)?.name[lang] ?? s}
              </Badge>
            ))}
            {p.grades.map((g) => (
              <Badge key={g}>
                {reference.data?.grades.find((x) => x.value === g)?.label[lang] ?? g}
              </Badge>
            ))}
          </div>
        </div>
      </Card>
      <Card>
        <h2 className="mb-2 text-xl font-black">{t('tprofile.about')}</h2>
        {p.bio ? (
          <p className="whitespace-pre-line text-slate-700" dir="auto">
            {p.bio}
          </p>
        ) : (
          <p className="text-slate-500">{t('tprofile.no_bio')}</p>
        )}
        {p.yearsOfExperience !== undefined && (
          <p className="mt-3 font-semibold text-slate-700">
            {t('tprofile.experience', { count: p.yearsOfExperience })}
          </p>
        )}
        <p className="mt-3 text-sm text-slate-500">
          {t('tprofile.since', {
            date: new Date(p.since).toLocaleDateString(lang === 'ar' ? 'ar-TN' : lang, {
              month: 'long',
              year: 'numeric',
            }),
          })}
        </p>
      </Card>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles
          .filter(([, , n]) => n !== undefined)
          .map(([icon, label, n]) => (
            <div key={label} className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <dt className="text-sm text-slate-600">
                <span aria-hidden="true">{icon} </span>
                {label}
              </dt>
              <dd className="text-3xl font-black text-brand-900">{n}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}
