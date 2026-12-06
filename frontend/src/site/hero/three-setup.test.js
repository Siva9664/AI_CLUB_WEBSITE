import { warn } from 'three';
import { describe, expect, it, vi } from 'vitest';
import './three-setup';

describe('three.js console filter', () => {
  it('drops only the library-internal Clock deprecation warning', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warn('Clock: This module has been deprecated. Please use THREE.Timer instead.');
    expect(spy).not.toHaveBeenCalled();
    warn('WebGLRenderer: something else');
    expect(spy).toHaveBeenCalledWith('THREE.WebGLRenderer: something else');
  });
});
