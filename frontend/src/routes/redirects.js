// Retired public URLs → Home anchors (or the closest page).
export const RETIRED_REDIRECTS = Object.freeze({
  '/about': '/#about',
  '/events': '/#events',
  '/achievements': '/#achievements',
  '/projects': '/#projects',
  '/team': '/#team',
  '/research': '/#domains',
  '/guests': '/#events',
  '/home': '/',
  '/contact-us': '/contact',
  '/assessment': '/login',
});

export function hashTarget(to) {
  const [pathname, hash] = to.split('#');
  return hash ? { pathname: pathname || '/', hash: `#${hash}` } : to;
}
