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

  if (!/^\/login(?:\/|$)/.test(location.pathname)) {
    try {
      const hasSignedInAccount =
        localStorage.getItem("foxurl.signin.email") ||
        localStorage.getItem("foxurl.signin.subject");
      if (hasSignedInAccount) {
        const touchAccount = () => {
          try {
            window.FoxURLAccountHistory.touchCurrentAccount();
          } catch (error) {
            console.error("FoxURL could not update saved-account activity:", error);
          }
        };
        if (window.FoxURLAccountHistory) {
          touchAccount();
        } else {
          const accountHistoryScript = document.createElement("script");
          accountHistoryScript.src = "/login/account-history.js";
          accountHistoryScript.onload = touchAccount;
          accountHistoryScript.onerror = () => {
            console.error("FoxURL saved-account activity script failed to load.");
          };
          document.head.appendChild(accountHistoryScript);
        }
      }
    } catch (error) {
      console.error("FoxURL could not read saved-account activity:", error);
    }
  }
})();