/* DARKLINK site — shared JS.
   Used by u.html / r.html: reads the code from the URL path
   (/u/<code> or /r/<code> — served via vercel.json rewrites)
   and wires the download / open-in-app / web buttons. */
(function () {
  "use strict";

  // Footer year
  document.querySelectorAll("[data-year]").forEach(function (el) {
    el.textContent = new Date().getFullYear();
  });

  // Parse /u/<code> or /r/<code> from the path.
  var m = window.location.pathname.match(/^\/(u|r)\/([^\/?#]+)\/?$/);
  if (!m) return;
  var kind = m[1]; // "u" = profile, "r" = invite
  var code = decodeURIComponent(m[2]);

  // Show the code everywhere it is referenced.
  document.querySelectorAll("[data-share-code]").forEach(function (el) {
    el.textContent = code;
  });

  // Deep link into the installed app.
  // TODO: keep in sync with the app's linking scheme (darklink://).
  var deepLink = kind === "r"
    ? "darklink://register?ref=" + encodeURIComponent(code)
    : "darklink://user/" + encodeURIComponent(code);
  document.querySelectorAll("[data-open-app]").forEach(function (el) {
    el.setAttribute("href", deepLink);
  });

  // View the same destination on the web app.
  // TODO: this web-app URL will change to the Vercel web-app URL
  // once the web app moves off GitHub Pages.
  var webUrl = kind === "r"
    ? "https://mohamedabdo621.github.io/Darklink1/register?ref=" + encodeURIComponent(code)
    : "https://mohamedabdo621.github.io/Darklink1/user/" + encodeURIComponent(code);
  document.querySelectorAll("[data-view-web]").forEach(function (el) {
    el.setAttribute("href", webUrl);
  });
})();
