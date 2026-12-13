// Mounts the hero chip scene frozen at a fixed moment so scripts/render-hero-poster.mjs can screenshot it.
import { createRoot } from 'react-dom/client';
import ChipScene from '../../src/three/ChipScene';

const theme = new URLSearchParams(window.location.search).get('theme') === 'light' ? 'light' : 'dark';

// Let the transmission glass and environment settle for a few dozen frames before the screenshot.
function markReadyAfterFrames(count) {
  let frames = 0;
  const tick = () => { frames += 1; if (frames > count) window.__heroReady = true; else requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

createRoot(document.getElementById('stage')).render(<ChipScene tier="high" theme={theme} still onReady={() => markReadyAfterFrames(40)} />);
