import React from 'react';
import './Avatar.css';

/* ==========================================================================
   Avatar — AI Club Website
   A circular avatar component for user identification
   ========================================================================== */

const AvatarProps = {
  src: string,
  children: React.ReactNode,
  size: 'sm' | 'md' | 'lg' | 'xl',
  shape: 'circle' | 'square',
  hasBorder: boolean,
  hasInitials: boolean,
  initials: string,
  onError: () => void,
}

/* ==========================================================================
   Avatar — RENDER
   ========================================================================== */

export const Avatar: React.FC<AvatarProps> = ({
  src,
  children,
  size = 'md',
  shape = 'circle',
  hasBorder = false,
  hasInitials = true,
  initials,
  onError,
}) => {
  const sizeStyles = {
    sm: '40px',
    md: '64px',
    lg: '128px',
    xl: '256px',
  }[size];

  const shapeClass = shape === 'circle' ? 'avatar-circle' : 'avatar-square';

  return (
    <div
      className=`avatar ${shapeClass} ${hasBorder ? 'has-border' : ''}`
      style={{
        width: sizeStyles,
        height: sizeStyles,
      }
      }
      onError={onError}
    >
      {src
        ? <img
            src={src}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              borderRadius: shape === 'circle' ? '50%' : 0,
              objectFit: 'cover',
            }}
          />
          : children
          ? children
          : hasInitials && initials
          ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: var(--text-primary),
                fontWeight: 600,
              }}
            >
              {initials}
            </div>
          )
          : null}
    </div>
  );
};

/* ==========================================================================
   Avatar — CSS
   ========================================================================== */

export default Avatar.CSS = `
/* Avatar base */
.avatar {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: var(--radius-full);
}

.avatar-circle {
  border-radius: var(--radius-full);
}

.avatar-square {
  border-radius: var(--radius-md);
}

.has-border .avatar {
  border: 2px solid var(--border-glass);
}

/* Avatar size */
.avatar-sm { width: var(--avatar-sm); height: var(--avatar-sm); }
.avatar-md { width: var(--avatar-md); height: var(--avatar-md); }
.avatar-lg { width: var(--avatar-lg); height: var(--avatar-lg); }
.avatar-xl { width: var(--avatar-xl); height: var(--avatar-xl); }

/* Avatar initials */
.avatar-initials {
  font-weight: 600;
  color: var(--text-primary);
  font-size: calc(var(--avatar-sm) * 0.4);
}

/* Avatar with image */
.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: var(--radius-full);
}

/* Avatar border */
.has-border .avatar {
  border: 2px solid var(--border-glass);
}
EOF\n"