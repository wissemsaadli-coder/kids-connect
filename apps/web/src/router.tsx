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
const TeacherReview = lazy(() => import('./pages/director/TeacherReview'));
const NotFound = lazy(() => import('./pages/NotFound'));
const VerifyEmail = lazy(() => import('./pages/auth/VerifyEmail'));
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'));
const Application = lazy(() => import('./pages/teacher/Application'));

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
            element: <RequireAuth roles={['teacher']} />,
            children: [{ path: 'application', element: s(<Application />) }],
          },
          {
            element: <RequireAuth roles={['admin']} />,
            children: [
              { path: 'schools', element: s(<Schools />) },
              { path: 'settings', element: s(<Settings />) },
            ],
          },
          {
            element: <RequireAuth roles={['admin', 'director']} />,
            children: [{ path: 'teachers', element: s(<TeacherReview />) }],
          },
        ],
      },
    ],
  },
  { path: '*', element: s(<NotFound />) },
];

export const createRouter = () => createBrowserRouter(routes);
