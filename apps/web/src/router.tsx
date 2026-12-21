import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter } from 'react-router';
import { GuestOnly, RequireAuth } from './auth/guards';
import { PageLoader } from './components/ui';
import { AppLayout } from './layouts/AppLayout';
import { PublicLayout } from './layouts/PublicLayout';

// Route-level code splitting keeps the first load small on slow mobile networks.
const Landing = lazy(() => import('./pages/Landing'));
const Login = lazy(() => import('./pages/Login'));
const RegisterParent = lazy(() => import('./pages/RegisterParent'));
const RegisterTeacher = lazy(() => import('./pages/RegisterTeacher'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Profile = lazy(() => import('./pages/Profile'));
const Schools = lazy(() => import('./pages/admin/Schools'));
const Settings = lazy(() => import('./pages/admin/Settings'));
const Users = lazy(() => import('./pages/admin/Users'));
const Security = lazy(() => import('./pages/Security'));
const TeacherReview = lazy(() => import('./pages/director/TeacherReview'));
const SchoolPage = lazy(() => import('./pages/school/SchoolOverview'));
const Progress = lazy(() => import('./pages/progress/Progress'));
const TeacherProfile = lazy(() => import('./pages/teacher/TeacherProfile'));
const Audit = lazy(() => import('./pages/admin/Audit'));
const Subjects = lazy(() => import('./pages/admin/Subjects'));
const Content = lazy(() => import('./pages/admin/Content'));
const NotFound = lazy(() => import('./pages/NotFound'));
const VerifyEmail = lazy(() => import('./pages/auth/VerifyEmail'));
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'));
const Application = lazy(() => import('./pages/teacher/Application'));
const Classes = lazy(() => import('./pages/classes/Classes'));
const ClassDetail = lazy(() => import('./pages/classes/ClassDetail'));
const Discover = lazy(() => import('./pages/classes/Discover'));
const Children = lazy(() => import('./pages/children/Children'));
const ChildDetail = lazy(() => import('./pages/children/ChildDetail'));
const Courses = lazy(() => import('./pages/courses/Courses'));
const CourseDetail = lazy(() => import('./pages/courses/CourseDetail'));
const LessonView = lazy(() => import('./pages/courses/LessonView'));
const LessonEditor = lazy(() => import('./pages/courses/LessonEditor'));
const Assignments = lazy(() => import('./pages/assignments/Assignments'));
const AssignmentDetail = lazy(() => import('./pages/assignments/AssignmentDetail'));
const QuestionEditor = lazy(() => import('./pages/assignments/QuestionEditor'));
const Attempt = lazy(() => import('./pages/assignments/Attempt'));
const Gradebook = lazy(() => import('./pages/gradebook/Gradebook'));
const Notifications = lazy(() => import('./pages/notifications/Notifications'));
const Announcements = lazy(() => import('./pages/notifications/Announcements'));
const Messages = lazy(() => import('./pages/messages/Messages'));
const Homes = lazy(() => import('./pages/homes/Homes'));
const HomeWall = lazy(() => import('./pages/homes/HomeWall'));
const Rewards = lazy(() => import('./pages/rewards/Rewards'));

const s = (node: ReactNode) => <Suspense fallback={<PageLoader />}>{node}</Suspense>;

export const routes = [
  {
    element: <PublicLayout />,
    children: [
      { path: '/', element: s(<Landing />) },
      { path: '/verify-email', element: s(<VerifyEmail />) },
      { path: '/reset-password', element: s(<ResetPassword />) },
      {
        element: <GuestOnly />,
        children: [
          { path: '/login', element: s(<Login />) },
          { path: '/register/parent', element: s(<RegisterParent />) },
          { path: '/register/teacher', element: s(<RegisterTeacher />) },
          { path: '/register/director', element: s(<RegisterTeacher role="director" />) },
          { path: '/forgot-password', element: s(<ForgotPassword />) },
        ],
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        path: '/app',
        element: <AppLayout />,
        children: [
          { index: true, element: s(<Dashboard />) },
          { path: 'profile', element: s(<Profile />) },
          {
            element: <RequireAuth roles={['admin', 'director', 'teacher', 'parent']} />,
            children: [{ path: 'security', element: s(<Security />) }],
          },
          { path: 'notifications', element: s(<Notifications />) },
          { path: 'announcements', element: s(<Announcements />) },
          {
            element: <RequireAuth roles={['teacher', 'director']} />,
            children: [{ path: 'application', element: s(<Application />) }],
          },
          {
            element: <RequireAuth roles={['teacher', 'director', 'admin', 'student']} />,
            children: [{ path: 'classes', element: s(<Classes />) }],
          },
          {
            element: <RequireAuth roles={['teacher', 'director', 'admin']} />,
            children: [{ path: 'classes/:id', element: s(<ClassDetail />) }],
          },
          {
            element: <RequireAuth roles={['student']} />,
            children: [{ path: 'discover', element: s(<Discover />) }],
          },
          {
            element: <RequireAuth roles={['teacher', 'director', 'admin', 'student']} />,
            children: [{ path: 'courses', element: s(<Courses />) }],
          },
          { path: 'courses/:id', element: s(<CourseDetail />) },
          { path: 'courses/:id/lessons/:lessonId', element: s(<LessonView />) },
          {
            element: <RequireAuth roles={['teacher', 'admin']} />,
            children: [
              { path: 'courses/:id/lessons/:lessonId/edit', element: s(<LessonEditor />) },
              { path: 'assignments/:id/questions', element: s(<QuestionEditor />) },
            ],
          },
          {
            element: <RequireAuth roles={['teacher', 'director', 'admin', 'student']} />,
            children: [
              { path: 'assignments', element: s(<Assignments />) },
              { path: 'gradebook', element: s(<Gradebook />) },
            ],
          },
          { path: 'assignments/:id', element: s(<AssignmentDetail />) },
          { path: 'homes', element: s(<Homes />) },
          { path: 'homes/:id', element: s(<HomeWall />) },
          { path: 'rewards', element: s(<Rewards />) },
          { path: 'progress/:id', element: s(<Progress />) },
          { path: 'teacher/:id', element: s(<TeacherProfile />) },
          { path: 'assignments/:id/attempts/:sid', element: s(<Attempt />) },
          {
            element: <RequireAuth roles={['parent']} />,
            children: [
              { path: 'children', element: s(<Children />) },
              { path: 'children/:id', element: s(<ChildDetail />) },
            ],
          },
          {
            element: <RequireAuth roles={['parent', 'teacher']} />,
            children: [{ path: 'messages', element: s(<Messages />) }],
          },
          {
            element: <RequireAuth roles={['admin']} />,
            children: [
              { path: 'schools', element: s(<Schools />) },
              { path: 'settings', element: s(<Settings />) },
              { path: 'users', element: s(<Users />) },
              { path: 'directors', element: s(<TeacherReview kind="directors" />) },
              { path: 'audit', element: s(<Audit />) },
              { path: 'subjects', element: s(<Subjects />) },
              { path: 'content', element: s(<Content />) },
            ],
          },
          {
            element: <RequireAuth roles={['admin', 'director']} />,
            children: [
              { path: 'teachers', element: s(<TeacherReview />) },
              { path: 'school', element: s(<SchoolPage />) },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: s(<NotFound />) },
];

export const createRouter = () => createBrowserRouter(routes);
