/**
 * Production anti-inspect & source-protection guard.
 * Active only in production builds (skipped during local `npm start` development
 * or if REACT_APP_ALLOW_DEVTOOLS === 'true').
 */

export function initProductionSecurityGuard() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (process.env.NODE_ENV !== 'production') return;
  if (process.env.REACT_APP_ALLOW_DEVTOOLS === 'true') return;

  // 1. Suppress verbose console output in production so internals are not logged
  const noop = () => {};
  try {
    ['log', 'debug', 'info', 'warn', 'table', 'trace'].forEach((fn) => {
      if (typeof console[fn] === 'function') {
        console[fn] = noop;
      }
    });
  } catch {
    // Ignore frozen console environments
  }

  // 2. Disable right-click context menu across the app
  document.addEventListener(
    'contextmenu',
    (e) => {
      e.preventDefault();
    },
    { capture: true }
  );

  // 3. Block DevTools, View-Source, and Save-Page keyboard shortcuts (Windows/Linux & macOS)
  document.addEventListener(
    'keydown',
    (e) => {
      const key = String(e.key || '').toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      const isF12 = e.key === 'F12' || e.keyCode === 123;
      const isCtrlShiftInspect =
        e.ctrlKey && e.shiftKey && ['i', 'j', 'c', 'k'].includes(key);
      const isMacInspect =
        e.metaKey && e.altKey && ['i', 'j', 'c', 'u'].includes(key);
      const isViewSourceOrSave =
        ctrlOrMeta && !e.shiftKey && !e.altKey && ['u', 's'].includes(key);

      if (isF12 || isCtrlShiftInspect || isMacInspect || isViewSourceOrSave) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true }
  );

  // 4. Native Android WebView already enforces webContentsDebuggingEnabled=false;
  //    for desktop/web browsers, also guard against menu-opened DevTools.
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  if (isNative) return;

  let overlayEl = null;

  const showBlockOverlay = () => {
    if (overlayEl) return;
    overlayEl = document.createElement('div');
    overlayEl.id = 'fwms-security-shield';
    overlayEl.setAttribute(
      'style',
      [
        'position:fixed',
        'inset:0',
        'z-index:2147483647',
        'background:#090e22',
        'color:#f8fafc',
        'display:flex',
        'flex-direction:column',
        'align-items:center',
        'justify-content:center',
        'text-align:center',
        'padding:24px',
        'font-family:Poppins,system-ui,-apple-system,sans-serif',
      ].join(';')
    );
    overlayEl.innerHTML =
      '<div style="max-width:420px">' +
      '<div style="font-size:38px;margin-bottom:12px">🛡️</div>' +
      '<h2 style="margin:0 0 8px;font-size:20px;font-weight:700">Inspection Disabled</h2>' +
      '<p style="margin:0;font-size:14px;color:#cbd5e1;line-height:1.5">Developer Tools and source inspection are disabled in production. Close Developer Tools to continue.</p>' +
      '</div>';
    document.body?.appendChild(overlayEl);
  };

  const hideBlockOverlay = () => {
    if (!overlayEl) return;
    overlayEl.remove();
    overlayEl = null;
  };

  const checkDevTools = () => {
    if (document.hidden) return;
    const t0 = performance.now();
    // eslint-disable-next-line no-debugger
    debugger;
    const elapsed = performance.now() - t0;

    if (elapsed > 120) {
      try {
        console.clear();
      } catch {
        // Ignore
      }
      showBlockOverlay();
    } else {
      hideBlockOverlay();
    }
  };

  window.setInterval(checkDevTools, 1500);
}
