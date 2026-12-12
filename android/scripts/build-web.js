const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const androidRoot = path.resolve(__dirname, '..');
const clientDir = path.resolve(androidRoot, '..', 'client');
const wwwDir = path.resolve(androidRoot, 'www');
const envFile = path.join(androidRoot, '.env.mobile');

// Read mobile API URL from android/.env.mobile (falling back to env or default)
let mobileApiUrl = process.env.REACT_APP_API_URL || '';
if (!mobileApiUrl && fs.existsSync(envFile)) {
  const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0 && trimmed.slice(0, eqIdx).trim() === 'REACT_APP_API_URL') {
      mobileApiUrl = trimmed.slice(eqIdx + 1).trim();
    }
  }
}
if (!mobileApiUrl) {
  mobileApiUrl = 'https://160.187.169.41/csefaculty';
}

fs.rmSync(wwwDir, { recursive: true, force: true });

console.log(`[FWMS Android] Building React client into ${wwwDir}`);
console.log(`[FWMS Android] REACT_APP_API_URL=${mobileApiUrl}`);

execSync('npm run build', {
  cwd: clientDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    PUBLIC_URL: '/',
    BUILD_PATH: wwwDir,
    REACT_APP_MOBILE_APP: 'true',
    REACT_APP_API_URL: mobileApiUrl,
    GENERATE_SOURCEMAP: 'false',
  },
});

console.log('[FWMS Android] Mobile web bundle built cleanly into android/www');
