import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { blankAnswers, type Answer, type AnswerOf, type Question } from '@kc/shared';
import { mediaSrc } from '../../api/client';
import type { AssignmentMediaInfo, PlayerQuestion } from '../../api/types';
import { Input, Select } from '../../components/ui';
import { cn } from '../../lib/cn';
import { DrawingPad, FileAnswer, MediaView, Recorder, type Uploader } from './widgets';

type Media = Record<string, AssignmentMediaInfo>;

const choiceBtn = (on: boolean, disabled?: boolean) =>
  cn(
    'flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 py-2 text-start font-semibold ring-2 transition',
    on ? 'bg-brand-50 text-brand-900 ring-brand-500' : 'bg-white text-slate-800 ring-slate-200',
    !disabled && !on && 'hover:ring-brand-300',
    disabled && 'cursor-default',
  );

function Mark({ on, round }: { on: boolean; round?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-6 shrink-0 place-items-center border-2 text-sm text-white',
        round ? 'rounded-full' : 'rounded-md',
        on ? 'border-brand-700 bg-brand-700' : 'border-slate-300 bg-white',
      )}
    >
      {on ? '✓' : ''}
    </span>
  );
}

/** Text and file a question starts with. */
export function QuestionPrompt({
  index,
  q,
  media,
  extra,
}: {
  index: number;
  q: { prompt: string; points: number; media?: string; type: string };
  media: Media;
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  // Label and hotspot questions draw their own image with spots on it.
  const showMedia = q.media && q.type !== 'label' && q.type !== 'hotspot';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-black">
          {t('asg.question_n', { n: index + 1 })}
          <span className="ms-2 text-sm font-semibold text-slate-500">
            ({t('asg.type.' + q.type)})
          </span>
        </h3>
        <span className="shrink-0 rounded-full bg-sun-100 px-3 py-0.5 text-sm font-black text-slate-800">
          {extra ?? t('asg.points', { count: q.points })}
        </span>
      </div>
      {q.prompt && (
        <p dir="auto" className="whitespace-pre-wrap text-lg">
          {q.prompt}
        </p>
      )}
      {showMedia && <MediaView media={media[q.media!]} />}
    </div>
  );
}

function ImageWithMarks({
  media,
  children,
  onPick,
  label,
}: {
  media?: AssignmentMediaInfo;
  children?: ReactNode;
  onPick?: (x: number, y: number) => void;
  label?: string;
}) {
  if (!media) return null;
  return (
    <div className="relative mx-auto w-full max-w-2xl select-none">
      <img
        src={mediaSrc(media.url)}
        alt={label ?? ''}
        draggable={false}
        onClick={(e) => {
          if (!onPick) return;
          const r = e.currentTarget.getBoundingClientRect();
          onPick(
            Math.round(((e.clientX - r.left) / r.width) * 1000) / 10,
            Math.round(((e.clientY - r.top) / r.height) * 1000) / 10,
          );
        }}
        className={cn('w-full rounded-2xl bg-slate-100', onPick && 'cursor-crosshair')}
      />
      {children}
    </div>
  );
}

function Dot({
  x,
  y,
  children,
  tone = 'brand',
}: {
  x: number;
  y: number;
  children?: ReactNode;
  tone?: 'brand' | 'green' | 'red';
}) {
  return (
    <span
      className={cn(
        'pointer-events-none absolute grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-sm font-black text-white shadow ring-2 ring-white',
        tone === 'brand' ? 'bg-brand-700' : tone === 'green' ? 'bg-emerald-600' : 'bg-rose-600',
      )}
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      {children}
    </span>
  );
}

/** Parses "3,5" or "3.5" (and Arabic digits) into a number. */
export function parseNumber(raw: string): number | undefined {
  const s = raw
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[,٫]/g, '.')
    .replace(/\s/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  return Number(s);
}

function NumericInput({
  value,
  disabled,
  onChange,
}: {
  value?: number;
  disabled?: boolean;
  onChange: (v: number | undefined) => void;
}) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState(value === undefined ? '' : String(value));
  const bad = raw.trim() !== '' && parseNumber(raw) === undefined;
  return (
    <div className="flex max-w-xs flex-col gap-1">
      <Input
        inputMode="decimal"
        dir="ltr"
        value={raw}
        disabled={disabled}
        aria-label={t('asg.your_answer')}
        aria-invalid={bad}
        onChange={(e) => {
          setRaw(e.target.value);
          onChange(parseNumber(e.target.value));
        }}
      />
      {bad && <p className="text-sm font-semibold text-rose-700">{t('asg.not_a_number')}</p>}
    </div>
  );
}

/**
 * The answer area for one question. With `disabled` it shows a given
 * answer read-only (results, grading).
 */
export function AnswerInput({
  q,
  value,
  onChange,
  media,
  upload,
  disabled,
}: {
  q: PlayerQuestion;
  value?: Answer;
  onChange: (a: Answer | undefined) => void;
  media: Media;
  upload?: Uploader;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const v = value && value.type === q.type ? value : undefined;
  const textArea = (text: string | undefined, rows: number, make: (s: string) => Answer) => (
    <textarea
      dir="auto"
      rows={rows}
      value={text ?? ''}
      disabled={disabled}
      maxLength={q.type === 'dictation' ? 2000 : 10_000}
      aria-label={t('asg.your_answer')}
      onChange={(e) => onChange(make(e.target.value))}
      className="w-full rounded-2xl border-2 border-slate-200 bg-white p-4 text-lg outline-none focus:border-brand-500 disabled:bg-slate-50"
    />
  );

  switch (q.type) {
    case 'single':
    case 'multiple': {
      const picked =
        q.type === 'single'
          ? new Set(
              (v as AnswerOf<'single'> | undefined)?.choice
                ? [(v as AnswerOf<'single'>).choice]
                : [],
            )
          : new Set((v as AnswerOf<'multiple'> | undefined)?.choices ?? []);
      return (
        <div
          role={q.type === 'single' ? 'radiogroup' : 'group'}
          aria-label={t('asg.your_answer')}
          className="flex flex-col gap-2"
        >
          {q.type === 'multiple' && !disabled && (
            <p className="text-sm text-slate-500">{t('asg.pick_all')}</p>
          )}
          {q.options.map((o) => {
            const on = picked.has(o.id);
            return (
              <button
                key={o.id}
                type="button"
                role={q.type === 'single' ? 'radio' : 'checkbox'}
                aria-checked={on}
                disabled={disabled}
                onClick={() => {
                  if (q.type === 'single') onChange({ type: 'single', choice: o.id });
                  else {
                    const next = new Set(picked);
                    if (on) next.delete(o.id);
                    else next.add(o.id);
                    onChange({ type: 'multiple', choices: [...next] });
                  }
                }}
                className={choiceBtn(on, disabled)}
              >
                <Mark on={on} round={q.type === 'single'} />
                <bdi dir="auto">{o.text}</bdi>
              </button>
            );
          })}
        </div>
      );
    }
    case 'truefalse': {
      const cur = (v as AnswerOf<'truefalse'> | undefined)?.value;
      return (
        <div
          role="radiogroup"
          aria-label={t('asg.your_answer')}
          className="grid grid-cols-2 gap-3 sm:max-w-md"
        >
          {[true, false].map((b) => (
            <button
              key={String(b)}
              type="button"
              role="radio"
              aria-checked={cur === b}
              disabled={disabled}
              onClick={() => onChange({ type: 'truefalse', value: b })}
              className={cn(choiceBtn(cur === b, disabled), 'justify-center text-lg')}
            >
              {b ? `✔️ ${t('asg.true')}` : `✖️ ${t('asg.false')}`}
            </button>
          ))}
        </div>
      );
    }
    case 'short':
      return (
        <Input
          dir="auto"
          value={(v as AnswerOf<'short'> | undefined)?.text ?? ''}
          maxLength={200}
          disabled={disabled}
          aria-label={t('asg.your_answer')}
          onChange={(e) => onChange({ type: 'short', text: e.target.value })}
          className="max-w-md text-lg"
        />
      );
    case 'long':
    case 'image':
      return textArea((v as AnswerOf<'long'> | undefined)?.text, 6, (text) => ({
        type: q.type as 'long',
        text,
      }));
    case 'dictation':
      return (
        <div className="flex flex-col gap-2">
          <MediaView media={q.media ? media[q.media] : undefined} />
          {textArea((v as AnswerOf<'dictation'> | undefined)?.text, 5, (text) => ({
            type: 'dictation',
            text,
          }))}
        </div>
      );
    case 'numeric':
      return (
        <NumericInput
          value={(v as AnswerOf<'numeric'> | undefined)?.value}
          disabled={disabled}
          onChange={(n) => onChange(n === undefined ? undefined : { type: 'numeric', value: n })}
        />
      );
    case 'blanks': {
      const values = (v as AnswerOf<'blanks'> | undefined)?.values ?? [];
      const set = (i: number, val: string) => {
        const next = [...values];
        while (next.length < q.parts.length - 1) next.push('');
        next[i] = val;
        onChange({ type: 'blanks', values: next });
      };
      return (
        <div className="flex flex-col gap-3">
          {q.bank && (
            <p className="flex flex-wrap gap-2" aria-label={t('asg.word_bank')}>
              {q.bank.map((w, i) => (
                <span key={i} dir="auto" className="rounded-xl bg-sun-100 px-3 py-1 font-bold">
                  {w}
                </span>
              ))}
            </p>
          )}
          <p dir="auto" className="text-lg leading-[3.2rem]">
            {q.parts.map((part, i) => (
              <span key={i}>
                <span className="whitespace-pre-wrap">{part}</span>
                {i < q.parts.length - 1 &&
                  (q.bank ? (
                    <select
                      value={values[i] ?? ''}
                      disabled={disabled}
                      aria-label={t('asg.gap_n', { n: i + 1 })}
                      onChange={(e) => set(i, e.target.value)}
                      className="mx-1 min-h-11 rounded-xl border-2 border-brand-300 bg-white px-2 font-bold"
                    >
                      <option value="">…</option>
                      {q.bank.map((w, j) => (
                        <option key={j} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      dir="auto"
                      value={values[i] ?? ''}
                      disabled={disabled}
                      maxLength={120}
                      aria-label={t('asg.gap_n', { n: i + 1 })}
                      onChange={(e) => set(i, e.target.value)}
                      className="mx-1 min-h-11 w-36 rounded-xl border-2 border-brand-300 bg-white px-2 text-center font-bold outline-none focus:border-brand-700"
                    />
                  ))}
              </span>
            ))}
          </p>
        </div>
      );
    }
    case 'matching': {
      const pairs = (v as AnswerOf<'matching'> | undefined)?.pairs ?? {};
      return (
        <ul className="flex flex-col gap-2">
          {q.left.map((l) => (
            <li
              key={l.id}
              className="grid items-center gap-2 rounded-2xl bg-slate-50 p-3 sm:grid-cols-2"
            >
              <bdi dir="auto" className="font-bold">
                {l.text}
              </bdi>
              <Select
                value={pairs[l.id] ?? ''}
                disabled={disabled}
                aria-label={l.text}
                onChange={(e) => {
                  const next = { ...pairs };
                  if (e.target.value) next[l.id] = e.target.value;
                  else delete next[l.id];
                  onChange({ type: 'matching', pairs: next });
                }}
              >
                <option value="">{t('asg.choose')}</option>
                {q.right.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.text}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ul>
      );
    }
    case 'ordering': {
      const byId = new Map(q.items.map((i) => [i.id, i]));
      const saved = (v as AnswerOf<'ordering'> | undefined)?.order;
      const order =
        saved && saved.length === q.items.length && saved.every((id) => byId.has(id))
          ? saved
          : q.items.map((i) => i.id);
      const move = (i: number, d: -1 | 1) => {
        const next = [...order];
        [next[i], next[i + d]] = [next[i + d]!, next[i]!];
        onChange({ type: 'ordering', order: next });
      };
      return (
        <ol className="flex flex-col gap-2">
          {order.map((id, i) => (
            <li key={id} className="flex items-center gap-2 rounded-2xl bg-slate-50 p-2 ps-4">
              <span className="font-black text-brand-700">{i + 1}.</span>
              <bdi dir="auto" className="flex-1 font-semibold">
                {byId.get(id)!.text}
              </bdi>
              {!disabled && (
                <>
                  <button
                    type="button"
                    className="size-11 rounded-xl bg-white text-lg ring-1 ring-slate-200 disabled:opacity-30"
                    disabled={i === 0}
                    aria-label={t('asg.move_up')}
                    onClick={() => move(i, -1)}
                  >
                    ⬆️
                  </button>
                  <button
                    type="button"
                    className="size-11 rounded-xl bg-white text-lg ring-1 ring-slate-200 disabled:opacity-30"
                    disabled={i === order.length - 1}
                    aria-label={t('asg.move_down')}
                    onClick={() => move(i, 1)}
                  >
                    ⬇️
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
      );
    }
    case 'classification': {
      const groups = (v as AnswerOf<'classification'> | undefined)?.groups ?? {};
      return (
        <ul className="flex flex-col gap-2">
          {q.items.map((it) => (
            <li
              key={it.id}
              className="flex flex-col gap-2 rounded-2xl bg-slate-50 p-3 sm:flex-row sm:items-center"
            >
              <bdi dir="auto" className="font-bold sm:w-1/3">
                {it.text}
              </bdi>
              <div role="radiogroup" aria-label={it.text} className="flex flex-wrap gap-2">
                {q.categories.map((c) => {
                  const on = groups[it.id] === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={disabled}
                      onClick={() =>
                        onChange({ type: 'classification', groups: { ...groups, [it.id]: c.id } })
                      }
                      className={cn(
                        'min-h-11 rounded-xl px-3 font-semibold ring-2',
                        on ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white ring-slate-200',
                      )}
                    >
                      <bdi dir="auto">{c.text}</bdi>
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      );
    }
    case 'label': {
      const labels = (v as AnswerOf<'label'> | undefined)?.labels ?? {};
      return (
        <div className="flex flex-col gap-3">
          <ImageWithMarks media={q.media ? media[q.media] : undefined}>
            {q.spots.map((s, i) => (
              <Dot key={s.id} x={s.x} y={s.y}>
                {i + 1}
              </Dot>
            ))}
          </ImageWithMarks>
          <ul className="grid gap-2 sm:grid-cols-2">
            {q.spots.map((s, i) => (
              <li key={s.id} className="flex items-center gap-2">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-700 font-black text-white">
                  {i + 1}
                </span>
                <Select
                  value={labels[s.id] ?? ''}
                  disabled={disabled}
                  aria-label={t('asg.spot_n', { n: i + 1 })}
                  onChange={(e) => {
                    const next = { ...labels };
                    if (e.target.value) next[s.id] = e.target.value;
                    else delete next[s.id];
                    onChange({ type: 'label', labels: next });
                  }}
                >
                  <option value="">{t('asg.choose')}</option>
                  {q.labels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.text}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case 'hotspot': {
      const p = v as AnswerOf<'hotspot'> | undefined;
      return (
        <div className="flex flex-col gap-2">
          {!disabled && <p className="text-sm text-slate-500">{t('asg.tap_image')}</p>}
          <ImageWithMarks
            media={q.media ? media[q.media] : undefined}
            label={t('asg.tap_image')}
            onPick={disabled ? undefined : (x, y) => onChange({ type: 'hotspot', x, y })}
          >
            {p && (
              <Dot x={p.x} y={p.y}>
                📍
              </Dot>
            )}
          </ImageWithMarks>
        </div>
      );
    }
    case 'drawing':
    case 'audio':
    case 'file': {
      const current = v && 'media' in v ? media[v.media] : undefined;
      const props = {
        disabled: disabled || !upload,
        current,
        upload: upload ?? (() => Promise.reject(new Error('read only'))),
        onSaved: (m: AssignmentMediaInfo) => onChange({ type: q.type as 'file', media: m.id }),
      };
      if (q.type === 'drawing') return <DrawingPad {...props} />;
      if (q.type === 'audio') return <Recorder {...props} />;
      return <FileAnswer {...props} />;
    }
  }
}

/** The right answer, for results pages and the teacher's grading screen. */
export function Solution({ q, media }: { q: Question; media: Media }) {
  const { t } = useTranslation();
  const body = (() => {
    switch (q.type) {
      case 'single':
        return <bdi dir="auto">{q.options.find((o) => o.id === q.correct)?.text}</bdi>;
      case 'multiple':
        return (
          <ul className="list-inside list-disc">
            {q.options
              .filter((o) => q.correct.includes(o.id))
              .map((o) => (
                <li key={o.id} dir="auto">
                  {o.text}
                </li>
              ))}
          </ul>
        );
      case 'truefalse':
        return q.correct ? t('asg.true') : t('asg.false');
      case 'short':
        return <bdi dir="auto">{q.accepted.join(' / ')}</bdi>;
      case 'numeric':
        return (
          <span dir="ltr">
            {q.answer}
            {q.tolerance ? ` ± ${q.tolerance}` : ''}
          </span>
        );
      case 'blanks':
        return (
          <ol className="list-inside list-decimal">
            {blankAnswers(q.text).map((a, i) => (
              <li key={i} dir="auto">
                {a.join(' / ')}
              </li>
            ))}
          </ol>
        );
      case 'matching':
        return (
          <ul>
            {q.pairs.map((p) => (
              <li key={p.id} dir="auto">
                {p.left} ↔ {p.right}
              </li>
            ))}
          </ul>
        );
      case 'ordering':
        return (
          <ol className="list-inside list-decimal">
            {q.items.map((i) => (
              <li key={i.id} dir="auto">
                {i.text}
              </li>
            ))}
          </ol>
        );
      case 'classification':
        return (
          <ul>
            {q.categories.map((c) => (
              <li key={c.id} dir="auto">
                <strong>{c.text}:</strong>{' '}
                {q.items
                  .filter((i) => i.category === c.id)
                  .map((i) => i.text)
                  .join('، ')}
              </li>
            ))}
          </ul>
        );
      case 'label':
        return (
          <ol className="list-inside list-decimal">
            {q.spots.map((s) => (
              <li key={s.id} dir="auto">
                {s.label}
              </li>
            ))}
          </ol>
        );
      case 'hotspot':
        return (
          <ImageWithMarks media={media[q.media]}>
            {q.regions.map((r, i) => (
              <span
                key={i}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-emerald-500 bg-emerald-400/20"
                style={{
                  left: `${r.x}%`,
                  top: `${r.y}%`,
                  width: `${r.r * 2}%`,
                  height: `${r.r * 2}%`,
                }}
              />
            ))}
          </ImageWithMarks>
        );
      case 'dictation':
        return (
          <p dir="auto" className="whitespace-pre-wrap">
            {q.text}
          </p>
        );
      default:
        return null;
    }
  })();
  if (!body) return null;
  return (
    <div className="rounded-2xl bg-emerald-50 p-4 text-emerald-900 ring-1 ring-emerald-200">
      <p className="mb-1 font-black">✅ {t('asg.right_answer')}</p>
      {body}
    </div>
  );
}
