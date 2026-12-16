import type { Grade, LocalizedText, Role } from '@kc/shared';
import type { Settings } from './settingsType';

export interface User {
  id: string;
  role: Role;
  status: 'active' | 'pending' | 'rejected' | 'suspended';
  firstName: string;
  lastName: string;
  email?: string;
  username?: string;
  phone?: string;
  language: 'ar' | 'fr' | 'en';
  schoolId?: string;
  grades?: Grade[];
  subjects?: string[];
  createdAt?: string;
}

export interface School {
  id: string;
  name: string;
  nameAr?: string;
  type: 'public' | 'private';
  governorate: string;
  delegation: string;
  code?: string;
  active: boolean;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface ReferenceData {
  governorates: { code: string; name: LocalizedText }[];
  grades: { value: Grade; label: LocalizedText }[];
  subjects: { code: string; name: LocalizedText; grades: Grade[] }[];
}

export type { Settings };
