import React, { useEffect, useState } from 'react';
import { applyServiceWorkerUpdate } from '../serviceWorkerRegistration';
import './InstallAppBanner.css';

const DISMISS_STORAGE_KEY = 'fwms_pwa_prompt_dismissed_at';
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function isRunningStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.Capacitor?.isNativePlatform?.()) ||
    process.env.REACT_APP_MOBILE_APP === 'true' ||
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator.standalone === true ||
    document.referrer.includes('android-app://')
  );
}

function isIosSafari() {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return isIos && isSafari;
}

function wasRecentlyDismissed() {
  try {
    const raw = localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    return Date.now() - Number(raw) < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export default function InstallAppBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [dismissed, setDismissed] = useState(wasRecentlyDismissed);
  const [updateReady, setUpdateReady] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (isRunningStandalone()) return undefined;

    const handleBeforeInstall = (event) => {
      if (wasRecentlyDismissed()) return;
      event.preventDefault();
      setDeferredPrompt(event);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setShowIosGuide(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    if (isIosSafari() && !wasRecentlyDismissed()) {
      setShowIosGuide(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    const onSwUpdate = () => setUpdateReady(true);
    window.addEventListener('wlm:sw-update', onSwUpdate);
    return () => window.removeEventListener('wlm:sw-update', onSwUpdate);
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    setShowIosGuide(false);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {}
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredPrompt(null);
      }
    } catch (err) {
      console.warn('[PWA] Install prompt error:', err);
    } finally {
      setInstalling(false);
    }
  };

  if (updateReady) {
    return (
      <div className="pwa-banner pwa-banner-update" role="status" aria-live="polite">
        <div className="pwa-banner-text">
          <strong>App Update Ready</strong>
          <span>Refresh to load the latest FWMS mobile version.</span>
        </div>
        <div className="pwa-banner-actions">
          <button type="button" className="pwa-btn-install" onClick={applyServiceWorkerUpdate}>
            Update
          </button>
          <button
            type="button"
            className="pwa-btn-close"
            onClick={() => setUpdateReady(false)}
            aria-label="Dismiss update notification"
          >
            ✕
          </button>
        </div>
      </div>
    );
  }

  if (dismissed || isRunningStandalone()) return null;

  if (deferredPrompt) {
    return (
      <div className="pwa-banner" role="dialog" aria-label="Install CSE Faculty Work App">
        <img
          src={`${process.env.REACT_APP_MOBILE_APP === 'true' ? '' : (process.env.PUBLIC_URL || '/csefaculty')}/icons/icon-192.png`}
          alt="CSE Faculty Work"
          className="pwa-banner-icon"
          width="36"
          height="36"
        />
        <div className="pwa-banner-text">
          <strong>Install CSE Faculty Work</strong>
          <span>Quick home-screen access in full-screen app mode</span>
        </div>
        <div className="pwa-banner-actions">
          <button
            type="button"
            className="pwa-btn-install"
            onClick={handleInstallClick}
            disabled={installing}
          >
            {installing ? 'Opening…' : 'Install'}
          </button>
          <button
            type="button"
            className="pwa-btn-close"
            onClick={handleDismiss}
            aria-label="Dismiss install banner"
          >
            ✕
          </button>
        </div>
      </div>
    );
  }

  if (showIosGuide) {
    return (
      <div className="pwa-banner pwa-banner-ios" role="dialog" aria-label="Install CSE Faculty Work on iPhone or iPad">
        <img
          src={`${process.env.REACT_APP_MOBILE_APP === 'true' ? '' : (process.env.PUBLIC_URL || '/csefaculty')}/icons/icon-192.png`}
          alt="CSE Faculty Work"
          className="pwa-banner-icon"
          width="34"
          height="34"
        />
        <div className="pwa-banner-text">
          <strong>Install CSE Faculty Work</strong>
          <span>Tap Share, then &ldquo;Add to Home Screen&rdquo;</span>
        </div>
        <button
          type="button"
          className="pwa-btn-close"
          onClick={handleDismiss}
          aria-label="Dismiss iOS install tip"
        >
          ✕
        </button>
      </div>
    );
  }

  return null;
}
