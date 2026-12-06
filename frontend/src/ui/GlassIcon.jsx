/**
 * Small 3D glass icon: a frosted front plate floating over a coloured back plate, drawn with CSS 3D
 * transforms (no WebGL context per icon). It tilts slowly; motion stops under prefers-reduced-motion.
 */
export function GlassIcon({ icon: Icon, tone = 'cyan', size = 'md' }) {
  return <span className={`glass-icon glass-icon--${tone} glass-icon--${size}`} aria-hidden="true">
    <span className="glass-icon__body">
      <span className="glass-icon__back" />
      <span className="glass-icon__front"><Icon size={size === 'sm' ? 16 : 22} strokeWidth={1.9} /></span>
    </span>
  </span>;
}
