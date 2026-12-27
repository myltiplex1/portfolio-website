// Dark mode switch. The choice is remembered in the visitor's own browser.
const root = document.documentElement;
const themeButton = document.querySelector(".theme");
const showTheme = () => {
  themeButton.textContent = root.dataset.theme === "dark" ? "Light mode" : "Dark mode";
};
themeButton.addEventListener("click", () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch (e) {}
  showTheme();
});
showTheme();

// Videos play only while they are on screen, and each one has its own pause button.
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const watcher = new IntersectionObserver((items) => {
  for (const { target, isIntersecting } of items) {
    if (isIntersecting && !target.stopped) target.play().catch(() => {});
    else target.pause();
  }
}, { threshold: 0.3 });

for (const video of document.querySelectorAll("video")) {
  const button = video.parentElement.querySelector(".pause");
  video.stopped = calm;
  const label = () => { button.textContent = video.paused ? "Play" : "Pause"; };
  video.addEventListener("play", label);
  video.addEventListener("pause", label);
  button.addEventListener("click", () => {
    video.stopped = !video.paused;
    if (video.paused) video.play(); else video.pause();
  });
  label();
  watcher.observe(video);
}

// Project filter
const filters = document.querySelectorAll(".filters button");
for (const button of filters) {
  button.addEventListener("click", () => {
    for (const other of filters) other.setAttribute("aria-pressed", String(other === button));
    document.querySelector(".grid").classList.toggle("all", button.value === "all");
    for (const card of document.querySelectorAll(".grid article")) {
      card.hidden = button.value !== "all" && !card.dataset.kind.split(" ").includes(button.value);
    }
  });
}
