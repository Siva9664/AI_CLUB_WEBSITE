import { apiV1 } from './apiV1';

export const COMMUNITY_TAGS=['AI','ML','Projects','Help','Events','Announcements'];
export function communityPath(session){return session?.role==='admin'?'/admin/community':'/student/community';}

const toCamel = (key) => key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const toSnake = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export function convertKeys(value, rename) {
  if (Array.isArray(value)) return value.map((item) => convertKeys(item, rename));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [rename(key), convertKeys(item, rename)]));
  }
  return value;
}

/**
 * Community requests against /api/v1. The API uses snake_case; the community
 * components use camelCase, so request bodies and responses are converted here.
 * `path` is relative to /api/v1, e.g. "/community/posts".
 */
export async function communityApi(path, { method = 'GET', body, signal } = {}) {
  const payload = body === undefined || body instanceof FormData ? body : convertKeys(body, toSnake);
  const data = await apiV1(path, { method, body: payload, signal });
  return data == null ? data : convertKeys(data, toCamel);
}
