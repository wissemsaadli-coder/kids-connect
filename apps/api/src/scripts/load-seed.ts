import type { Types } from 'mongoose';
import { connectDb, disconnectDb } from '../db/connect.js';
import { isProd } from '../config/env.js';
import { hashPassword } from '../lib/password.js';
import { logger } from '../lib/logger.js';
import { ClassMemberModel, ClassModel } from '../models/class.model.js';
import { CourseModel, LessonModel } from '../models/course.model.js';
import { HomeModel, PostModel } from '../models/home.model.js';
import { SchoolModel } from '../models/school.model.js';
import { UserModel } from '../models/user.model.js';
import { ensureReferenceData } from '../services/reference.service.js';

/**
 * Fills a throw-away database with a year-one sized platform for load tests
 * (see load/README.md): LOAD_SCHOOLS schools (default 10), each with 4
 * teachers, 2 classes per teacher and 25 students per class, one published
 * course per class and a class wall with 20 posts per teacher.
 *
 * Students are named load.s<n> and share the password in LOAD_PASSWORD.
 * Refuses to run in production or on a database that already has users
 * other than load-test ones.
 */
const SCHOOLS = Number(process.env.LOAD_SCHOOLS ?? 10);
const TEACHERS_PER_SCHOOL = 4;
const CLASSES_PER_TEACHER = 2;
const STUDENTS_PER_CLASS = 25;
const PASSWORD = process.env.LOAD_PASSWORD ?? 'Load-Test-Password-2026';

async function run() {
  if (isProd) throw new Error('Refusing to create load-test data in production');
  if (!Number.isInteger(SCHOOLS) || SCHOOLS < 1 || SCHOOLS > 200) {
    throw new Error('LOAD_SCHOOLS must be a whole number from 1 to 200');
  }
  await connectDb();
  await ensureReferenceData();
  const others = await UserModel.countDocuments({
    role: { $ne: 'admin' },
    $nor: [{ username: /^load\.s\d+$/ }, { email: /@load\.test$/ }],
  });
  if (others > 0) {
    throw new Error('This database has real or demo users: use an empty database for load tests');
  }
  if (await UserModel.exists({ username: 'load.s1' })) {
    logger.info('load-test data already present');
    await disconnectDb();
    return;
  }

  const passwordHash = await hashPassword(PASSWORD);
  const now = new Date();
  let studentNo = 0;
  for (let s = 1; s <= SCHOOLS; s++) {
    const school = await SchoolModel.create({
      name: `Load test school ${s}`,
      type: 'public',
      governorate: 'TUN',
      delegation: 'Bab Bhar',
      code: `LOAD-${String(s).padStart(3, '0')}`,
    });
    for (let t = 1; t <= TEACHERS_PER_SCHOOL; t++) {
      const teacher = await UserModel.create({
        role: 'teacher',
        status: 'active',
        firstName: 'Teacher',
        lastName: `${s}-${t}`,
        email: `teacher${s}-${t}@load.test`,
        emailVerifiedAt: now,
        passwordHash,
        teacherProfile: {
          school: school._id,
          grades: [3],
          subjects: ['arabic', 'mathematics'],
          applicationStatus: 'decided',
        },
      });
      const classIds: Types.ObjectId[] = [];
      const studentIds: Types.ObjectId[] = [];
      for (let c = 1; c <= CLASSES_PER_TEACHER; c++) {
        const cls = await ClassModel.create({
          teacher: teacher._id,
          school: school._id,
          name: `3rd grade ${t}${String.fromCharCode(64 + c)}`,
          grade: 3,
          subjects: ['mathematics'],
          schoolYear: '2026-2027',
          visibility: 'private',
          joinMode: 'request',
        });
        classIds.push(cls._id);
        const students = await UserModel.insertMany(
          Array.from({ length: STUDENTS_PER_CLASS }, () => {
            studentNo += 1;
            return {
              role: 'student',
              status: 'active',
              firstName: 'Student',
              lastName: String(studentNo),
              username: `load.s${studentNo}`,
              passwordHash,
              studentProfile: { grade: 3 },
            };
          }),
        );
        studentIds.push(...students.map((u) => u._id));
        await ClassMemberModel.insertMany(
          students.map((u) => ({
            class: cls._id,
            student: u._id,
            addedBy: teacher._id,
            via: 'teacher',
          })),
        );
        const course = await CourseModel.create({
          teacher: teacher._id,
          school: school._id,
          title: `Mathematics ${t}${c}`,
          subject: 'mathematics',
          grade: 3,
          classes: [cls._id],
          status: 'published',
          publishedAt: now,
          notifiedAt: now,
        });
        const lessons = await LessonModel.insertMany(
          [1, 2, 3].map((n) => ({
            course: course._id,
            title: `Lesson ${n}`,
            blocks: [{ type: 'text', text: 'Count from 1 to 100 in steps of ten.' }],
          })),
        );
        course.chapters.push({ title: 'Chapter 1', lessons: lessons.map((l) => l._id) });
        await course.save();
      }
      const home = await HomeModel.create({
        teacher: teacher._id,
        school: school._id,
        name: `Class wall ${s}-${t}`,
        classes: classIds,
      });
      await PostModel.insertMany(
        Array.from({ length: 20 }, (_, i) => ({
          home: home._id,
          author: i % 2 ? teacher._id : studentIds[i % studentIds.length],
          text: `Post ${i + 1}: today we learned something new.`,
          status: 'approved',
        })),
      );
    }
  }
  logger.info({ schools: SCHOOLS, students: studentNo }, 'load-test data ready');
  await disconnectDb();
}

run().catch(async (err) => {
  logger.fatal({ err }, 'load seed failed');
  await disconnectDb().catch(() => undefined);
  process.exit(1);
});
