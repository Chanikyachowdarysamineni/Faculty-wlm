# FWMS Mobile App (PWA) & Google Play Store Deployment Guide

Your FWMS React application in `/client` is now a **Progressive Web App (PWA)** ready for direct installation on Android & iOS phones and ready to package for the **Google Play Store** via **Trusted Web Activity (TWA)**.

## What Was Added
- **Web App Manifest:** `client/public/manifest.json` (`start_url: /csefaculty/`, `display: standalone`, `any` + `maskable` PNG icons, app shortcuts)
- **App & Store PNG Icons:** `client/public/icons/` (`icon-192.png`, `icon-512.png`, `icon-maskable-192.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `favicon-32.png`)
- **Service Worker:** `client/public/sw.js` + `client/src/serviceWorkerRegistration.js` (caches app shell/static assets while keeping `/api/*` and `/deva/*` live network-only)
- **Offline Fallback Page:** `client/public/offline.html`
- **In-App Install & Update Prompt:** `client/src/components/InstallAppBanner.jsx`
- **Play Store Digital Asset Links Template:** `client/public/.well-known/assetlinks.json` (served at `/.well-known/assetlinks.json` by `client/server.js`)

---

## Testing the Installable Mobile App Now
1. Build production assets:
   ```bash
   npm run build --prefix client
   ```
2. Serve the production build (note: service workers only run in production builds, on `https://` or `http://localhost`):
   ```bash
   npm run server --prefix client
   ```
3. Open Chrome/Edge (`http://localhost:3000/csefaculty/`) -> click **Install FWMS App** in the banner or browser address bar.

---

## Deploying to Google Play Store (Trusted Web Activity / `.aab`)

1. **Host FWMS on HTTPS** (for example `https://yourdomain.com/csefaculty/`). Play Store TWA requires valid HTTPS.
2. **Verify your PWA & generate the Android `.aab`:**
   - Option A (**PWABuilder**): Go to `https://www.pwabuilder.com/`, enter `https://yourdomain.com/csefaculty/`, verify the manifest & service worker score, then click **Package for Stores -> Android**. Download the zip containing the signed `.aab` and `assetlinks.json`.
   - Option B (**Bubblewrap CLI**):
     ```bash
     npm install -g @bubblewrap/cli
     bubblewrap init --manifest="https://yourdomain.com/csefaculty/manifest.json"
     bubblewrap build
     ```
3. **Link Play Console App Signing (Removes Browser Address Bar):**
   - Upload your `.aab` to Google Play Console (Internal/Closed Testing or Production).
   - Copy the **SHA-256 certificate fingerprint** from **Google Play Console -> Setup -> App signing**.
   - Paste your `package_name` (e.g., `com.vignan.fwms`) and that SHA-256 fingerprint into `client/public/.well-known/assetlinks.json`.
   - Rebuild & redeploy `client` so `https://yourdomain.com/.well-known/assetlinks.json` returns valid JSON (and if Nginx/Apache sits in front of Node, ensure `/.well-known/` proxies or serves without auth redirect).
4. **Submit Store Listing:** Upload screenshots, app icon (`client/public/icons/icon-512.png`), privacy policy URL, and roll out on Play Console.
