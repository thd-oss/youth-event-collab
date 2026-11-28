import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { ensureTemporalReady } from './utils/temporalBridge';

async function bootstrap() {
  // Conditional polyfills per modern-web-guidance (loaded only when native support is missing)
  const polyfills: Promise<unknown>[] = [ensureTemporalReady()];
  if (typeof HTMLInputElement !== 'undefined' && !('switch' in HTMLInputElement.prototype)) {
    polyfills.push(import('input-switch-polyfill'));
    polyfills.push(import('input-switch-polyfill/input-switch-polyfill.css'));
  }
  await Promise.all(polyfills);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore service worker registration errors in restricted preview origins
      });
    });
  }

  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

bootstrap();
