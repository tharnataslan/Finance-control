import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from './app/auth';
import { App } from './App';
import './index.css';

const root = createRoot(document.getElementById('root')!);
if (import.meta.env.MODE === 'e2e') {
  // Testes automatizados de interface (removido do build de produção).
  import('./e2e').then(({ e2eSetup }) => {
    const { client, session } = e2eSetup();
    root.render(
      <StrictMode>
        <AuthProvider forcedSession={session}>
          <App client={client} configured />
        </AuthProvider>
      </StrictMode>,
    );
  });
} else {
  root.render(
    <StrictMode>
      <AuthProvider>
        <App />
      </AuthProvider>
    </StrictMode>,
  );
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const register = () => navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}
