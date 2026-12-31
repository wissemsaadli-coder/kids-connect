import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import './i18n';
import './index.css';
import { ApiError, waitForApi } from './api/client';
import { AuthProvider } from './auth/AuthContext';
import { DEMO } from './lib/demo';
import { createRouter } from './router';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Do not retry client errors (4xx); retry network/server errors twice.
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
});

const router = createRouter();

// A free server sleeps after 15 quiet minutes: keep it up while someone has the demo in view.
if (DEMO) {
  setInterval(() => {
    if (document.visibilityState === 'visible') void waitForApi();
  }, 10 * 60_000);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
