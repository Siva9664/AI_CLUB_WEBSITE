import { useEffect, useRef, useState } from 'react';
import { StoryMedia } from './StoryMedia';

const MAX_TILT = 4; // degrees: depth the reader notices, never a ride

function canTilt() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The article's lead picture with layered depth: a blurred back layer of the same picture, the picture, and a soft
 * highlight, tilted a few degrees toward the pointer on desktop. Pure CSS 3D (no WebGL), so it costs nothing to load
 * and every device gets at least the static view; touch screens and reduced-motion readers get only the static view.
 */
export default function ArticleHero({ media }) {
  const stage = useRef(null);
  const [tilt, setTilt] = useState(canTilt);
  const image = (media?.kind === 'publisher' || media?.kind === 'illustration') && media.src ? media.src : null;

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const queries = [window.matchMedia('(hover: hover) and (pointer: fine)'), window.matchMedia('(prefers-reduced-motion: reduce)')];
    const update = () => setTilt(canTilt());
    queries.forEach((query) => query.addEventListener?.('change', update));
    return () => queries.forEach((query) => query.removeEventListener?.('change', update));
  }, []);

  function move(event) {
    const node = stage.current;
    if (!tilt || !node) return;
    const box = node.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    node.style.setProperty('--tilt-x', `${(x * MAX_TILT * 2).toFixed(2)}deg`);
    node.style.setProperty('--tilt-y', `${(-y * MAX_TILT * 2).toFixed(2)}deg`);
    node.style.setProperty('--glint-x', `${Math.round((x + 0.5) * 100)}%`);
    node.style.setProperty('--glint-y', `${Math.round((y + 0.5) * 100)}%`);
  }

  function reset() {
    const node = stage.current;
    if (!node) return;
    ['--tilt-x', '--tilt-y', '--glint-x', '--glint-y'].forEach((name) => node.style.removeProperty(name));
  }

  return <div className="news-depth" onPointerMove={tilt ? move : undefined} onPointerLeave={tilt ? reset : undefined} data-tilt={tilt ? 'on' : 'off'}>
    <div ref={stage} className="news-depth__stage">
      {image && <div className="news-depth__back" style={{ backgroundImage: `url("${image.replace(/"/g, '%22')}")` }} aria-hidden="true" />}
      <div className="news-depth__front overflow-hidden">
        <StoryMedia media={media} variant="hero" eager sizes="(min-width: 1024px) 56rem, 100vw" />
      </div>
      {tilt && <div className="news-depth__glint" aria-hidden="true" />}
    </div>
  </div>;
}
