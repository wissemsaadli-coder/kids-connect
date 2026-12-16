import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { Page, ReferenceData, School } from './types';

export function useReference() {
  return useQuery({
    queryKey: ['reference'],
    queryFn: () => api<ReferenceData>('/reference'),
    staleTime: 60 * 60_000,
  });
}

export function usePublicSchools(q: string) {
  return useQuery({
    queryKey: ['schools', 'public', q],
    queryFn: () => api<Page<School>>('/schools', { query: { q, limit: 20 } }),
    staleTime: 60_000,
  });
}
