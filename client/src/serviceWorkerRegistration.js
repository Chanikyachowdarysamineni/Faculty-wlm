const SW_URL = `${process.env.PUBLIC_URL || '/csefaculty'}/sw.js`;
const SW_SCOPE = `${process.env.PUBLIC_URL || '/csefaculty'}/`;

let waitingRegistration = null;

export function registerServiceWorker() {
  if (process.env.NODE_ENV !== 'production') return;
  if (process.env.REACT_APP_MOBILE_APP === 'true') return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (window.Capacitor?.isNativePlatform?.()) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(SW_URL, { scope: SW_SCOPE })
      .then((registration) => {
        waitingRegistration = registration;

        if (registration.waiting) {
          window.dispatchEvent(new CustomEvent('wlm:sw-update', { detail: { registration } }));
        }

        registration.addEventListener('updatefound', () => {
          const installingWorker = registration.installing;
          if (!installingWorker) return;

          installingWorker.addEventListener('statechange', () => {
            if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
              waitingRegistration = registration;
              window.dispatchEvent(new CustomEvent('wlm:sw-update', { detail: { registration } }));
            }
          });
        });
      })
      .catch((error) => {
        console.warn('[PWA] Service worker registration failed:', error);
      });
  });
}

export function applyServiceWorkerUpdate() {
  if (waitingRegistration?.waiting) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    waitingRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
  } else {
    window.location.reload();
  }
}
