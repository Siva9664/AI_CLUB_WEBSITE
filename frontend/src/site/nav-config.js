// The public navigation is intentionally exactly these four links; the navbar
// then adds the Dark/Light switch and Login (or the account menu).
export const PUBLIC_NAV = Object.freeze([
  { to: '/', label: 'Home', end: true },
  { to: '/gallery', label: 'Gallery' },
  { to: '/news', label: 'News' },
  { to: '/contact', label: 'Contact Us' },
]);
