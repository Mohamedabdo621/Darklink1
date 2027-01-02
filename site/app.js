/* DARKLINK site — shared JS.
   Used by u.html / r.html / post.html: reads the code from the URL path
   (/u/<code>, /r/<code> or /post/<id> — served via _redirects/vercel.json)
   and wires the download / open-in-app buttons. */
(function () {
  "use strict";

  // Footer year
  document.querySelectorAll("[data-year]").forEach(function (el) {
    el.textContent = new Date().getFullYear();
  });

  // Parse /u/<code>, /r/<code> or /post/<id> from the path.
  var m = window.location.pathname.match(/^\/(u|r|post)\/([^\/?#]+)\/?$/);
  if (!m) return;
  var kind = m[1]; // "u" = profile, "r" = invite, "post" = post
  var code = decodeURIComponent(m[2]);

  // Show the code everywhere it is referenced.
  document.querySelectorAll("[data-share-code]").forEach(function (el) {
    el.textContent = code;
  });

  // Deep link into the installed app.
  // TODO: keep in sync with the app's linking scheme (darklink://).
  // Post deep link is real: src/app/post/[id].tsx reads `id` from the
  // route params, and Expo Router maps darklink://post/<id> to it.
  var storyId = new URLSearchParams(window.location.search).get("s");
  var deepLink = kind === "story"
    ? "darklink://story-viewer?userId=" + encodeURIComponent(code) +
      (storyId ? "&storyId=" + encodeURIComponent(storyId) : "")
    : kind === "r"
    ? "darklink://register?ref=" + encodeURIComponent(code)
    : kind === "post"
      ? "darklink://post/" + encodeURIComponent(code)
      : "darklink://user/" + encodeURIComponent(code);
  document.querySelectorAll("[data-open-app]").forEach(function (el) {
    el.setAttribute("href", deepLink);
  });
})();
