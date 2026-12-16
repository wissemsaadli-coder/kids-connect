import type { LocalizedText } from '../i18n.js';

/** The 24 governorates (ولايات) of Tunisia. */
export const GOVERNORATES = [
  { code: 'ARI', name: { ar: 'أريانة', fr: 'Ariana', en: 'Ariana' } },
  { code: 'BEJ', name: { ar: 'باجة', fr: 'Béja', en: 'Beja' } },
  { code: 'BAR', name: { ar: 'بن عروس', fr: 'Ben Arous', en: 'Ben Arous' } },
  { code: 'BIZ', name: { ar: 'بنزرت', fr: 'Bizerte', en: 'Bizerte' } },
  { code: 'GAB', name: { ar: 'قابس', fr: 'Gabès', en: 'Gabes' } },
  { code: 'GAF', name: { ar: 'قفصة', fr: 'Gafsa', en: 'Gafsa' } },
  { code: 'JEN', name: { ar: 'جندوبة', fr: 'Jendouba', en: 'Jendouba' } },
  { code: 'KAI', name: { ar: 'القيروان', fr: 'Kairouan', en: 'Kairouan' } },
  { code: 'KAS', name: { ar: 'القصرين', fr: 'Kasserine', en: 'Kasserine' } },
  { code: 'KEB', name: { ar: 'قبلي', fr: 'Kébili', en: 'Kebili' } },
  { code: 'KEF', name: { ar: 'الكاف', fr: 'Le Kef', en: 'Kef' } },
  { code: 'MAH', name: { ar: 'المهدية', fr: 'Mahdia', en: 'Mahdia' } },
  { code: 'MAN', name: { ar: 'منوبة', fr: 'La Manouba', en: 'Manouba' } },
  { code: 'MED', name: { ar: 'مدنين', fr: 'Médenine', en: 'Medenine' } },
  { code: 'MON', name: { ar: 'المنستير', fr: 'Monastir', en: 'Monastir' } },
  { code: 'NAB', name: { ar: 'نابل', fr: 'Nabeul', en: 'Nabeul' } },
  { code: 'SFA', name: { ar: 'صفاقس', fr: 'Sfax', en: 'Sfax' } },
  { code: 'SBZ', name: { ar: 'سيدي بوزيد', fr: 'Sidi Bouzid', en: 'Sidi Bouzid' } },
  { code: 'SIL', name: { ar: 'سليانة', fr: 'Siliana', en: 'Siliana' } },
  { code: 'SOU', name: { ar: 'سوسة', fr: 'Sousse', en: 'Sousse' } },
  { code: 'TAT', name: { ar: 'تطاوين', fr: 'Tataouine', en: 'Tataouine' } },
  { code: 'TOZ', name: { ar: 'توزر', fr: 'Tozeur', en: 'Tozeur' } },
  { code: 'TUN', name: { ar: 'تونس', fr: 'Tunis', en: 'Tunis' } },
  { code: 'ZAG', name: { ar: 'زغوان', fr: 'Zaghouan', en: 'Zaghouan' } },
] as const satisfies readonly { code: string; name: LocalizedText }[];

export type GovernorateCode = (typeof GOVERNORATES)[number]['code'];
export const GOVERNORATE_CODES = GOVERNORATES.map((g) => g.code) as [
  GovernorateCode,
  ...GovernorateCode[],
];
