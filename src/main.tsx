import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { ensureTemporalReady } from './utils/temporalBridge';
import {
  applyFontScalePercent,
  loadFontScalePercent,
} from './utils/fontScalePreference';

async function bootstrap() {
  applyFontScalePercent(loadFontScalePercent());

  // Conditional Temporal polyfill (loaded only when native Temporal is missing)
  await ensureTemporalReady();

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
