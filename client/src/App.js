import React, { useState, useEffect, useCallback, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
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
import { isNativeMobileApp, isMobileExperience } from './utils/mobileApp';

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

function AppContent({
  currentUser,
}) {
  if (currentUser) {
    return (
      <Routes>
        {protectedRoutes.map((route, index) => (
          <Route key={index} path={route.path} element={route.element} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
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
                  <AppContent 
                    currentUser={currentUser}
                  />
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
