// Client for the FastAPI /api/v1 contract (docs/API_CONTRACT_V1.md).
// Sessions are HttpOnly cookies; every non-GET request double-submits the CSRF
// token from GET /api/v1/auth/csrf in the X-CSRF-Token header.
export const API_BASE = '/api/v1';

let csrfToken = null;
let csrfPending = null;

export class ApiError extends Error {
  constructor(message, { status = 0, code, issues, requestId, retryAfter } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.issues = issues;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

export function clearCsrfToken() {
  csrfToken = null;
  csrfPending = null;
}

async function fetchCsrfToken() {
  const response = await fetch(`${API_BASE}/auth/csrf`, { credentials: 'include', cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.csrfToken !== 'string') {
    throw new ApiError('The security token could not be created. Please retry.', { status: response.status });
  }
  return data.csrfToken;
}

export async function getCsrfToken() {
  if (csrfToken) return csrfToken;
  if (!csrfPending) {
    csrfPending = fetchCsrfToken()
      .then((token) => { csrfToken = token; return token; })
      .finally(() => { csrfPending = null; });
  }
  return csrfPending;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

function friendlyMessage(status, data) {
  if (data && typeof data.error === 'string' && data.error) return data.error;
  if (status === 404) return 'This information is not available yet.';
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status >= 500) return 'The service is temporarily unavailable. Please try again.';
  return 'The request could not be completed.';
}

/**
 * Perform a request against /api/v1. `path` is relative to the v1 base
 * ("/public/site") or an absolute "/api/..." path.
 */
export async function apiV1(path, { method = 'GET', body, headers, signal, cache, retryCsrf = true } = {}) {
  const verb = method.toUpperCase();
  const url = path.startsWith('/api/') ? path : `${API_BASE}${path}`;
  const finalHeaders = { Accept: 'application/json', ...headers };
  if (body !== undefined && !(body instanceof FormData)) finalHeaders['Content-Type'] = 'application/json';
  if (!SAFE.has(verb)) finalHeaders['X-CSRF-Token'] = await getCsrfToken();

  let response;
  try {
    response = await fetch(url, {
      method: verb,
      credentials: 'include',
      headers: finalHeaders,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      signal,
      ...(cache ? { cache } : {}),
    });
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause;
    throw new ApiError('Unable to reach the server. Check your connection and try again.', { status: 0 });
  }

  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    // A stale CSRF cookie/token pair is refreshed once transparently.
    if (response.status === 403 && data?.code === 'CSRF_INVALID' && retryCsrf && !SAFE.has(verb)) {
      clearCsrfToken();
      return apiV1(path, { method, body, headers, signal, retryCsrf: false });
    }
    // An expired session on an authenticated call (not sign-in or the initial check).
    if (response.status === 401 && !/\/auth\/(me|login|change-password|reset-password|forgot-password)$/.test(url) && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('aiclub:session-expired'));
    }
    const retryAfter = Number(response.headers.get('Retry-After')) || undefined;
    throw new ApiError(friendlyMessage(response.status, data), {
      status: response.status,
      code: data?.code,
      issues: data?.issues,
      requestId: data?.request_id,
      retryAfter,
    });
  }
  return data;
}

export const v1 = {
  get: (path, options) => apiV1(path, { ...options, method: 'GET' }),
  post: (path, body, options) => apiV1(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => apiV1(path, { ...options, method: 'PATCH', body }),
  put: (path, body, options) => apiV1(path, { ...options, method: 'PUT', body }),
  del: (path, options) => apiV1(path, { ...options, method: 'DELETE' }),
};

/** Only same-origin absolute paths are followed after login. */
export function safeRedirect(value, fallback = '/') {
  if (typeof value !== 'string') return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  return value;
}

/** Media/links from the API: allow relative paths and http(s) only. */
export function safeUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}
