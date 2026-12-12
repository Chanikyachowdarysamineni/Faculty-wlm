# FWMS Android Mobile App (`com.vignan.csefaculty`)

This folder is the **standalone Android Mobile App workspace** (Capacitor), separated from the React Website (`/client`) and Express Backend (`/server`).

- **Website:** built from `/client` (`npm run build --prefix client` -> `/csefaculty`)
- **Mobile App:** built into `/android/www` from `/client` with `PUBLIC_URL=/` and `REACT_APP_MOBILE_APP=true`, then packaged into `/android/android`

---

## 1. Configure Backend Server URL
Edit `android/.env.mobile` to set your live HTTPS backend API URL:
```env
REACT_APP_API_URL=https://your-domain.com/csefaculty
```

## 2. Sync React Code to Android
Whenever you update UI pages in `/client`, run from `/android`:
```bash
npm run sync
```

## 3. Build Testing APK (Debug)
```bash
npm run apk:debug
```
Output APK: `android/android/app/build/outputs/apk/debug/app-debug.apk`

## 4. Build Signed Play Store `.aab` (Release)
1. Generate a Play Store upload keystore (keep it safe and private, never commit it):
   ```bash
   keytool -genkey -v -keystore fwms-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias fwms
   ```
2. Add `signingConfigs` in `android/android/app/build.gradle` (or sign inside Android Studio via **Build -> Generate Signed Bundle / APK -> Android App Bundle**).
3. Run:
   ```bash
   npm run aab:release
   ```
4. Upload `android/android/app/build/outputs/bundle/release/app-release.aab` to **Google Play Console** under App ID `com.vignan.csefaculty`.
