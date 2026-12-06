// Brand configuration — the single place to swap the club logo.
//
// The official logo is still being chosen (candidates in /public:
// ai-club-new-logo.png, ai-club-new-logo1.png, ai-club-emblem.png). The site
// keeps the CURRENT logo with the emblem as fallback. To change it, edit LOGO
// (and regenerate optimized derivatives with `node scripts/brand-derivatives.mjs`
// after pointing that script at the new file).
export const LOGO = Object.freeze({
  src: '/ai-club-new-logo.png',
  // Optimized derivatives of `src` (aspect ratio preserved, sized by height).
  derivatives: { webp: ['/brand/logo-64.webp', '/brand/logo-128.webp', '/brand/logo-256.webp'], png: '/brand/logo-128.png' },
  fallback: '/ai-club-emblem.png',
  aspectRatio: 1287 / 1222,
  // When true, a `logo_url` published through GET /api/v1/public/site overrides `src`.
  allowApiOverride: true,
});

export const CLUB_NAME = 'SIET AI Club';
export const INSTITUTION = 'Sri Shakthi Institute of Engineering and Technology';
export const LOCATION = 'Coimbatore, Tamil Nadu, India';
