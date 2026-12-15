/**
 * Detects whether the app is running inside the packaged mobile app
 * (Capacitor Android/iOS native shell or REACT_APP_MOBILE_APP build).
 * Desktop/mobile web browsers return false so the standard web client stays unchanged.
 */
export const isNativeMobileApp = () =>
  (typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.())) ||
  process.env.REACT_APP_MOBILE_APP === 'true';
