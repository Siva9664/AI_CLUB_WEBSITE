// Decides whether a 3D scene may run, and in which quality, before any 3D code is downloaded. This module has no
// three.js imports, so it is safe in the entry bundle.

let webgl2Cache;

/** True when the browser can create a WebGL2 context (checked once; the probe context is released). */
export function hasWebGL2() {
  if (webgl2Cache !== undefined) return webgl2Cache;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    webgl2Cache = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webgl2Cache = false;
  }
  return webgl2Cache;
}

/** Test hook: forget the cached WebGL2 probe. */
export function resetCapabilityCache() {
  webgl2Cache = undefined;
}

/** Data Saver / Lite mode (Chromium's Network Information API; absent elsewhere). */
export function prefersSaveData() {
  return Boolean(typeof navigator !== 'undefined' && navigator.connection?.saveData);
}

/** Few CPU cores or little memory (deviceMemory is Chromium-only; unknown counts as capable). */
export function isWeakDevice() {
  if (typeof navigator === 'undefined') return true;
  const cores = navigator.hardwareConcurrency || 8;
  const memory = navigator.deviceMemory || 8;
  return cores < 4 || memory < 4;
}

export function prefersReducedMotion() {
  return Boolean(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function isCoarsePointer() {
  return Boolean(typeof window !== 'undefined' && window.matchMedia?.('(hover: none), (pointer: coarse)').matches);
}

/**
 * 'off'  – show the static poster only (reduced motion, no WebGL2, Data Saver or a weak device);
 * 'low'  – phones and touch screens: simplified scene, no post-processing, DPR 1;
 * 'high' – full scene with bloom and depth of field, DPR at most 1.5.
 * @param {{ reduced?: boolean, webgl2?: boolean, saveData?: boolean, weak?: boolean, mobile?: boolean }} [facts]
 */
export function sceneTier(facts = {}) {
  const {
    reduced = prefersReducedMotion(), webgl2 = hasWebGL2(), saveData = prefersSaveData(), weak = isWeakDevice(),
    mobile = isCoarsePointer() || (typeof window !== 'undefined' && window.innerWidth < 768),
  } = facts;
  if (reduced || !webgl2 || saveData || weak) return 'off';
  return mobile ? 'low' : 'high';
}

export const MAX_DPR = 1.5;
/** Device-pixel-ratio range for a tier (never above 1.5). */
export const dprFor = (tier) => (tier === 'high' ? [1, MAX_DPR] : [1, 1]);
