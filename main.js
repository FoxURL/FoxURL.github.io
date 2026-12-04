// Shared FoxURL page setup.
(() => {
  "use strict";

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .catch((error) => {
        console.error("FoxURL service worker registration failed:", error);
      });
  }
})();