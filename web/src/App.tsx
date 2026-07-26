import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { Sidebar } from '@/components/layout/Sidebar';
import { useThemeStore } from '@/stores/theme';
import { useSSE } from '@/lib/sse';
import GeneratePage from '@/pages/GeneratePage';
import CanvasPage from '@/pages/CanvasPage';
import VideoStudioPage from '@/pages/VideoStudioPage';
import AssetsPage from '@/pages/AssetsPage';
import SettingsPage from '@/pages/SettingsPage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

function ThemedToaster() {
  const theme = useThemeStore((s) => s.theme);
  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      richColors
      toastOptions={{
        style: {
          background: 'var(--color-ink-900)',
          color: 'var(--color-fg)',
          borderColor: 'var(--color-line-strong)',
        },
      }}
    />
  );
}

function Shell() {
  useSSE();
  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-hidden">
        <Routes>
          <Route path="/" element={<Navigate to="/generate" replace />} />
          <Route path="/generate" element={<GeneratePage />} />
          <Route path="/canvas" element={<CanvasPage />} />
          <Route path="/video" element={<VideoStudioPage />} />
          <Route path="/assets" element={<AssetsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
      <ThemedToaster />
    </QueryClientProvider>
  );
}
