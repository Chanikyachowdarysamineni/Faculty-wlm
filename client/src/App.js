import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import API from './config';
import ErrorBoundary from './ErrorBoundary';
import ToastProvider from './Toast';
import LoadingProvider from './LoadingIndicator';
import { DataProvider } from './DataContext';
import { AuthProvider } from './AuthContext';
import wsClient from './utils/WebSocketClient';
import { AcademicPeriodProvider } from './AcademicPeriodContext';
import LoginPage from './LoginPage';
import Dashboard from './Dashboard';
import { publicRoutes, protectedRoutes } from './routes';
import InstallAppBanner from './components/InstallAppBanner';
import { clearAllChaniSessions } from './components/chani/chaniStorage';
import { isNativeMobileApp, isMobileExperience } from './utils/mobileApp';

const ChaniAssistant = lazy(() => import('./components/chani/ChaniAssistant'));

// Restore a previously saved session (token and user payload saved at login)
function loadSavedUser() {
  try {
    const token = localStorage.getItem('wlm_token');
    const raw   = localStorage.getItem('wlm_user');
    if (!token || !raw) return null;
    const user = JSON.parse(raw);
    if (!user?.id || !user?.role) {
      localStorage.removeItem('wlm_token');
      localStorage.removeItem('wlm_user');
      return null;
    }
    return user;
  } catch {
    return null;
  }
}

const PUBLIC_SHORTCUT_ROUTES = new Set(['/about-developer', '/developer', '/privacy-policy', '/terms', '/terms-and-conditions']);

function normalizeDeepLinkRoute(rawUrlOrPath) {
  if (!rawUrlOrPath || typeof rawUrlOrPath !== 'string') return '';
  let route = rawUrlOrPath.trim();
  if (!route) return '';

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(route)) {
    try {
      const parsed = new URL(route);
      route = parsed.pathname || '';
      if ((!route || route === '/') && parsed.host && parsed.host !== 'app') {
        route = `/${parsed.host}`;
      }
    } catch {
      const idx = route.indexOf('://');
      if (idx !== -1) {
        route = route.slice(idx + 3).replace(/^app/, '');
      }
    }
  }

  route = route.replace(/^\/csefaculty(?=\/|$)/i, '');
  if (!route.startsWith('/')) route = `/${route}`;
  route = route.replace(/\/+$/, '') || '/';

  if (route === '/faculty-preferences') return '/faculty-form';
  return route;
}

function DeepLinkHandler({ currentUser }) {
  const navigate = useNavigate();
  const prevUserRef = useRef(currentUser);
  const coldHandledRef = useRef(false);

  const dispatchRoute = useCallback(
    (rawRoute) => {
      const target = normalizeDeepLinkRoute(rawRoute);
      if (!target) return;

      if (PUBLIC_SHORTCUT_ROUTES.has(target) || currentUser) {
        try { sessionStorage.removeItem('wlm_pending_shortcut'); } catch {}
        navigate(target, { replace: false });
      } else {
        try { sessionStorage.setItem('wlm_pending_shortcut', target); } catch {}
        navigate('/login', { replace: false });
      }
    },
    [currentUser, navigate]
  );

  // Resume pending shortcut after successful authentication
  useEffect(() => {
    const justLoggedIn = !prevUserRef.current && Boolean(currentUser);
    prevUserRef.current = currentUser;
    if (!justLoggedIn && !currentUser) return;
    try {
      const pending = sessionStorage.getItem('wlm_pending_shortcut');
      if (pending && currentUser) {
        sessionStorage.removeItem('wlm_pending_shortcut');
        navigate(pending, { replace: true });
      }
    } catch {}
  }, [currentUser, navigate]);

  // Cold-start + warm-start Android App Shortcuts & Capacitor deep links
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const consumeNativePending = () => {
      try {
        const pending = window.AndroidDeepLink?.consumePendingRoute?.();
        if (pending) {
          coldHandledRef.current = true;
          dispatchRoute(pending);
        }
      } catch {}
    };

    consumeNativePending();

    const onNativeEvent = (e) => {
      const raw = e?.detail?.route || e?.detail;
      if (raw) {
        try { window.AndroidDeepLink?.consumePendingRoute?.(); } catch {}
        dispatchRoute(raw);
      }
    };
    window.addEventListener('wlm:deeplink', onNativeEvent);

    const cap = window.Capacitor;
    let urlListenerHandle = null;
    if (cap?.isNativePlatform?.() && cap.Plugins?.App) {
      cap.Plugins.App.getLaunchUrl?.()
        .then((res) => {
          if (res?.url && !coldHandledRef.current) {
            coldHandledRef.current = true;
            dispatchRoute(res.url);
          }
        })
        .catch(() => {});

      urlListenerHandle = cap.Plugins.App.addListener?.('appUrlOpen', (event) => {
        if (event?.url) dispatchRoute(event.url);
      });
    }

    return () => {
      window.removeEventListener('wlm:deeplink', onNativeEvent);
      Promise.resolve(urlListenerHandle).then((h) => h?.remove?.()).catch(() => {});
    };
  }, [dispatchRoute]);

  return null;
}

function AppContent({
  currentUser,
}) {
  if (currentUser) {
    let pendingShortcut = null;
    try {
      pendingShortcut = sessionStorage.getItem('wlm_pending_shortcut');
    } catch {}
    return (
      <Routes>
        {protectedRoutes.map((route, index) => (
          <Route key={index} path={route.path} element={route.element} />
        ))}
        <Route path="*" element={<Navigate to={pendingShortcut || '/'} replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      {publicRoutes.map((route, index) => (
        <Route key={index} path={route.path} element={route.element} />
      ))}
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}

function App() {
  // Move user state to App level so it persists across routes
  const [currentUser, setCurrentUser] = useState(loadSavedUser);

  const handleLogin = useCallback((user) => {
    localStorage.setItem('wlm_user', JSON.stringify(user));
    setCurrentUser(user);
    wsClient.connect();
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      const token = localStorage.getItem('wlm_token');
      if (token) {
        await fetch(`${API}/deva/auth/logout`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        }).catch(() => {});
      }
    } catch (err) {
      console.error('Logout API call failed:', err);
    }
    
    localStorage.removeItem('wlm_token');
    localStorage.removeItem('wlm_user');
    sessionStorage.removeItem('wlm_dash_mode');
    clearAllChaniSessions();
    wsClient.disconnect();
    setCurrentUser(null);
  }, []);

  useEffect(() => {
    const onUnauthorized = () => handleLogout();
    window.addEventListener('wlm:unauthorized', onUnauthorized);
    return () => window.removeEventListener('wlm:unauthorized', onUnauthorized);
  }, [handleLogout]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    const syncClasses = () => {
      const isNative = isNativeMobileApp();
      const isMobile = isMobileExperience();
      document.documentElement.classList.toggle('native-mobile-app', isNative);
      document.body.classList.toggle('native-mobile-app', isNative);
      document.documentElement.classList.toggle('inkora-mobile', isMobile);
      document.body.classList.toggle('inkora-mobile', isMobile);
    };
    syncClasses();
    window.addEventListener('resize', syncClasses);
    window.addEventListener('orientationchange', syncClasses);
    return () => {
      window.removeEventListener('resize', syncClasses);
      window.removeEventListener('orientationchange', syncClasses);
      document.documentElement.classList.remove('native-mobile-app', 'inkora-mobile');
      document.body.classList.remove('native-mobile-app', 'inkora-mobile');
    };
  }, []);

  useEffect(() => {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    if (!cap?.isNativePlatform?.()) return undefined;

    cap.Plugins?.StatusBar?.setBackgroundColor?.({ color: '#eef2fb' }).catch(() => {});
    cap.Plugins?.StatusBar?.setStyle?.({ style: 'LIGHT' }).catch(() => {});
    cap.Plugins?.SplashScreen?.hide?.().catch(() => {});

    const backSub = cap.Plugins?.App?.addListener?.('backButton', ({ canGoBack }) => {
      if (canGoBack && window.history.length > 1) {
        window.history.back();
      } else {
        cap.Plugins?.App?.exitApp?.();
      }
    });

    return () => {
      Promise.resolve(backSub).then((h) => h?.remove?.()).catch(() => {});
    };
  }, []);

  const routerBasename =
    (typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.())) ||
    process.env.REACT_APP_MOBILE_APP === 'true'
      ? '/'
      : '/csefaculty';

  return (
    <Router
      basename={routerBasename}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ErrorBoundary>
        <DataProvider>
          <AuthProvider 
            currentUser={currentUser}
            onLogout={handleLogout}
            onLogin={handleLogin}
          >
            <AcademicPeriodProvider currentUser={currentUser}>
              <ToastProvider>
                <LoadingProvider>
                  <DeepLinkHandler currentUser={currentUser} />
                  <AppContent 
                    currentUser={currentUser}
                  />
                  {currentUser && (currentUser.role === 'admin' || currentUser.role === 'Admin' || Boolean(currentUser.canAccessAdmin)) && (
                    <Suspense fallback={null}>
                      <ChaniAssistant />
                    </Suspense>
                  )}
                  <InstallAppBanner />
                </LoadingProvider>
              </ToastProvider>
            </AcademicPeriodProvider>
          </AuthProvider>
        </DataProvider>
      </ErrorBoundary>
    </Router>
  );
}

export default App;
