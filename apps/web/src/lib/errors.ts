import type { TFunction } from 'i18next';
import { ApiError } from '../api/client';

/** Turns any thrown value into a translated, user-friendly message. */
export function errorMessage(t: TFunction, err: unknown): string {
  if (err instanceof ApiError)
    return t(`errors.${err.code}`, { defaultValue: t('errors.INTERNAL') });
  return t('errors.INTERNAL');
}

/** Maps API validation details to a field -> message record. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || !Array.isArray(err.details)) return {};
  const out: Record<string, string> = {};
  for (const d of err.details as { path?: string; message?: string }[]) {
    if (d.path && !out[d.path]) out[d.path] = d.message ?? '';
  }
  return out;
}
