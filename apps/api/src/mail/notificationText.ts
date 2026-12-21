import type { Language, NotificationParams, NotificationType } from '@kc/shared';

/**
 * E-mail wording of notifications. The web app has its own copy of these
 * strings in its translation files.
 */
type Text = (p: NotificationParams) => { subject: string; intro: string };

const q = (s?: string) => `«${s ?? ''}»`;

const ar: Record<NotificationType, Text> = {
  course_published: (p) => ({
    subject: `درس جديد: ${p.title}`,
    intro: `نشر ${p.teacherName ?? 'المعلّم'} الدرس ${q(p.title)}.`,
  }),
  assignment_published: (p) => ({
    subject: `نشاط جديد: ${p.title}`,
    intro: p.childName
      ? `نشاط جديد لـ ${p.childName}: ${q(p.title)}.`
      : `لديك نشاط جديد: ${q(p.title)}.`,
  }),
  result_published: (p) => ({
    subject: `النتيجة متوفّرة: ${p.title}`,
    intro: p.childName
      ? `نتيجة ${p.childName} في ${q(p.title)} متوفّرة.`
      : `نتيجتك في ${q(p.title)} متوفّرة.`,
  }),
  announcement: (p) => ({
    subject: `إعلان: ${p.title}`,
    intro: `إعلان جديد من ${p.teacherName ?? 'المعلّم'} (${p.className ?? ''}): ${q(p.title)}.`,
  }),
  absence: (p) => ({
    subject: p.status === 'late' ? `تأخّر ${p.childName}` : `غياب ${p.childName}`,
    intro: `تمّ تسجيل ${p.childName} ${p.status === 'late' ? 'متأخّرًا' : 'غائبًا'} يوم ${p.date} في ${p.className}.`,
  }),
  join_request: (p) => ({
    subject: `طلب انضمام إلى ${p.className}`,
    intro: `يريد ${p.studentName} الانضمام إلى القسم ${q(p.className)}.`,
  }),
  join_decided: (p) => ({
    subject: p.accepted ? `تمّ قبولك في ${p.className}` : `لم يُقبل طلبك`,
    intro: p.accepted
      ? `تمّ قبول طلبك للانضمام إلى ${q(p.className)}.`
      : `لم يُقبل طلبك للانضمام إلى ${q(p.className)}.`,
  }),
  submission_to_grade: (p) => ({
    subject: `عمل للتصحيح: ${p.title}`,
    intro: `أرسل ${p.studentName} إجابات ${q(p.title)} تحتاج إلى تصحيحك.`,
  }),
  teacher_application: (p) => ({
    subject: 'طلب معلّم جديد',
    intro: `أرسل ${p.teacherName} طلب حساب معلّم.`,
  }),
  director_application: (p) => ({
    subject: 'طلب مدير مدرسة جديد',
    intro: `أرسل ${p.teacherName} طلب حساب مدير مدرسة.`,
  }),
  message: (p) => ({
    subject: `رسالة جديدة من ${p.senderName}`,
    intro: `أرسل لك ${p.senderName} رسالة بخصوص ${p.childName}. ادخل إلى Kids Connect لقراءتها.`,
  }),
  post_pending: (p) => ({
    subject: `منشور ينتظر موافقتك: ${p.title}`,
    intro: `كتب ${p.studentName} منشورًا في ${q(p.title)} ينتظر موافقتك.`,
  }),
  post_decided: (p) => ({
    subject: p.accepted ? 'تمّ نشر منشورك' : 'لم يُنشر منشورك',
    intro: p.accepted
      ? `وافق المعلّم على منشورك في ${q(p.title)}.`
      : `لم يوافق المعلّم على منشورك في ${q(p.title)}.`,
  }),
  home_comment: (p) => ({
    subject: `تعليق جديد على منشورك`,
    intro: `علّق ${p.senderName} على منشورك في ${q(p.title)}.`,
  }),
  badge_earned: (p) => ({
    subject: 'شارة جديدة!',
    intro: p.childName ? `حصل ${p.childName} على شارة جديدة.` : 'حصلت على شارة جديدة. أحسنت!',
  }),
  assignment_due_soon: (p) => ({
    subject: `تذكير: ${p.title}`,
    intro: p.childName
      ? `لم يسلّم ${p.childName} بعدُ ${q(p.title)}، وآخر أجل ${p.date}.`
      : `لم تسلّم بعدُ ${q(p.title)}، وآخر أجل ${p.date}.`,
  }),
  assignment_missed: (p) => ({
    subject: `فات الأجل: ${p.title}`,
    intro: p.childName
      ? `انتهى أجل ${q(p.title)} ولم يسلّمه ${p.childName}.`
      : `انتهى أجل ${q(p.title)} ولم تسلّمه.`,
  }),
  classes_received: (p) => ({
    subject: 'أقسام جديدة في حسابك',
    intro: `أُسندت إليك أقسام ${p.teacherName ?? 'زميلك'}: ${p.title ?? ''}. تجد فيها التلاميذ والدروس والتمارين.`,
  }),
};

const fr: Record<NotificationType, Text> = {
  course_published: (p) => ({
    subject: `Nouveau cours : ${p.title}`,
    intro: `${p.teacherName ?? "L'enseignant"} a publié le cours ${q(p.title)}.`,
  }),
  assignment_published: (p) => ({
    subject: `Nouveau devoir : ${p.title}`,
    intro: p.childName
      ? `Nouveau devoir pour ${p.childName} : ${q(p.title)}.`
      : `Vous avez un nouveau devoir : ${q(p.title)}.`,
  }),
  result_published: (p) => ({
    subject: `Résultat disponible : ${p.title}`,
    intro: p.childName
      ? `Le résultat de ${p.childName} pour ${q(p.title)} est disponible.`
      : `Votre résultat pour ${q(p.title)} est disponible.`,
  }),
  announcement: (p) => ({
    subject: `Annonce : ${p.title}`,
    intro: `Nouvelle annonce de ${p.teacherName ?? "l'enseignant"} (${p.className ?? ''}) : ${q(p.title)}.`,
  }),
  absence: (p) => ({
    subject: p.status === 'late' ? `Retard de ${p.childName}` : `Absence de ${p.childName}`,
    intro: `${p.childName} a été noté(e) ${p.status === 'late' ? 'en retard' : 'absent(e)'} le ${p.date} en ${p.className}.`,
  }),
  join_request: (p) => ({
    subject: `Demande pour rejoindre ${p.className}`,
    intro: `${p.studentName} demande à rejoindre la classe ${q(p.className)}.`,
  }),
  join_decided: (p) => ({
    subject: p.accepted ? `Bienvenue en ${p.className}` : 'Demande refusée',
    intro: p.accepted
      ? `Votre demande pour rejoindre ${q(p.className)} a été acceptée.`
      : `Votre demande pour rejoindre ${q(p.className)} a été refusée.`,
  }),
  submission_to_grade: (p) => ({
    subject: `À corriger : ${p.title}`,
    intro: `${p.studentName} a rendu ${q(p.title)}, qui attend votre correction.`,
  }),
  teacher_application: (p) => ({
    subject: 'Nouvelle demande enseignant',
    intro: `${p.teacherName} a envoyé une demande de compte enseignant.`,
  }),
  director_application: (p) => ({
    subject: 'Nouvelle demande de directeur',
    intro: `${p.teacherName} a envoyé une demande de compte directeur d'école.`,
  }),
  message: (p) => ({
    subject: `Nouveau message de ${p.senderName}`,
    intro: `${p.senderName} vous a écrit au sujet de ${p.childName}. Connectez-vous à Kids Connect pour le lire.`,
  }),
  post_pending: (p) => ({
    subject: `Publication à valider : ${p.title}`,
    intro: `${p.studentName} a publié dans ${q(p.title)} ; la publication attend votre accord.`,
  }),
  post_decided: (p) => ({
    subject: p.accepted
      ? 'Votre publication est en ligne'
      : 'Votre publication n’a pas été acceptée',
    intro: p.accepted
      ? `L’enseignant a accepté votre publication dans ${q(p.title)}.`
      : `L’enseignant n’a pas accepté votre publication dans ${q(p.title)}.`,
  }),
  home_comment: (p) => ({
    subject: 'Nouveau commentaire sur votre publication',
    intro: `${p.senderName} a commenté votre publication dans ${q(p.title)}.`,
  }),
  badge_earned: (p) => ({
    subject: 'Nouveau badge !',
    intro: p.childName
      ? `${p.childName} a gagné un nouveau badge.`
      : 'Tu as gagné un nouveau badge. Bravo !',
  }),
  assignment_due_soon: (p) => ({
    subject: `Rappel : ${p.title}`,
    intro: p.childName
      ? `${p.childName} n'a pas encore rendu ${q(p.title)}, à rendre avant le ${p.date}.`
      : `Tu n'as pas encore rendu ${q(p.title)}, à rendre avant le ${p.date}.`,
  }),
  assignment_missed: (p) => ({
    subject: `Délai dépassé : ${p.title}`,
    intro: p.childName
      ? `Le délai de ${q(p.title)} est passé et ${p.childName} ne l'a pas rendu.`
      : `Le délai de ${q(p.title)} est passé et tu ne l'as pas rendu.`,
  }),
  classes_received: (p) => ({
    subject: 'Nouvelles classes dans votre compte',
    intro: `Les classes de ${p.teacherName ?? 'votre collègue'} vous ont été confiées : ${p.title ?? ''}. Vous y trouverez les élèves, les cours et les devoirs.`,
  }),
};

const en: Record<NotificationType, Text> = {
  course_published: (p) => ({
    subject: `New course: ${p.title}`,
    intro: `${p.teacherName ?? 'Your teacher'} published the course ${q(p.title)}.`,
  }),
  assignment_published: (p) => ({
    subject: `New assignment: ${p.title}`,
    intro: p.childName
      ? `New assignment for ${p.childName}: ${q(p.title)}.`
      : `You have a new assignment: ${q(p.title)}.`,
  }),
  result_published: (p) => ({
    subject: `Result ready: ${p.title}`,
    intro: p.childName
      ? `${p.childName}'s result for ${q(p.title)} is ready.`
      : `Your result for ${q(p.title)} is ready.`,
  }),
  announcement: (p) => ({
    subject: `Announcement: ${p.title}`,
    intro: `New announcement from ${p.teacherName ?? 'the teacher'} (${p.className ?? ''}): ${q(p.title)}.`,
  }),
  absence: (p) => ({
    subject: p.status === 'late' ? `${p.childName} was late` : `${p.childName} was absent`,
    intro: `${p.childName} was marked ${p.status === 'late' ? 'late' : 'absent'} on ${p.date} in ${p.className}.`,
  }),
  join_request: (p) => ({
    subject: `Request to join ${p.className}`,
    intro: `${p.studentName} asks to join the class ${q(p.className)}.`,
  }),
  join_decided: (p) => ({
    subject: p.accepted ? `Welcome to ${p.className}` : 'Request declined',
    intro: p.accepted
      ? `Your request to join ${q(p.className)} was accepted.`
      : `Your request to join ${q(p.className)} was declined.`,
  }),
  submission_to_grade: (p) => ({
    subject: `To mark: ${p.title}`,
    intro: `${p.studentName} handed in ${q(p.title)}, which needs your marking.`,
  }),
  teacher_application: (p) => ({
    subject: 'New teacher application',
    intro: `${p.teacherName} sent a teacher account application.`,
  }),
  director_application: (p) => ({
    subject: 'New school director application',
    intro: `${p.teacherName} sent a school director account request.`,
  }),
  message: (p) => ({
    subject: `New message from ${p.senderName}`,
    intro: `${p.senderName} wrote to you about ${p.childName}. Sign in to Kids Connect to read it.`,
  }),
  post_pending: (p) => ({
    subject: `Post waiting for approval: ${p.title}`,
    intro: `${p.studentName} posted in ${q(p.title)}; the post is waiting for your approval.`,
  }),
  post_decided: (p) => ({
    subject: p.accepted ? 'Your post is live' : 'Your post was not accepted',
    intro: p.accepted
      ? `Your teacher approved your post in ${q(p.title)}.`
      : `Your teacher did not approve your post in ${q(p.title)}.`,
  }),
  home_comment: (p) => ({
    subject: 'New comment on your post',
    intro: `${p.senderName} commented on your post in ${q(p.title)}.`,
  }),
  badge_earned: (p) => ({
    subject: 'New badge!',
    intro: p.childName
      ? `${p.childName} earned a new badge.`
      : 'You earned a new badge. Well done!',
  }),
  assignment_due_soon: (p) => ({
    subject: `Reminder: ${p.title}`,
    intro: p.childName
      ? `${p.childName} has not handed in ${q(p.title)} yet. It is due ${p.date}.`
      : `You have not handed in ${q(p.title)} yet. It is due ${p.date}.`,
  }),
  assignment_missed: (p) => ({
    subject: `Missed: ${p.title}`,
    intro: p.childName
      ? `The deadline for ${q(p.title)} has passed and ${p.childName} did not hand it in.`
      : `The deadline for ${q(p.title)} has passed and you did not hand it in.`,
  }),
  classes_received: (p) => ({
    subject: 'New classes in your account',
    intro: `${p.teacherName ?? 'A colleague'}’s classes were handed over to you: ${p.title ?? ''}. Their pupils, courses and assignments are now yours.`,
  }),
};

const TEXTS: Record<Language, Record<NotificationType, Text>> = { ar, fr, en };

/** Subject and first line of a notification e-mail. Line breaks are removed. */
export function notificationText(type: NotificationType, lang: Language, p: NotificationParams) {
  const t = TEXTS[lang][type](p);
  const flat = (s: string) => s.replace(/[\r\n]+/g, ' ').slice(0, 300);
  return { subject: flat(t.subject), intro: flat(t.intro) };
}
