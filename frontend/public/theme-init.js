/* Pre-paint theme bootstrap.
 *
 * External (not inline) so it works under the CSP `script-src 'self'` in
 * infra/nginx.conf. Reads the same localStorage key as frontend/src/lib/theme.ts
 * (THEME_STORAGE_KEY = "mystore:theme") and sets data-theme on <html> before
 * first paint so dark-mode users never see a light flash.
 */
(function () {
  try {
    var pref = null;
    try {
      pref = window.localStorage.getItem("mystore:theme");
    } catch (e) {
      pref = null;
    }
    var dark;
    if (pref === "dark") {
      dark = true;
    } else if (pref === "light") {
      dark = false;
    } else {
      dark = Boolean(
        window.matchMedia &&
          window.matchMedia("(prefers-color-scheme: dark)").matches,
      );
    }
    var root = document.documentElement;
    root.setAttribute("data-theme", dark ? "dark" : "light");
    root.style.colorScheme = dark ? "dark" : "light";
  } catch (e) {
    /* Never block the app shell for a theme preference. */
  }
})();
