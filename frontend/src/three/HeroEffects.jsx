import { Bloom, DepthOfField, EffectComposer } from '@react-three/postprocessing';

// Bloom, and unless `focus` is false depth of field, for the hero scenes. A separate chunk: only tier 'high' (desktop,
// capable device, motion allowed) ever requests it, so phones, weak devices and reduced-motion visitors never download
// postprocessing. The home chip scene turns depth of field off: it blurred the chip.
export default function HeroEffects({ focus = true }) {
  return <EffectComposer multisampling={0} enableNormalPass={false}>
    <Bloom mipmapBlur intensity={0.65} luminanceThreshold={0.55} luminanceSmoothing={0.2} />
    {focus ? <DepthOfField focusDistance={0.012} focalLength={0.06} bokehScale={1.6} /> : null}
  </EffectComposer>;
}
