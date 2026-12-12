const SECTIONS_ENDPOINT_UNSUPPORTED_HOSTS = [];

// CRITICAL: Detect localhost - always use HTTP, never HTTPS
const isLocalhost = () => {
	if (typeof window === 'undefined') return false;
	return window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
};

const normalizeApiBase = (value) => {
	const trimmed = String(value || '').trim();
	if (!trimmed) return '';
	const withoutSlash = trimmed.replace(/\/+$/, '').replace(/\/deva$/i, '');
	
	// CRITICAL: Force HTTP for localhost/127.0.0.1 (development only)
	if (trimmed.includes('localhost') || trimmed.includes('127.0.0.1')) {
		const result = withoutSlash
			.replace(/^https?:\/\//i, 'http://')
			.replace(/^wss?:\/\//i, 'ws://');

		return result;
	}
	
	return withoutSlash;
};

const isNativeMobileApp = () => {
	if (typeof window === 'undefined') return process.env.REACT_APP_MOBILE_APP === 'true';
	return (
		Boolean(window.Capacitor?.isNativePlatform?.()) ||
		process.env.REACT_APP_MOBILE_APP === 'true'
	);
};

const resolveApiBase = () => {
	const nativeMobile = isNativeMobileApp();
	const envApi = normalizeApiBase(process.env.REACT_APP_API_URL);

	// Native Capacitor mobile app always runs WebView on localhost, so NEVER route to localhost unless explicitly non-loopback
	if (nativeMobile) {
		const isLoopback = !envApi || envApi.includes('localhost') || envApi.includes('127.0.0.1');
		return isLoopback ? 'https://faculty-wlm.vercel.app' : envApi;
	}

	// PRIORITY 1: If localhost in browser, ALWAYS use HTTP local backend
	if (isLocalhost()) {
		return 'http://localhost:5000';
	}
	
	// PRIORITY 2: Check environment variable
	if (envApi) {
		const isLoopback = envApi.includes('localhost') || envApi.includes('127.0.0.1');
		if (isLoopback && !isLocalhost()) {
			console.warn(`[API Config] Warning: .env specifies ${envApi} but accessing remotely. Falling back to dynamic resolution.`);
		} else {
			return envApi;
		}
	}
	
	// PRIORITY 3: Development mode
	if (process.env.NODE_ENV === 'development') {
		const host = window.location.hostname;
		const protocol = window.location.protocol;
		const devApi = `${protocol}//${host}:5000`;

		return devApi;
	}
	
	// PRIORITY 4: Production - use /csefaculty base path for reverse proxy
	return '/csefaculty';
};

const API = resolveApiBase();



export const isSectionsEndpointLikelyUnsupported = () => {
	try {
		const host = new URL(API).host;
		return SECTIONS_ENDPOINT_UNSUPPORTED_HOSTS.includes(host);
	} catch {
		return false;
	}
};

export { API };
export default API;

