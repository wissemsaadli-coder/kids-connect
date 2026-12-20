import type { Language } from '@kc/shared';

export type EmailKind =
  | 'verify_email'
  | 'reset_password'
  | 'account_exists'
  | 'two_factor_on'
  | 'two_factor_off'
  | 'teacher_submitted'
  | 'teacher_approved'
  | 'teacher_rejected'
  | 'teacher_changes_requested'
  | 'notification';

export interface EmailVars {
  name: string;
  link?: string;
  reason?: string;
  teacherName?: string;
  /** Whose account request: a teacher's (default) or a school director's. */
  role?: 'teacher' | 'director';
  /** For 'notification': text already built in the reader's language. */
  subject?: string;
  intro?: string;
}

interface Copy {
  subject: string;
  intro: string;
  action?: string;
  outro: string;
}

type Catalog = Record<EmailKind, (v: EmailVars) => Copy>;

const ar: Catalog = {
  verify_email: () => ({
    subject: 'تأكيد بريدك الإلكتروني',
    intro: 'مرحبًا بك في Kids Connect. اضغط على الزر لتأكيد بريدك الإلكتروني.',
    action: 'تأكيد البريد',
    outro: 'ينتهي هذا الرابط بعد 24 ساعة. إذا لم تنشئ حسابًا، تجاهل هذه الرسالة.',
  }),
  reset_password: () => ({
    subject: 'إعادة تعيين كلمة المرور',
    intro: 'طلبت إعادة تعيين كلمة المرور. اضغط على الزر لاختيار كلمة مرور جديدة.',
    action: 'اختيار كلمة مرور جديدة',
    outro: 'ينتهي هذا الرابط بعد ساعة. إذا لم تطلب ذلك، تجاهل هذه الرسالة؛ كلمة مرورك لم تتغيّر.',
  }),
  account_exists: () => ({
    subject: 'لديك حساب بالفعل',
    intro: 'حاول أحدهم إنشاء حساب جديد بهذا البريد، لكن لديك حساب بالفعل.',
    action: 'نسيت كلمة المرور؟',
    outro: 'إذا لم تكن أنت، تجاهل هذه الرسالة.',
  }),
  two_factor_on: () => ({
    subject: 'تمّ تفعيل التحقّق بخطوتين',
    intro: 'تمّ تفعيل التحقّق بخطوتين على حسابك. سيُطلب منك رمز من تطبيق المصادقة عند كل دخول.',
    action: 'أمان الحساب',
    outro: 'إذا لم تقم بذلك، غيّر كلمة المرور فورًا واتصل بالمسؤول.',
  }),
  two_factor_off: () => ({
    subject: 'تمّ إيقاف التحقّق بخطوتين',
    intro: 'تمّ إيقاف التحقّق بخطوتين على حسابك.',
    action: 'أمان الحساب',
    outro: 'إذا لم تطلب ذلك، غيّر كلمة المرور فورًا واتصل بالمسؤول.',
  }),
  teacher_submitted: (v) => ({
    subject: v.role === 'director' ? 'طلب مدير مدرسة جديد للمراجعة' : 'طلب معلّم جديد للمراجعة',
    intro:
      v.role === 'director'
        ? `أرسل ${v.teacherName} طلب حساب مدير مدرسة مع الوثائق.`
        : `أرسل ${v.teacherName} طلب حساب معلّم لمدرستك مع الوثائق.`,
    action: 'مراجعة الطلب',
    outro: 'يرجى التثبّت من الوثائق قبل القبول.',
  }),
  teacher_approved: (v) => ({
    subject: 'تمّ قبول حسابك',
    intro: `تمّت الموافقة على حساب ${v.role === 'director' ? 'مدير المدرسة' : 'المعلّم'} الخاص بك. يمكنك الآن استعمال Kids Connect.`,
    action: 'الدخول',
    outro: 'مرحبًا بك!',
  }),
  teacher_rejected: (v) => ({
    subject: 'تمّ رفض طلبك',
    intro: `تمّ رفض طلب حساب ${v.role === 'director' ? 'مدير المدرسة' : 'المعلّم'}. السبب: ${v.reason ?? ''}`,
    outro:
      v.role === 'director' ? 'للاستفسار، اتصل بإدارة المنصّة.' : 'للاستفسار، اتصل بمدير مدرستك.',
  }),
  teacher_changes_requested: (v) => ({
    subject: 'طلبك يحتاج إلى تعديل',
    intro: `يحتاج طلبك إلى تعديل: ${v.reason ?? ''}`,
    action: 'تعديل الطلب',
    outro: 'ادخل إلى حسابك، عدّل الوثائق ثم أعد إرسال الطلب.',
  }),
  notification: (v) => ({
    subject: v.subject ?? '',
    intro: v.intro ?? '',
    action: 'فتح Kids Connect',
    outro: 'يمكنك إيقاف هذه الرسائل من إعدادات الإشعارات في حسابك.',
  }),
};

const fr: Catalog = {
  verify_email: () => ({
    subject: 'Confirmez votre adresse e-mail',
    intro: 'Bienvenue sur Kids Connect. Cliquez sur le bouton pour confirmer votre adresse e-mail.',
    action: "Confirmer l'e-mail",
    outro: "Ce lien expire dans 24 heures. Si vous n'avez pas créé de compte, ignorez ce message.",
  }),
  reset_password: () => ({
    subject: 'Réinitialisation du mot de passe',
    intro:
      'Vous avez demandé à réinitialiser votre mot de passe. Cliquez sur le bouton pour en choisir un nouveau.',
    action: 'Choisir un nouveau mot de passe',
    outro:
      "Ce lien expire dans 1 heure. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.",
  }),
  account_exists: () => ({
    subject: 'Vous avez déjà un compte',
    intro:
      "Quelqu'un a essayé de créer un compte avec cette adresse, mais vous avez déjà un compte.",
    action: 'Mot de passe oublié ?',
    outro: "Si ce n'était pas vous, ignorez ce message.",
  }),
  two_factor_on: () => ({
    subject: 'Validation en deux étapes activée',
    intro:
      "La validation en deux étapes est activée sur votre compte. Un code de votre application d'authentification sera demandé à chaque connexion.",
    action: 'Sécurité du compte',
    outro:
      "Si ce n'est pas vous, changez votre mot de passe tout de suite et contactez l'administrateur.",
  }),
  two_factor_off: () => ({
    subject: 'Validation en deux étapes désactivée',
    intro: 'La validation en deux étapes a été désactivée sur votre compte.',
    action: 'Sécurité du compte',
    outro:
      "Si vous ne l'avez pas demandé, changez votre mot de passe tout de suite et contactez l'administrateur.",
  }),
  teacher_submitted: (v) => ({
    subject:
      v.role === 'director'
        ? 'Nouvelle demande de directeur à examiner'
        : 'Nouvelle demande enseignant à examiner',
    intro:
      v.role === 'director'
        ? `${v.teacherName} a envoyé une demande de compte directeur d'école, avec ses documents.`
        : `${v.teacherName} a envoyé une demande de compte enseignant pour votre école, avec ses documents.`,
    action: 'Examiner la demande',
    outro: "Merci de vérifier les documents avant d'approuver.",
  }),
  teacher_approved: (v) => ({
    subject: 'Votre compte est approuvé',
    intro: `Votre compte ${v.role === 'director' ? 'directeur' : 'enseignant'} a été approuvé. Vous pouvez maintenant utiliser Kids Connect.`,
    action: 'Se connecter',
    outro: 'Bienvenue !',
  }),
  teacher_rejected: (v) => ({
    subject: 'Votre demande a été refusée',
    intro: `Votre demande de compte ${v.role === 'director' ? 'directeur' : 'enseignant'} a été refusée. Motif : ${v.reason ?? ''}`,
    outro:
      v.role === 'director'
        ? "Pour toute question, contactez l'administration de la plateforme."
        : 'Pour toute question, contactez le directeur de votre école.',
  }),
  teacher_changes_requested: (v) => ({
    subject: 'Votre demande doit être complétée',
    intro: `Votre demande doit être corrigée : ${v.reason ?? ''}`,
    action: 'Modifier ma demande',
    outro: 'Connectez-vous, corrigez vos documents puis renvoyez la demande.',
  }),
  notification: (v) => ({
    subject: v.subject ?? '',
    intro: v.intro ?? '',
    action: 'Ouvrir Kids Connect',
    outro:
      'Vous pouvez désactiver ces e-mails dans les réglages des notifications de votre compte.',
  }),
};

const en: Catalog = {
  verify_email: () => ({
    subject: 'Confirm your e-mail address',
    intro: 'Welcome to Kids Connect. Click the button to confirm your e-mail address.',
    action: 'Confirm e-mail',
    outro: "This link expires in 24 hours. If you didn't create an account, ignore this message.",
  }),
  reset_password: () => ({
    subject: 'Reset your password',
    intro: 'You asked to reset your password. Click the button to choose a new one.',
    action: 'Choose a new password',
    outro:
      "This link expires in 1 hour. If you didn't ask for this, ignore this message; your password is unchanged.",
  }),
  account_exists: () => ({
    subject: 'You already have an account',
    intro: 'Someone tried to create a new account with this address, but you already have one.',
    action: 'Forgot your password?',
    outro: "If this wasn't you, ignore this message.",
  }),
  two_factor_on: () => ({
    subject: 'Two-step sign-in turned on',
    intro:
      'Two-step sign-in is now on for your account. You will be asked for a code from your authenticator app each time you sign in.',
    action: 'Account security',
    outro: 'If this was not you, change your password now and contact the administrator.',
  }),
  two_factor_off: () => ({
    subject: 'Two-step sign-in turned off',
    intro: 'Two-step sign-in was turned off for your account.',
    action: 'Account security',
    outro: 'If you did not ask for this, change your password now and contact the administrator.',
  }),
  teacher_submitted: (v) => ({
    subject:
      v.role === 'director'
        ? 'New school director request to review'
        : 'New teacher request to review',
    intro:
      v.role === 'director'
        ? `${v.teacherName} sent a school director account request, with their documents.`
        : `${v.teacherName} sent a teacher account request for your school, with their documents.`,
    action: 'Review the request',
    outro: 'Please check the documents before approving.',
  }),
  teacher_approved: (v) => ({
    subject: 'Your account is approved',
    intro: `Your ${v.role === 'director' ? 'school director' : 'teacher'} account has been approved. You can now use Kids Connect.`,
    action: 'Sign in',
    outro: 'Welcome!',
  }),
  teacher_rejected: (v) => ({
    subject: 'Your request was rejected',
    intro: `Your ${v.role === 'director' ? 'school director' : 'teacher'} account request was rejected. Reason: ${v.reason ?? ''}`,
    outro:
      v.role === 'director'
        ? 'If you have questions, contact the platform administrators.'
        : "If you have questions, contact your school's director.",
  }),
  teacher_changes_requested: (v) => ({
    subject: 'Your request needs changes',
    intro: `Your request needs changes: ${v.reason ?? ''}`,
    action: 'Update my request',
    outro: 'Sign in, fix your documents, then send the request again.',
  }),
  notification: (v) => ({
    subject: v.subject ?? '',
    intro: v.intro ?? '',
    action: 'Open Kids Connect',
    outro: "You can turn these e-mails off in your account's notification settings.",
  }),
};

const CATALOGS: Record<Language, Catalog> = { ar, fr, en };
const GREETING: Record<Language, (n: string) => string> = {
  ar: (n) => `مرحبًا ${n}،`,
  fr: (n) => `Bonjour ${n},`,
  en: (n) => `Hello ${n},`,
};

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

/** Renders a plain-text and an HTML version. Every variable is HTML-escaped. */
export function renderEmail(kind: EmailKind, lang: Language, vars: EmailVars) {
  const copy = CATALOGS[lang][kind](vars);
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const greeting = GREETING[lang](vars.name);
  const text = [
    greeting,
    '',
    copy.intro,
    vars.link && copy.action ? `\n${copy.action}: ${vars.link}` : '',
    '',
    copy.outro,
    '',
    'Kids Connect',
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n');
  const button =
    vars.link && copy.action
      ? `<p style="margin:24px 0"><a href="${escapeHtml(vars.link)}" style="background:#1d4ed8;color:#fff;padding:12px 20px;border-radius:12px;text-decoration:none;font-weight:bold">${escapeHtml(copy.action)}</a></p>`
      : '';
  const html = `<!doctype html><html lang="${lang}" dir="${dir}"><body style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px"><div style="max-width:520px;margin:auto;background:#fff;border-radius:16px;padding:24px;color:#1e293b"><p style="font-size:20px;font-weight:bold;color:#1d4ed8">Kids Connect</p><p>${escapeHtml(greeting)}</p><p>${escapeHtml(copy.intro)}</p>${button}<p style="color:#64748b;font-size:14px">${escapeHtml(copy.outro)}</p></div></body></html>`;
  return { subject: copy.subject, text, html };
}
