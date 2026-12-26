import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VanteraThemeProvider } from '@/theme/VanteraThemeProvider';
import { AuthInitializer } from '@/app/providers/AuthInitializer';
import { AppRouter } from '@/app/router/AppRouter';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <VanteraThemeProvider>
        <AuthInitializer>
          <AppRouter />
        </AuthInitializer>
      </VanteraThemeProvider>
    </QueryClientProvider>
  );
};

export default App;
