import React from 'react';
import './GlassCard.css';

/* ==========================================================================
   GlassCard — AI Club Website
   A glass-styled card component for displaying content
   ========================================================================== */

const GlassCardProps = {
  children: React.ReactNode,
  className: string,
  elevation: 'level-1' | 'level-2' | 'level-3' | 'level-4' | 'level-5',
  hasGradient: boolean,
  hasNoise: boolean,
}

/* ==========================================================================
   GlassCard — RENDER
   ========================================================================== */

export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  className,
  elevation = 'level-2',
  hasGradient = true,
  hasNoise = true,
}) => {
  const glassLevel = {
    level-1: 'glass-level-1',
    level-2: 'glass-level-2',
    level-3: 'glass-level-3',
    level-4: 'glass-level-4',
    level-5: 'glass-level-5',
  }[elevation];

  return (
    <div
      className=`glass ${glassLevel} ${className}`
      style={{
        background: hasGradient ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.03)',
        backdropFilter: 'blur(20px) saturate(150%)',
        '-webkit-backdrop-filter': 'blur(20px) saturate(150%)',
      }
      }
    >
      {children}
    </div>
  );
};

/* ==========================================================================
   GlassCard — CSS
   ========================================================================== */

export default GlassCard.CSS = `
.glass-card {
  background: rgba(255, 255, 255, 0.05);
  backdrop-filter: blur(20px) saturate(150%);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  transition: transform 0.2s, box-shadow 0.2s;
}

.glass-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--elevation-glass-3);
}

.glass-card:focus-visible {
  outline: 2px solid var(--accent-cyan);
  outline-offset: 2px;
}
`;