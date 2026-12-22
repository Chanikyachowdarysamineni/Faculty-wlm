import { useState, useEffect } from 'react';

export const MOBILE_BREAKPOINT = 767;

/**
 * Detects whether the app is running inside the packaged mobile app
 * (Capacitor Android/iOS native shell or REACT_APP_MOBILE_APP build).
 */
export const isNativeMobileApp = () =>
  (typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.())) ||
  process.env.REACT_APP_MOBILE_APP === 'true';

/**
 * Returns true when running either inside the packaged mobile app OR on a mobile viewport (<= 767px).
 * Desktop/laptop browsers (>= 768px) return false so desktop web UI stays untouched.
 */
export const isMobileExperience = () =>
  isNativeMobileApp() ||
  (typeof window !== 'undefined' && window.innerWidth <= MOBILE_BREAKPOINT);

/**
 * Reactive hook that updates across viewport resizes while keeping native APK/AAB always mobile.
 */
export const useMobileExperience = () => {
  const [isMobile, setIsMobile] = useState(() => isMobileExperience());

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const update = () => setIsMobile(isMobileExperience());
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return isMobile;
};
