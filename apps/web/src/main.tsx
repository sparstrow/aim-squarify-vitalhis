import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/lib/theme';
import { setUnauthorizedHandler } from '@/lib/api';
import { leaveForSignIn } from '@/lib/return-to';
import { makeRouter } from './router';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 } },
});
const router = makeRouter(queryClient);

// The server ended the session (timeout, revoked): drop all cached data so no
// PHI stays in memory, and go to sign-in.
setUnauthorizedHandler(() => {
  void leaveForSignIn(router, queryClient, 'expired');
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
