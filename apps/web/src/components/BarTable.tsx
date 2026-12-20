import { cn } from '../lib/cn';

export interface BarRow {
  key: string;
  label: string;
  /** Empty when there is nothing to show yet. */
  value: number | undefined;
  /** Text shown for the value, e.g. "14.5 / 20" or "80 %". */
  display: string;
  hint?: string;
}

/**
 * One measure per row, as a real table with a bar beside each number, so
 * screen readers and print read the figures and the bar is only an aid.
 * One series: one hue, no legend.
 */
export function BarTable({
  caption,
  rows,
  max,
  labelHeader,
  valueHeader,
  empty,
}: {
  caption: string;
  rows: BarRow[];
  max: number;
  labelHeader: string;
  valueHeader: string;
  empty: string;
}) {
  if (!rows.length) return <p className="text-slate-500">{empty}</p>;
  return (
    <table className="w-full border-separate border-spacing-y-2 text-start">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{labelHeader}</th>
          <th scope="col">{valueHeader}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const pct = r.value === undefined ? 0 : Math.max(0, Math.min(100, (r.value / max) * 100));
          return (
            <tr key={r.key} title={r.hint ? `${r.label}: ${r.display} (${r.hint})` : undefined}>
              <th scope="row" className="w-1/3 pe-3 text-start align-middle font-semibold">
                {r.label}
              </th>
              <td className="align-middle">
                <div className="flex items-center gap-3">
                  <div className="h-3 flex-1 rounded-full bg-slate-100" aria-hidden="true">
                    <div
                      className={cn('h-3 rounded-full bg-brand-500', pct === 0 && 'hidden')}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="min-w-20 text-end font-bold text-slate-800 tabular-nums">
                    {r.display}
                  </span>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
