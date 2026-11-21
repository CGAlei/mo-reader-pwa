import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { requestPersistentStorage } from './services/storage';
import { completeDriveAuthorization } from './services/drive-auth';
import './styles/app.css';

// Si Google acaba de redirigir con ?code=..., canjeamos el código antes de
// pintar la app y dejamos la URL limpia.
void completeDriveAuthorization().then((result) => {
  if (result.status === 'error') console.warn('[Mo Reader] Google Drive:', result.message);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Pedimos almacenamiento persistente lo antes posible para que Chrome no borre
// la biblioteca, el SRS ni el audio TTS generado.
void requestPersistentStorage().then((persistent) => {
  if (!persistent) console.warn('[Mo Reader] El navegador no concedió almacenamiento persistente.');
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      // `updateViaCache: 'none'` evita que la caché HTTP retenga el propio
      // sw.js y bloquee la detección de versiones nuevas.
      .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
      .then((registration) => {
        const announceUpdate = () => {
          // Solo avisamos si ya había un service worker controlando la página;
          // así no mostramos el aviso en la primera instalación.
          if (registration.waiting && navigator.serviceWorker.controller) {
            window.dispatchEvent(new CustomEvent('mo-reader:update-ready', { detail: registration }));
          }
        };
        if (registration.waiting) announceUpdate();
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) announceUpdate();
          });
        });

        // Comprobamos actualizaciones al volver a la pestaña y cada hora, no
        // solo al cargar, para que el aviso aparezca sin recargar a mano.
        const checkForUpdate = () => { void registration.update().catch(() => undefined); };
        checkForUpdate();
        window.addEventListener('pageshow', checkForUpdate);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') checkForUpdate();
        });
        window.setInterval(checkForUpdate, 60 * 60 * 1000);
      })
      .catch((reason: unknown) => {
        console.warn('[Mo Reader] No se pudo registrar el service worker.', reason);
      });
  });
}
