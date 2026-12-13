import { lazy } from 'react';
import { useTheme } from '../context/useTheme';
import NeuralFallback from '../site/hero/NeuralFallback';
import { SceneGate } from './SceneGate';

const NeuralCoreScene = lazy(() => import('./NeuralCoreScene'));
const ChipScene = lazy(() => import('./ChipScene'));

/**
 * Home hero visual: a still render of the 3D AI chip (public/hero, made by scripts/render-hero-poster.mjs), then on
 * capable devices the live chip scene fading in over it.
 */
export function HeroScene({ className }) {
  const { theme } = useTheme();
  const shade = theme === 'light' ? 'light' : 'dark';
  return <SceneGate className={className} Scene={ChipScene} sceneProps={{ theme }} rootMargin="80px"
    poster={<img className="hero-poster" src={`/hero/ai-chip-${shade}.webp`} alt="" width="1200" height="900" decoding="async" fetchPriority="high" />} />;
}

/** Sign-in background: the particle network alone, leaning toward the cursor. */
export function NetworkBackdrop({ className }) {
  const { theme } = useTheme();
  return <SceneGate className={className} Scene={NeuralCoreScene} sceneProps={{ theme, variant: 'network' }} rootMargin="0px"
    poster={<NeuralFallback className="h-full w-full" />} />;
}
