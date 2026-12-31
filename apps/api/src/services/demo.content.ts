import type { LessonBlock, QuestionInput } from '@kc/shared';

/** Fictional content of the public demo. Names are invented; any resemblance is a coincidence. */

type Block = Extract<LessonBlock, { type: 'heading' | 'text' }>;
export interface DemoCourse {
  key: string;
  title: string;
  description: string;
  subject: string;
  chapters: { title: string; lessons: { title: string; blocks: Block[] }[] }[];
}

const h = (text: string): Block => ({ type: 'heading', text });
const p = (text: string): Block => ({ type: 'text', text });

/** First names and family names of the pupils of 3A, 3B and 5A. */
export const PUPILS = {
  '3A': [
    'Yassine Ben Salah',
    'Eya Mansouri',
    'Aziz Hammami',
    'Nour Chebbi',
    'Rayen Khelifi',
    'Lina Bouazizi',
    'Omar Mejri',
    'Sarra Dridi',
    'Adam Ferchichi',
    'Malek Sassi',
    'Ines Romdhane',
    'Youssef Ayadi',
  ],
  '3B': [
    'Chahd Maalej',
    'Iyed Nasri',
    'Farah Guesmi',
    'Anas Baccouche',
    'Yasmine Tlili',
    'Skander Jaziri',
    'Meriem Oueslati',
    'Hedi Kacem',
  ],
  '5A': [
    'Amira Ben Salah',
    'Ahmed Saidi',
    'Rania Belhadj',
    'Fares Lahmar',
    'Salma Karoui',
    'Taha Zidi',
    'Molka Hamdi',
    'Selim Fourati',
  ],
} as const;

export const COURSES: Record<'maths' | 'arabic' | 'french', DemoCourse> = {
  maths: {
    key: 'maths',
    title: 'الضرب والقسمة',
    description: 'نتعلّم جدول الضرب خطوة بخطوة، ثم نكتشف القسمة.',
    subject: 'mathematics',
    chapters: [
      {
        title: 'الضرب',
        lessons: [
          {
            title: 'ما هو الضرب؟',
            blocks: [
              h('الضرب جمع متكرّر'),
              p('عندي 3 سلال، وفي كلّ سلّة 4 برتقالات.\n4 + 4 + 4 = 12\nنكتب: 3 × 4 = 12'),
              h('تذكّر'),
              p('ترتيب العددين لا يغيّر النتيجة: 3 × 4 = 4 × 3'),
            ],
          },
          {
            title: 'جدول الضرب في 5',
            blocks: [
              h('العدّ خمسة خمسة'),
              p('5، 10، 15، 20، 25، 30، 35، 40، 45، 50'),
              p('كلّ نتائج جدول 5 تنتهي بالرقم 0 أو بالرقم 5.'),
            ],
          },
          {
            title: 'جدول الضرب في 10',
            blocks: [h('قاعدة سهلة'), p('لنضرب عددا في 10 نضيف صفرا على يمينه: 7 × 10 = 70')],
          },
        ],
      },
      {
        title: 'القسمة',
        lessons: [
          {
            title: 'نتقاسم بالتساوي',
            blocks: [
              h('القسمة هي التوزيع بالتساوي'),
              p('وزّعت الأم 12 حبّة تمر على 4 أطفال. لكلّ طفل 3 حبّات.\n12 ÷ 4 = 3'),
            ],
          },
        ],
      },
    ],
  },
  arabic: {
    key: 'arabic',
    title: 'الجملة الفعلية',
    description: 'نتعرّف على الفعل والفاعل من خلال نصوص قصيرة.',
    subject: 'arabic',
    chapters: [
      {
        title: 'عناصر الجملة',
        lessons: [
          {
            title: 'الفعل والفاعل',
            blocks: [
              h('الجملة الفعلية تبدأ بفعل'),
              p('كتبَ التلميذُ الدرسَ.\nالفعل: كتبَ\nالفاعل: التلميذُ'),
            ],
          },
          {
            title: 'نقرأ: في الحديقة',
            blocks: [
              h('في الحديقة'),
              p('ذهبت سلمى مع أبيها إلى الحديقة. رأت أزهارا جميلة وسمعت زقزقة العصافير.'),
              h('أبحث في النصّ'),
              p('استخرج من النصّ فعلين، ثم بيّن الفاعل في كلّ جملة.'),
            ],
          },
        ],
      },
    ],
  },
  french: {
    key: 'french',
    title: 'Les animaux de la ferme',
    description: 'Vocabulaire, lecture et petites phrases autour des animaux.',
    subject: 'french',
    chapters: [
      {
        title: 'Le vocabulaire',
        lessons: [
          {
            title: 'Qui vit à la ferme ?',
            blocks: [
              h('Les animaux'),
              p('la vache, le mouton, la poule, le cheval, le lapin, la chèvre'),
              h('À retenir'),
              p('On dit « le » pour un nom masculin et « la » pour un nom féminin.'),
            ],
          },
          {
            title: 'Que mangent-ils ?',
            blocks: [
              h('Je lis'),
              p(
                'La vache mange de l’herbe. La poule mange des graines. Le lapin adore les carottes.',
              ),
            ],
          },
        ],
      },
      {
        title: 'La grammaire',
        lessons: [
          {
            title: 'Le singulier et le pluriel',
            blocks: [
              h('Un ou plusieurs ?'),
              p('un mouton → des moutons\nune poule → des poules\nun cheval → des chevaux'),
            ],
          },
        ],
      },
    ],
  },
};

const opt = (...texts: string[]) => texts.map((text, i) => ({ id: `o${i + 1}`, text }));

export const QUESTIONS = {
  tables: [
    {
      id: 'q1',
      type: 'single',
      prompt: 'ما هي نتيجة 6 × 5 ؟',
      points: 2,
      options: opt('25', '30', '35'),
      correct: 'o2',
    },
    { id: 'q2', type: 'numeric', prompt: 'احسب: 7 × 10', points: 2, answer: 70 },
    { id: 'q3', type: 'truefalse', prompt: '4 × 3 = 3 × 4', points: 2, correct: true },
    {
      id: 'q4',
      type: 'matching',
      prompt: 'اربط كلّ عملية بنتيجتها.',
      points: 4,
      pairs: [
        { id: 'p1', left: '2 × 8', right: '16' },
        { id: 'p2', left: '5 × 5', right: '25' },
        { id: 'p3', left: '3 × 9', right: '27' },
        { id: 'p4', left: '4 × 10', right: '40' },
      ],
    },
  ],
  verbs: [
    {
      id: 'q1',
      type: 'classification',
      prompt: 'صنّف الكلمات.',
      points: 4,
      categories: [
        { id: 'c1', text: 'فعل' },
        { id: 'c2', text: 'اسم' },
      ],
      items: [
        { id: 'i1', text: 'كتبَ', category: 'c1' },
        { id: 'i2', text: 'مدرسة', category: 'c2' },
        { id: 'i3', text: 'لعبَ', category: 'c1' },
        { id: 'i4', text: 'كتاب', category: 'c2' },
      ],
    },
    {
      id: 'q2',
      type: 'single',
      prompt: 'ما هو الفاعل في الجملة: «أكلَ الطفلُ التفّاحةَ» ؟',
      points: 3,
      options: opt('أكلَ', 'الطفلُ', 'التفّاحةَ'),
      correct: 'o2',
    },
    {
      id: 'q3',
      type: 'truefalse',
      prompt: 'الجملة الفعلية تبدأ بفعل.',
      points: 3,
      correct: true,
    },
  ],
  division: [
    {
      id: 'q1',
      type: 'numeric',
      prompt: 'وزّعنا 20 قلما على 4 تلاميذ بالتساوي. كم قلما لكلّ تلميذ؟',
      points: 3,
      answer: 5,
    },
    {
      id: 'q2',
      type: 'blanks',
      prompt: 'أكمل الفراغات.',
      points: 3,
      text: '12 ÷ 3 = [[4]] ، 18 ÷ 2 = [[9]] ، 30 ÷ 5 = [[6]]',
    },
    {
      id: 'q3',
      type: 'ordering',
      prompt: 'رتّب النتائج من الأصغر إلى الأكبر.',
      points: 4,
      items: opt('10 ÷ 5', '9 ÷ 3', '20 ÷ 4', '16 ÷ 2'),
    },
  ],
  writing: [
    {
      id: 'q1',
      type: 'long',
      prompt: 'صف مدرستك في ثلاث جمل. استعمل جملا فعلية.',
      points: 10,
    },
  ],
  animals: [
    {
      id: 'q1',
      type: 'single',
      prompt: 'Quel animal donne du lait ?',
      points: 2,
      options: opt('La poule', 'La vache', 'Le lapin'),
      correct: 'o2',
    },
    {
      id: 'q2',
      type: 'blanks',
      prompt: 'Complète avec le bon mot.',
      points: 4,
      text: 'La poule mange des [[graines]]. Le lapin adore les [[carottes]].',
      mode: 'bank',
      distractors: ['nuages'],
    },
    {
      id: 'q3',
      type: 'short',
      prompt: 'Écris le pluriel de « cheval ».',
      points: 2,
      accepted: ['chevaux', 'des chevaux', 'les chevaux'],
    },
    {
      id: 'q4',
      type: 'truefalse',
      prompt: '« Mouton » est un nom masculin.',
      points: 2,
      correct: true,
    },
  ],
  plural: [
    {
      id: 'q1',
      type: 'matching',
      prompt: 'Relie le singulier au pluriel.',
      points: 6,
      pairs: [
        { id: 'p1', left: 'un mouton', right: 'des moutons' },
        { id: 'p2', left: 'un journal', right: 'des journaux' },
        { id: 'p3', left: 'une poule', right: 'des poules' },
      ],
    },
    {
      id: 'q2',
      type: 'single',
      prompt: 'Choisis la phrase correcte.',
      points: 4,
      options: opt('Les chevals courent.', 'Les chevaux courent.', 'Les chevaux court.'),
      correct: 'o2',
    },
  ],
} satisfies Record<string, QuestionInput[]>;

/** Answers to the writing homework that wait for the teacher's mark. */
export const WRITINGS = [
  'تقع مدرستي قرب بيتنا. تحيط بها أشجار عالية. ألعب مع أصدقائي في الساحة.',
  'أحبّ مدرستي كثيرا. تعلّمنا المعلّمة القراءة والحساب.',
  'يدخل التلاميذ إلى القسم في الصباح. تشرح المعلّمة الدرس. نكتب على كرّاساتنا.',
  'مدرستي كبيرة وجميلة. فيها مكتبة وملعب.',
  'تفتح المدرسة أبوابها كلّ صباح. يرنّ الجرس فندخل إلى القسم.',
];
