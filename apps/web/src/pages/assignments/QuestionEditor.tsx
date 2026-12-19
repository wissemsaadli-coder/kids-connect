import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  MAX_QUESTIONS,
  QUESTION_TYPES,
  blankAnswers,
  questionSchema,
  type QuestionType,
} from '@kc/shared';
import { api, mediaSrc } from '../../api/client';
import type { AssignmentMediaInfo, AssignmentTeacherDetail } from '../../api/types';
import { Alert, Button, Card, Input, PageLoader, Select } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { parseNumber } from './questions';
import { MediaView } from './widgets';

type Item = { id: string; text: string };
type Draft = {
  id: string;
  type: QuestionType;
  prompt: string;
  points: number;
  media?: string;
} & Record<string, unknown>;

export const TYPE_ICONS: Record<QuestionType, string> = {
  single: '🔘',
  multiple: '☑️',
  truefalse: '✔️',
  short: '✏️',
  long: '📝',
  image: '🖼️',
  blanks: '🧩',
  matching: '🔗',
  ordering: '🔢',
  classification: '🗂️',
  label: '🏷️',
  hotspot: '🎯',
  numeric: '🔟',
  drawing: '🎨',
  audio: '🎙️',
  file: '📷',
  dictation: '🎧',
};

const newId = () => Math.random().toString(36).slice(2, 10);
const item = (text = ''): Item => ({ id: newId(), text });

function blank(type: QuestionType): Draft {
  const base = { id: newId(), type, prompt: '', points: 1 };
  switch (type) {
    case 'single': {
      const opts = [item(), item()];
      return { ...base, options: opts, correct: opts[0]!.id };
    }
    case 'multiple':
      return { ...base, options: [item(), item(), item()], correct: [], partialCredit: false };
    case 'truefalse':
      return { ...base, correct: true };
    case 'short':
      return { ...base, accepted: [''], caseSensitive: false };
    case 'blanks':
      return { ...base, text: '', mode: 'typed', distractors: [] };
    case 'matching':
      return { ...base, pairs: [0, 1, 2].map(() => ({ id: newId(), left: '', right: '' })) };
    case 'ordering':
      return { ...base, items: [item(), item(), item()] };
    case 'classification': {
      const cats = [item(), item()];
      return {
        ...base,
        categories: cats,
        items: [0, 1, 2, 3].map(() => ({ id: newId(), text: '', category: cats[0]!.id })),
      };
    }
    case 'label':
      return { ...base, spots: [] };
    case 'hotspot':
      return { ...base, regions: [] };
    case 'numeric':
      return { ...base, answer: 0, tolerance: 0 };
    case 'dictation':
      return { ...base, text: '' };
    default:
      return base;
  }
}

/** Which prompt files a type takes, and whether one is required. */
function mediaRule(type: QuestionType): { accept: string; required: boolean } {
  if (type === 'image' || type === 'label' || type === 'hotspot')
    return { accept: 'image/jpeg,image/png,image/webp', required: true };
  if (type === 'dictation') return { accept: 'audio/*', required: true };
  return {
    accept: 'image/jpeg,image/png,image/webp,audio/*,video/mp4,video/webm',
    required: false,
  };
}

function NumberField({
  value,
  onChange,
  label,
  min,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  min?: number;
}) {
  const [raw, setRaw] = useState(String(value));
  const parsed = parseNumber(raw);
  const bad = parsed === undefined || (min !== undefined && parsed < min);
  return (
    <label className="flex flex-col gap-1 font-semibold text-slate-700">
      {label}
      <Input
        inputMode="decimal"
        dir="ltr"
        value={raw}
        aria-invalid={bad}
        onChange={(e) => {
          setRaw(e.target.value);
          const n = parseNumber(e.target.value);
          if (n !== undefined) onChange(n);
        }}
        className="max-w-40"
      />
    </label>
  );
}

function TextList({
  items,
  onChange,
  placeholder,
  max,
  extra,
}: {
  items: Item[];
  onChange: (items: Item[]) => void;
  placeholder: (i: number) => string;
  max: number;
  extra?: (it: Item, i: number) => ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      {items.map((it, i) => (
        <div key={it.id} className="flex items-center gap-2">
          {extra?.(it, i)}
          <Input
            dir="auto"
            value={it.text}
            maxLength={300}
            placeholder={placeholder(i)}
            aria-label={placeholder(i)}
            onChange={(e) =>
              onChange(items.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x)))
            }
          />
          <button
            type="button"
            aria-label={t('common.delete')}
            className="size-11 shrink-0 rounded-xl text-lg hover:bg-rose-50"
            onClick={() => onChange(items.filter((x) => x.id !== it.id))}
          >
            ✖️
          </button>
        </div>
      ))}
      {items.length < max && (
        <Button
          size="sm"
          variant="ghost"
          className="w-fit"
          onClick={() => onChange([...items, item()])}
        >
          ➕ {t('asg.add_line')}
        </Button>
      )}
    </div>
  );
}

function Toggle({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => onChange(e.target.checked)}
        className="size-5 accent-brand-700"
      />
      {label}
    </label>
  );
}

/** The fields specific to each question type. */
function TypeFields({
  d,
  set,
  media,
}: {
  d: Draft;
  set: (patch: Partial<Draft>) => void;
  media?: AssignmentMediaInfo;
}) {
  const { t } = useTranslation();
  const opt = (i: number) => t('asg.option_n', { n: i + 1 });
  switch (d.type) {
    case 'single':
    case 'multiple': {
      const options = d.options as Item[];
      const correct = d.correct as string | string[];
      const isOn = (id: string) => (Array.isArray(correct) ? correct.includes(id) : correct === id);
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-slate-500">{t('asg.mark_right')}</p>
          <TextList
            items={options}
            max={10}
            placeholder={opt}
            onChange={(next) => {
              const ids = next.map((o) => o.id);
              set({
                options: next,
                correct: Array.isArray(correct)
                  ? correct.filter((c) => ids.includes(c))
                  : ids.includes(correct)
                    ? correct
                    : (ids[0] ?? ''),
              });
            }}
            extra={(it) => (
              <button
                type="button"
                role={d.type === 'single' ? 'radio' : 'checkbox'}
                aria-checked={isOn(it.id)}
                aria-label={t('asg.right_answer')}
                onClick={() =>
                  set({
                    correct: Array.isArray(correct)
                      ? isOn(it.id)
                        ? correct.filter((c) => c !== it.id)
                        : [...correct, it.id]
                      : it.id,
                  })
                }
                className={cn(
                  'grid size-11 shrink-0 place-items-center rounded-xl text-lg ring-2',
                  isOn(it.id) ? 'bg-emerald-100 ring-emerald-500' : 'bg-white ring-slate-200',
                )}
              >
                {isOn(it.id) ? '✅' : '⬜'}
              </button>
            )}
          />
          {d.type === 'multiple' && (
            <Toggle
              on={!!d.partialCredit}
              onChange={(v) => set({ partialCredit: v })}
              label={t('asg.partial_credit')}
            />
          )}
        </div>
      );
    }
    case 'truefalse':
      return (
        <div role="radiogroup" aria-label={t('asg.right_answer')} className="flex gap-2">
          {[true, false].map((b) => (
            <Button
              key={String(b)}
              size="sm"
              role="radio"
              aria-checked={d.correct === b}
              variant={d.correct === b ? 'primary' : 'secondary'}
              onClick={() => set({ correct: b })}
            >
              {b ? `✔️ ${t('asg.true')}` : `✖️ ${t('asg.false')}`}
            </Button>
          ))}
        </div>
      );
    case 'short': {
      const accepted = (d.accepted as string[]).map((text, i) => ({ id: String(i), text }));
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-slate-500">{t('asg.accepted_hint')}</p>
          <TextList
            items={accepted}
            max={10}
            placeholder={(i) => t('asg.accepted_n', { n: i + 1 })}
            onChange={(next) => set({ accepted: next.map((x) => x.text) })}
          />
          <Toggle
            on={!!d.caseSensitive}
            onChange={(v) => set({ caseSensitive: v })}
            label={t('asg.case_sensitive')}
          />
        </div>
      );
    }
    case 'numeric':
      return (
        <div className="flex flex-wrap gap-4">
          <NumberField
            label={t('asg.right_number')}
            value={d.answer as number}
            onChange={(n) => set({ answer: n })}
          />
          <NumberField
            label={t('asg.tolerance')}
            min={0}
            value={d.tolerance as number}
            onChange={(n) => set({ tolerance: n })}
          />
        </div>
      );
    case 'blanks': {
      const gaps = blankAnswers((d.text as string) ?? '');
      return (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 font-semibold text-slate-700">
            {t('asg.blanks_text')}
            <textarea
              dir="auto"
              rows={4}
              maxLength={3000}
              value={d.text as string}
              onChange={(e) => set({ text: e.target.value })}
              className="w-full rounded-2xl border-2 border-slate-200 p-3 outline-none focus:border-brand-500"
            />
          </label>
          <p className="text-sm text-slate-500">{t('asg.blanks_hint', { count: gaps.length })}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={d.mode as string}
              onChange={(e) => set({ mode: e.target.value })}
              aria-label={t('asg.blanks_mode')}
              className="max-w-xs"
            >
              <option value="typed">{t('asg.blanks_typed')}</option>
              <option value="bank">{t('asg.blanks_bank')}</option>
            </Select>
          </div>
          {d.mode === 'bank' && (
            <label className="flex flex-col gap-1 font-semibold text-slate-700">
              {t('asg.distractors')}
              <Input
                dir="auto"
                defaultValue={(d.distractors as string[]).join(', ')}
                onChange={(e) =>
                  set({
                    distractors: e.target.value
                      .split(/[,،]/)
                      .map((w) => w.trim())
                      .filter(Boolean)
                      .slice(0, 10),
                  })
                }
              />
            </label>
          )}
        </div>
      );
    }
    case 'matching': {
      const pairs = d.pairs as { id: string; left: string; right: string }[];
      const upd = (id: string, k: 'left' | 'right', v: string) =>
        set({ pairs: pairs.map((p) => (p.id === id ? { ...p, [k]: v } : p)) });
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-slate-500">{t('asg.matching_hint')}</p>
          {pairs.map((p, i) => (
            <div key={p.id} className="flex items-center gap-2">
              <Input
                dir="auto"
                value={p.left}
                maxLength={300}
                aria-label={t('asg.left_n', { n: i + 1 })}
                placeholder={t('asg.left_n', { n: i + 1 })}
                onChange={(e) => upd(p.id, 'left', e.target.value)}
              />
              <span aria-hidden>↔</span>
              <Input
                dir="auto"
                value={p.right}
                maxLength={300}
                aria-label={t('asg.right_n', { n: i + 1 })}
                placeholder={t('asg.right_n', { n: i + 1 })}
                onChange={(e) => upd(p.id, 'right', e.target.value)}
              />
              <button
                type="button"
                aria-label={t('common.delete')}
                className="size-11 shrink-0 rounded-xl hover:bg-rose-50"
                onClick={() => set({ pairs: pairs.filter((x) => x.id !== p.id) })}
              >
                ✖️
              </button>
            </div>
          ))}
          {pairs.length < 12 && (
            <Button
              size="sm"
              variant="ghost"
              className="w-fit"
              onClick={() => set({ pairs: [...pairs, { id: newId(), left: '', right: '' }] })}
            >
              ➕ {t('asg.add_line')}
            </Button>
          )}
        </div>
      );
    }
    case 'ordering':
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-slate-500">{t('asg.ordering_hint')}</p>
          <TextList
            items={d.items as Item[]}
            max={15}
            placeholder={(i) => `${i + 1}.`}
            onChange={(next) => set({ items: next })}
          />
        </div>
      );
    case 'classification': {
      const cats = d.categories as Item[];
      const items = d.items as { id: string; text: string; category: string }[];
      return (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h4 className="font-black">{t('asg.groups')}</h4>
            <TextList
              items={cats}
              max={6}
              placeholder={(i) => t('asg.group_n', { n: i + 1 })}
              onChange={(next) => {
                const ids = next.map((c) => c.id);
                set({
                  categories: next,
                  items: items.map((it) =>
                    ids.includes(it.category) ? it : { ...it, category: ids[0] ?? '' },
                  ),
                });
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <h4 className="font-black">{t('asg.items')}</h4>
            {items.map((it, i) => (
              <div key={it.id} className="flex items-center gap-2">
                <Input
                  dir="auto"
                  value={it.text}
                  maxLength={300}
                  aria-label={t('asg.item_n', { n: i + 1 })}
                  placeholder={t('asg.item_n', { n: i + 1 })}
                  onChange={(e) =>
                    set({
                      items: items.map((x) =>
                        x.id === it.id ? { ...x, text: e.target.value } : x,
                      ),
                    })
                  }
                />
                <Select
                  value={it.category}
                  aria-label={t('asg.groups')}
                  onChange={(e) =>
                    set({
                      items: items.map((x) =>
                        x.id === it.id ? { ...x, category: e.target.value } : x,
                      ),
                    })
                  }
                  className="max-w-40"
                >
                  {cats.map((c, ci) => (
                    <option key={c.id} value={c.id}>
                      {c.text || t('asg.group_n', { n: ci + 1 })}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  className="size-11 shrink-0 rounded-xl hover:bg-rose-50"
                  onClick={() => set({ items: items.filter((x) => x.id !== it.id) })}
                >
                  ✖️
                </button>
              </div>
            ))}
            {items.length < 20 && (
              <Button
                size="sm"
                variant="ghost"
                className="w-fit"
                onClick={() =>
                  set({ items: [...items, { id: newId(), text: '', category: cats[0]?.id ?? '' }] })
                }
              >
                ➕ {t('asg.add_line')}
              </Button>
            )}
          </div>
        </div>
      );
    }
    case 'label':
    case 'hotspot': {
      if (!media)
        return <p className="text-sm font-semibold text-amber-700">{t('asg.needs_image')}</p>;
      const spots = (d.spots ?? []) as { id: string; x: number; y: number; label: string }[];
      const regions = (d.regions ?? []) as { x: number; y: number; r: number }[];
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-slate-500">
            {d.type === 'label' ? t('asg.label_hint') : t('asg.hotspot_hint')}
          </p>
          <div className="relative mx-auto w-full max-w-2xl select-none">
            <img
              src={mediaSrc(media.url)}
              alt=""
              draggable={false}
              className="w-full cursor-crosshair rounded-2xl bg-slate-100"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const x = Math.round(((e.clientX - r.left) / r.width) * 1000) / 10;
                const y = Math.round(((e.clientY - r.top) / r.height) * 1000) / 10;
                if (d.type === 'label' && spots.length < 12)
                  set({ spots: [...spots, { id: newId(), x, y, label: '' }] });
                if (d.type === 'hotspot' && regions.length < 6)
                  set({ regions: [...regions, { x, y, r: 8 }] });
              }}
            />
            {d.type === 'label' &&
              spots.map((s, i) => (
                <span
                  key={s.id}
                  className="pointer-events-none absolute grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-brand-700 text-sm font-black text-white ring-2 ring-white"
                  style={{ left: `${s.x}%`, top: `${s.y}%` }}
                >
                  {i + 1}
                </span>
              ))}
            {d.type === 'hotspot' &&
              regions.map((r, i) => (
                <span
                  key={i}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-emerald-500 bg-emerald-400/25"
                  style={{
                    left: `${r.x}%`,
                    top: `${r.y}%`,
                    width: `${r.r * 2}%`,
                    height: `${r.r * 2}%`,
                  }}
                />
              ))}
          </div>
          {d.type === 'label' &&
            spots.map((s, i) => (
              <div key={s.id} className="flex items-center gap-2">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-700 font-black text-white">
                  {i + 1}
                </span>
                <Input
                  dir="auto"
                  value={s.label}
                  maxLength={300}
                  aria-label={t('asg.spot_n', { n: i + 1 })}
                  placeholder={t('asg.spot_label')}
                  onChange={(e) =>
                    set({
                      spots: spots.map((x) =>
                        x.id === s.id ? { ...x, label: e.target.value } : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  className="size-11 shrink-0 rounded-xl hover:bg-rose-50"
                  onClick={() => set({ spots: spots.filter((x) => x.id !== s.id) })}
                >
                  ✖️
                </button>
              </div>
            ))}
          {d.type === 'hotspot' &&
            regions.map((r, i) => (
              <div key={i} className="flex items-center gap-3">
                <span className="font-black">🎯 {i + 1}</span>
                <label className="flex flex-1 items-center gap-2 text-sm font-semibold">
                  {t('asg.zone_size')}
                  <input
                    type="range"
                    min={2}
                    max={30}
                    value={r.r}
                    onChange={(e) =>
                      set({
                        regions: regions.map((x, j) =>
                          j === i ? { ...x, r: Number(e.target.value) } : x,
                        ),
                      })
                    }
                    className="flex-1 accent-brand-700"
                  />
                </label>
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  className="size-11 shrink-0 rounded-xl hover:bg-rose-50"
                  onClick={() => set({ regions: regions.filter((_, j) => j !== i) })}
                >
                  ✖️
                </button>
              </div>
            ))}
        </div>
      );
    }
    case 'dictation':
      return (
        <label className="flex flex-col gap-1 font-semibold text-slate-700">
          {t('asg.dictation_text')}
          <textarea
            dir="auto"
            rows={3}
            maxLength={2000}
            value={d.text as string}
            onChange={(e) => set({ text: e.target.value })}
            className="w-full rounded-2xl border-2 border-slate-200 p-3 outline-none focus:border-brand-500"
          />
          <span className="text-sm font-normal text-slate-500">{t('asg.dictation_hint')}</span>
        </label>
      );
    default:
      return <p className="text-sm text-slate-500">{t('asg.teacher_graded')}</p>;
  }
}

/** Cleans a draft for the API: trims and drops empty lines the teacher left. */
function toBody(d: Draft): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d, prompt: d.prompt.trim() };
  if (!d.media) delete out.media;
  if (d.type === 'short')
    out.accepted = (d.accepted as string[]).map((a) => a.trim()).filter(Boolean);
  return out;
}

function firstIssue(d: Draft, t: (k: string) => string): string | undefined {
  const r = questionSchema.safeParse(toBody(d));
  if (r.success) return undefined;
  const issue = r.error.issues[0]!;
  const path = issue.path.join('.');
  if (
    path.startsWith('options') ||
    path.startsWith('pairs') ||
    path.startsWith('items') ||
    path.startsWith('categories') ||
    path.startsWith('accepted') ||
    path.startsWith('spots')
  )
    return t('asg.err_lines');
  if (path === 'correct') return t('asg.err_correct');
  if (path === 'media') return t('asg.err_media');
  if (path === 'regions') return t('asg.err_regions');
  if (path === 'text') return t('asg.err_text');
  if (path === 'points') return t('asg.err_points');
  return t('errors.invalid');
}

export default function QuestionEditor() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['assignments', id, ''],
    queryFn: () => api<{ assignment: AssignmentTeacherDetail }>(`/assignments/${id}`),
  });
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [media, setMedia] = useState<Record<string, AssignmentMediaInfo>>({});
  const [dirty, setDirty] = useState(false);
  const [picker, setPicker] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  useEffect(() => {
    if (!q.data || dirty) return;
    setDrafts(q.data.assignment.questions as unknown as Draft[]);
    setMedia(q.data.assignment.media);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const change = (next: Draft[]) => {
    setDrafts(next);
    setDirty(true);
  };
  const patch = (qid: string, p: Partial<Draft>) =>
    change(drafts.map((d) => (d.id === qid ? ({ ...d, ...p } as Draft) : d)));

  const issues = useMemo(() => drafts.map((d) => firstIssue(d, t)), [drafts, t]);
  const total = drafts.reduce((n, d) => n + (Number(d.points) || 0), 0);

  const save = useMutation({
    mutationFn: () =>
      api<{ assignment: AssignmentTeacherDetail }>(`/assignments/${id}/questions`, {
        method: 'PUT',
        body: { questions: drafts.map(toBody) },
      }),
    onSuccess: (r) => {
      setDirty(false);
      qc.setQueryData(['assignments', id, ''], r);
      void qc.invalidateQueries({ queryKey: ['assignments', 'list'] });
    },
  });

  const uploadFor = async (qid: string, file: File) => {
    setUploadError(null);
    setUploading(qid);
    try {
      const form = new FormData();
      form.append('file', file);
      const { media: m } = await api<{ media: AssignmentMediaInfo }>(`/assignments/${id}/media`, {
        method: 'POST',
        body: form,
      });
      setMedia((prev) => ({ ...prev, [m.id]: m }));
      patch(qid, { media: m.id });
    } catch (err) {
      setUploadError(errorMessage(t, err));
    } finally {
      setUploading(null);
    }
  };

  if (q.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const a = q.data.assignment;

  return (
    <div className="flex flex-col gap-5 pb-28">
      <div>
        <Link
          to={`/app/assignments/${id}`}
          className="font-semibold text-brand-700 hover:underline"
        >
          ← <bdi>{a.title}</bdi>
        </Link>
        <h1 className="mt-1 text-3xl font-black">{t('asg.edit_questions')}</h1>
      </div>
      {a.locked && <Alert tone="info">{t('asg.locked')}</Alert>}
      {uploadError && <Alert>{uploadError}</Alert>}

      {drafts.length === 0 && (
        <Card className="text-center text-slate-600">
          <p className="text-4xl" aria-hidden>
            🧩
          </p>
          <p className="mt-2">{t('asg.no_questions')}</p>
        </Card>
      )}

      <ol className="flex flex-col gap-4">
        {drafts.map((d, i) => {
          const rule = mediaRule(d.type);
          const m = d.media ? media[d.media] : undefined;
          return (
            <li key={d.id}>
              <Card className={cn('flex flex-col gap-4', issues[i] && 'ring-2 ring-amber-300')}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-black">
                    {TYPE_ICONS[d.type]} {t('asg.question_n', { n: i + 1 })} ·{' '}
                    {t('asg.type.' + d.type)}
                  </h2>
                  {!a.locked && (
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={i === 0}
                        aria-label={t('asg.move_up')}
                        onClick={() => {
                          const n = [...drafts];
                          [n[i - 1], n[i]] = [n[i]!, n[i - 1]!];
                          change(n);
                        }}
                      >
                        ⬆️
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={i === drafts.length - 1}
                        aria-label={t('asg.move_down')}
                        onClick={() => {
                          const n = [...drafts];
                          [n[i + 1], n[i]] = [n[i]!, n[i + 1]!];
                          change(n);
                        }}
                      >
                        ⬇️
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('asg.duplicate')}
                        disabled={drafts.length >= MAX_QUESTIONS}
                        onClick={() => {
                          const n = [...drafts];
                          n.splice(i + 1, 0, { ...structuredClone(d), id: newId() });
                          change(n);
                        }}
                      >
                        📄
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('common.delete')}
                        onClick={() => change(drafts.filter((x) => x.id !== d.id))}
                      >
                        🗑️
                      </Button>
                    </div>
                  )}
                </div>
                <fieldset disabled={a.locked} className="flex flex-col gap-4">
                  <label className="flex flex-col gap-1 font-semibold text-slate-700">
                    {t('asg.prompt')}
                    <textarea
                      dir="auto"
                      rows={2}
                      maxLength={2000}
                      value={d.prompt}
                      onChange={(e) => patch(d.id, { prompt: e.target.value })}
                      className="w-full rounded-2xl border-2 border-slate-200 p-3 text-lg outline-none focus:border-brand-500"
                    />
                  </label>
                  <div className="flex flex-wrap items-end gap-4">
                    <NumberField
                      label={t('asg.points_label')}
                      min={0.5}
                      value={d.points}
                      onChange={(n) => patch(d.id, { points: n })}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        className={cn(
                          'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl px-3 font-bold text-brand-700 ring-2 ring-brand-100 hover:ring-brand-500',
                          uploading === d.id && 'opacity-60',
                        )}
                      >
                        {rule.required ? (d.type === 'dictation' ? '🎧' : '🖼️') : '📎'}{' '}
                        {m
                          ? t('asg.replace_media')
                          : rule.required
                            ? d.type === 'dictation'
                              ? t('asg.add_audio')
                              : t('asg.add_image')
                            : t('asg.add_media')}
                        <input
                          type="file"
                          accept={rule.accept}
                          className="sr-only"
                          disabled={!!uploading || a.locked}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void uploadFor(d.id, f);
                          }}
                        />
                      </label>
                      {m && !rule.required && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => patch(d.id, { media: undefined })}
                        >
                          ✖️ {t('asg.remove_media')}
                        </Button>
                      )}
                    </div>
                  </div>
                  {m && d.type !== 'label' && d.type !== 'hotspot' && (
                    <div className="max-w-md">
                      <MediaView media={m} />
                    </div>
                  )}
                  <TypeFields
                    d={d}
                    set={(p) => patch(d.id, p)}
                    media={m?.kind === 'image' ? m : undefined}
                  />
                </fieldset>
                {issues[i] && (
                  <p className="font-semibold text-amber-800" role="status">
                    ⚠️ {issues[i]}
                  </p>
                )}
              </Card>
            </li>
          );
        })}
      </ol>

      {!a.locked && drafts.length < MAX_QUESTIONS && (
        <Card>
          {picker ? (
            <div className="flex flex-col gap-3">
              <h2 className="text-lg font-black">{t('asg.pick_type')}</h2>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {QUESTION_TYPES.map((type) => (
                  <li key={type}>
                    <button
                      type="button"
                      onClick={() => {
                        change([...drafts, blank(type)]);
                        setPicker(false);
                      }}
                      className="flex min-h-16 w-full flex-col items-start rounded-2xl bg-slate-50 p-3 text-start ring-1 ring-slate-200 hover:bg-brand-50 hover:ring-brand-300"
                    >
                      <span className="font-black">
                        {TYPE_ICONS[type]} {t('asg.type.' + type)}
                      </span>
                      <span className="text-sm text-slate-600">{t('asg.type_hint.' + type)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <Button variant="ghost" className="w-fit" onClick={() => setPicker(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          ) : (
            <Button variant="sun" size="lg" onClick={() => setPicker(true)}>
              ➕ {t('asg.add_question')}
            </Button>
          )}
        </Card>
      )}

      {!a.locked && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 p-3 backdrop-blur">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <p className="font-semibold text-slate-600">
              {t('asg.total_points', { count: total })}
              {save.isSuccess && !dirty && (
                <span className="ms-3 text-emerald-700">✅ {t('asg.saved')}</span>
              )}
              {save.error && (
                <span className="ms-3 text-rose-700">{errorMessage(t, save.error)}</span>
              )}
            </p>
            <Button
              size="lg"
              loading={save.isPending}
              disabled={!dirty || issues.some(Boolean)}
              onClick={() => save.mutate()}
            >
              💾 {t('common.save')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
