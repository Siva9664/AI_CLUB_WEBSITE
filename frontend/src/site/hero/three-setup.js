// Shared three.js setup for every 3D scene. Import it before creating a <Canvas>.
import { getConsoleFunction, setConsoleFunction } from 'three';

// React Three Fiber 9.8 (the latest release) still constructs a THREE.Clock for its frame state, which three
// r183+ reports as deprecated. Our scenes never read that clock (they accumulate the frame delta instead), so only this one
// library-internal message is dropped; every other three.js message still reaches the console.
const CLOCK_DEPRECATION = 'THREE.Clock: This module has been deprecated';

export function filterLibraryClockWarning() {
  if (getConsoleFunction()) return;
  setConsoleFunction((level, message, ...params) => {
    if (level === 'warn' && String(message).startsWith(CLOCK_DEPRECATION)) return;
    const stackTrace = params[0];
    if (stackTrace?.isStackTrace) console[level](stackTrace.getError(message));
    else console[level](message, ...params);
  });
}

filterLibraryClockWarning();
