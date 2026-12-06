/* Theme pre-paint: applies the saved theme (or the system preference) before
   the first frame so there is no light/dark flash. Kept external so the
   Content-Security-Policy can use script-src 'self' without 'unsafe-inline'. */
(function () {
  var theme = 'dark';
  try {
    var saved = window.localStorage.getItem('aiclub-theme');
    if (saved === 'dark' || saved === 'light') theme = saved;
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) theme = 'light';
  } catch (error) {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) theme = 'light';
  }
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;
})();
