export const PRODUCTION_API_BASE_URL = 'https://campusgpt-backend-q4cm.onrender.com/api';
export const DEV_API_BASE_URL = '/api';

export interface ResolveApiBaseUrlOptions {
  envBaseUrl?: string;
  isProd?: boolean;
}

/**
 * Resolves and normalizes the backend API base URL so relative service paths
 * such as `/chat` and `/chat/history` always resolve to `<origin>/api/...`.
 */
export function resolveApiBaseUrl(options: ResolveApiBaseUrlOptions = {}): string {
  const { envBaseUrl, isProd = false } = options;
  const raw = (envBaseUrl ?? '').trim();

  if (!raw) {
    return isProd ? PRODUCTION_API_BASE_URL : DEV_API_BASE_URL;
  }

  const normalized = raw.replace(/\/+$/, '');

  if (normalized === '/api' || normalized.endsWith('/api')) {
    return normalized;
  }

  // Append /api when a bare origin (e.g. https://campusgpt-backend-q4cm.onrender.com) is provided
  if (/^https?:\/\//i.test(normalized)) {
    return `${normalized}/api`;
  }

  return normalized;
}
