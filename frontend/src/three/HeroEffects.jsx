import { Bloom, DepthOfField, EffectComposer } from '@react-three/postprocessing';

// Bloom and depth of field for the hero core. A separate chunk: only tier 'high' (desktop, capable device, motion
// allowed) ever requests it, so phones, weak devices and reduced-motion visitors never download postprocessing.
export default function HeroEffects() {
  return <EffectComposer multisampling={0} enableNormalPass={false}>
    <Bloom mipmapBlur intensity={0.65} luminanceThreshold={0.55} luminanceSmoothing={0.2} />
    <DepthOfField focusDistance={0.012} focalLength={0.06} bokehScale={1.6} />
  </EffectComposer>;
}
