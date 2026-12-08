import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../ui';
import AuroraCanvas from './AuroraCanvas';

// A minimal WebGL2 stand-in: compiles succeed unless told otherwise; `lost` simulates a lost context.
function fakeGl({ lost = false, compiles = true } = {}) {
  const state = { lost, lostCalls: 0 };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4, ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, COLOR_BUFFER_BIT: 8, TRIANGLES: 9,
    isContextLost: () => state.lost,
    createShader: () => ({}), shaderSource() {}, compileShader() {},
    getShaderParameter: () => !state.lost && compiles,
    getShaderInfoLog: () => (state.lost ? null : 'ERROR: 0:3: syntax error'),
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => !state.lost, getProgramInfoLog: () => null,
    useProgram() {}, createBuffer: () => ({}), bindBuffer() {}, bufferData() {}, getAttribLocation: () => 0, enableVertexAttribArray() {},
    vertexAttribPointer() {}, getUniformLocation: () => ({}), viewport() {}, uniform2f() {}, uniform1f() {}, uniform3fv() {}, clearColor() {}, clear() {}, drawArrays() {},
    deleteBuffer() {}, deleteProgram() {},
    getExtension: () => ({ loseContext: () => { state.lostCalls += 1; state.lost = true; } }),
  };
  return { gl, state };
}

function useContexts(...contexts) {
  const queue = [...contexts];
  const canvases = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function getContext() {
    canvases.push(this);
    return (queue.length > 1 ? queue.shift() : queue[0]).gl;
  });
  return canvases;
}

const crashed = () => <p>poster</p>;

describe('portal aurora canvas', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('a lost WebGL context leaves the poster in place without an error', () => {
    useContexts(fakeGl({ lost: true }));
    const onReady = vi.fn();
    render(<ErrorBoundary fallback={crashed}><AuroraCanvas onReady={onReady} /></ErrorBoundary>);
    expect(screen.queryByText('poster')).not.toBeInTheDocument(); // no crash
    expect(onReady).not.toHaveBeenCalled(); // never marked ready, so the static poster stays visible
  });

  it('a real shader error in a live context still reaches the error boundary', () => {
    useContexts(fakeGl({ compiles: false }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ErrorBoundary fallback={crashed}><AuroraCanvas /></ErrorBoundary>);
    expect(screen.getByText('poster')).toBeInTheDocument();
  });

  it('a new tier gets a new canvas, because the old context was released', () => {
    const first = fakeGl();
    const second = fakeGl();
    const canvases = useContexts(first, second);
    const { rerender } = render(<ErrorBoundary fallback={crashed}><AuroraCanvas tier="high" /></ErrorBoundary>);
    rerender(<ErrorBoundary fallback={crashed}><AuroraCanvas tier="low" /></ErrorBoundary>);
    expect(first.state.lostCalls).toBe(1);
    expect(canvases).toHaveLength(2);
    expect(canvases[0]).not.toBe(canvases[1]);
    expect(screen.queryByText('poster')).not.toBeInTheDocument();
  });
});
