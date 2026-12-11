import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/index.css';

// Automatically reload stale cached browser tabs (e.g., Opera/Chrome) when a new Vite deploy lands
(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const entryScript = Array.from(document.querySelectorAll('script[type="module"][src]'))
    .map((el) => el.getAttribute('src') || '')
    .find((src) => src.includes('/assets/index-'));
  if (!entryScript) return;

  const currentBundle = entryScript.split('/').pop()?.split('?')[0] ?? '';
  if (!currentBundle) return;

  let lastCheckedAt = 0;
  let reloading = false;
  const checkLatestBundle = async () => {
    const now = Date.now();
    if (reloading || now - lastCheckedAt < 15000) return;
    lastCheckedAt = now;
    try {
      const res = await fetch(`./index.html?v=${now}`, { cache: 'no-store' });
      if (!res.ok) return;
      const html = await res.text();
      const match = html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
      const remoteBundle = match?.[1];
      if (remoteBundle && remoteBundle !== currentBundle) {
        reloading = true;
        window.location.reload();
      }
    } catch {
      // Ignore network errors while offline
    }
  };

  window.setTimeout(() => void checkLatestBundle(), 1500);
  window.addEventListener('focus', () => void checkLatestBundle());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkLatestBundle();
    }
  });
})();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
