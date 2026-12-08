import { lazy } from 'react';
import { useTheme } from '../context/useTheme';
import { SceneGate } from './SceneGate';

const AuroraCanvas = lazy(() => import('./AuroraCanvas'));

/** Portal background: the CSS aurora is the poster; capable devices get the shader version on top of it. */
export default function PortalAurora() {
  const { theme } = useTheme();
  return <SceneGate className="portal-aurora-gate" rootMargin="0px" Scene={AuroraCanvas} sceneProps={{ theme }} poster={<div className="portal-aurora" />} />;
}
