import { connectDb, disconnectDb } from '../db/connect.js';
import { isProd } from '../config/env.js';
import { hashPassword } from '../lib/password.js';
import { logger } from '../lib/logger.js';
import { SchoolModel } from '../models/school.model.js';
import { UserModel } from '../models/user.model.js';
import { ensureReferenceData } from '../services/reference.service.js';
import { runMigrations } from '../services/migrations.js';
import { ClassMemberModel, ClassModel } from '../models/class.model.js';
import { ParentLinkModel } from '../models/parentLink.model.js';
import { currentSchoolYear, passwordSchema, type Role } from '@kc/shared';

/**
 * Idempotent seed: reference data, the first admin, and (outside
 * production, when SEED_DEMO=true) one demo account per role.
 */
async function seed() {
  await connectDb();
  await ensureReferenceData();
  await runMigrations();

  const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    logger.warn('SEED_ADMIN_EMAIL or SEED_ADMIN_PASSWORD not set: no admin account created');
  } else {
    const check = passwordSchema.safeParse(password);
    if (!check.success) {
      throw new Error(
        'SEED_ADMIN_PASSWORD is too weak: use at least 10 characters, not a common password ' +
          '(a short sentence works well, for example "Sfax-School-Admin-2026").',
      );
    }
    const exists = await UserModel.exists({ email });
    if (!exists) {
      await UserModel.create({
        role: 'admin',
        status: 'active',
        firstName: 'Platform',
        lastName: 'Admin',
        email,
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        emailVerifiedAt: new Date(),
      });
      logger.info({ email }, 'admin created');
    }
  }

  if (process.env.SEED_DEMO === 'true') {
    if (isProd) throw new Error('Refusing to seed demo accounts in production');
    const school =
      (await SchoolModel.findOne({ code: 'DEMO-001' })) ??
      (await SchoolModel.create({
        name: 'École primaire Demo',
        nameAr: 'المدرسة الابتدائية التجريبية',
        type: 'public',
        governorate: 'TUN',
        delegation: 'Bab Bhar',
        code: 'DEMO-001',
      }));
    const demoHash = await hashPassword('KidsConnect#2026');
    const demo: Array<Record<string, unknown> & { role: Role; email?: string; username?: string }> =
      [
        { role: 'director', email: 'director@demo.tn', directorProfile: { school: school._id } },
        {
          role: 'teacher',
          email: 'teacher@demo.tn',
          teacherProfile: {
            school: school._id,
            grades: [3, 4],
            subjects: ['arabic', 'mathematics'],
            applicationStatus: 'decided',
          },
        },
        {
          role: 'teacher',
          email: 'pending.teacher@demo.tn',
          status: 'pending',
          teacherProfile: {
            school: school._id,
            grades: [5],
            subjects: ['french', 'english'],
            applicationStatus: 'submitted',
            submittedAt: new Date(),
          },
        },
        { role: 'parent', email: 'parent@demo.tn' },
        { role: 'student', username: 'student.demo', studentProfile: { grade: 3 } },
      ];
    for (const d of demo) {
      const filter = d.email ? { email: d.email } : { username: d.username };
      if (await UserModel.exists(filter)) continue;
      await UserModel.create({
        status: 'active',
        firstName: 'Demo',
        lastName: d.role,
        passwordHash: demoHash,
        emailVerifiedAt: d.email ? new Date() : undefined,
        ...d,
      });
    }
    // A demo class, so messages, gradebook and Homes can be tried at once:
    // student.demo is in it and parent@demo.tn is linked to that student.
    const [teacher, parent, student] = await Promise.all([
      UserModel.findOne({ email: 'teacher@demo.tn' }).select('_id'),
      UserModel.findOne({ email: 'parent@demo.tn' }).select('_id'),
      UserModel.findOne({ username: 'student.demo' }).select('_id'),
    ]);
    if (teacher && parent && student) {
      const cls =
        (await ClassModel.findOne({ teacher: teacher._id, name: 'Demo class 3A' })) ??
        (await ClassModel.create({
          teacher: teacher._id,
          school: school._id,
          name: 'Demo class 3A',
          grade: 3,
          subjects: ['arabic', 'mathematics'],
          schoolYear: currentSchoolYear(),
          visibility: 'private',
          joinMode: 'request',
        }));
      await ClassMemberModel.updateOne(
        { class: cls._id, student: student._id },
        { $setOnInsert: { addedBy: teacher._id, via: 'teacher' } },
        { upsert: true },
      );
      await ParentLinkModel.updateOne(
        { parent: parent._id, student: student._id },
        { $setOnInsert: { via: 'created' } },
        { upsert: true },
      );
    }
    logger.info('demo accounts ready (password: KidsConnect#2026)');
  }
  await disconnectDb();
}

seed().catch(async (err) => {
  logger.fatal({ err }, 'seed failed');
  await disconnectDb().catch(() => undefined);
  process.exit(1);
});
