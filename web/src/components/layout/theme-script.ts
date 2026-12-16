// Runs in <head> before the page paints: applies the theme saved by the settings screen
// ("bijli.theme": "system", "light" or "dark", stored as JSON) or the device's own.
export const THEME_SCRIPT = `(function(){try{var t=JSON.parse(localStorage.getItem("bijli.theme")||'"system"');var d=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";}catch(e){}})();`;
