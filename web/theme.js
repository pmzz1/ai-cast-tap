"use strict";
(() => {
  const btn = document.getElementById("themeToggleBtn");
  if (!btn) return;
  const root = document.documentElement;
  const isDark = () => {
    if (root.dataset.theme === "dark") return true;
    if (root.dataset.theme === "light") return false;
    return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  };
  const sync = () => {
    const dark = isDark();
    btn.textContent = dark ? "亮色" : "暗色";
    btn.setAttribute("aria-label", dark ? "切换亮色模式" : "切换暗色模式");
  };
  btn.addEventListener("click", () => {
    root.dataset.theme = isDark() ? "light" : "dark";
    sync();
  });
  sync();
})();
