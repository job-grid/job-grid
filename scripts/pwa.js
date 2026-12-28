let deferredInstallPrompt = null;
function isStandalone() { return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true; }
function showInstallButton() { const button = document.querySelector("[data-job-grid-install]"); if (button) button.hidden = isStandalone() || !deferredInstallPrompt; }
window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); deferredInstallPrompt = event; showInstallButton(); });
window.addEventListener("appinstalled", () => { deferredInstallPrompt = null; showInstallButton(); });
document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-job-grid-install]"); if (!button) return;
  if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; showInstallButton(); return; }
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !isStandalone()) window.alert("To install Job Grid, tap the Share button in Safari, then choose Add to Home Screen.");
});
if ("serviceWorker" in navigator && window.isSecureContext) window.addEventListener("load", () => { navigator.serviceWorker.register("/service-worker.js", {scope:"/"}).catch((error) => console.error("Job Grid offline support could not be enabled.", error)); }, {once:true});
showInstallButton();