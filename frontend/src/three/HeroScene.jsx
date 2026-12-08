import { lazy } from 'react';
import { useTheme } from '../context/useTheme';
import NeuralFallback from '../site/hero/NeuralFallback';
import { SceneGate } from './SceneGate';

const NeuralCoreScene = lazy(() => import('./NeuralCoreScene'));

/** Home hero visual: the SVG network poster, then (capable devices) the glass neural core scene over it. */
export function HeroScene({ className }) {
  const { theme } = useTheme();
  return <SceneGate className={className} Scene={NeuralCoreScene} sceneProps={{ theme, variant: 'core' }} rootMargin="80px"
    poster={<NeuralFallback className="h-full w-full" />} />;
}

/** Sign-in background: the particle network alone, leaning toward the cursor. */
export function NetworkBackdrop({ className }) {
  const { theme } = useTheme();
  return <SceneGate className={className} Scene={NeuralCoreScene} sceneProps={{ theme, variant: 'network' }} rootMargin="0px"
    poster={<NeuralFallback className="h-full w-full" />} />;
}
