import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClientProvider } from 'typeferry/react';
import type { ClientOptions } from 'typeferry/client';
import { App } from './App.js';
import './styles.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element not found');
}

const clientOptions: ClientOptions = {
  backend:
    typeof window !== 'undefined'
      ? {
          httpOrigin: window.location.origin,
        }
      : undefined,
};

createRoot(container).render(
  <React.StrictMode>
    <ClientProvider clientOptions={clientOptions}>
      <App />
    </ClientProvider>
  </React.StrictMode>,
);
