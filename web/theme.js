// Picks the colours before the first paint. The colours themselves are in style.css, one block per name.
(() => {
  const THEMES = { // the first of each is what you get before picking
    light: [['ivory', 'Ivory'], ['mist', 'Mist'], ['cream', 'Cream'], ['sepia', 'Sepia'], ['blush', 'Blush'], ['newsprint', 'Newsprint']],
    dark: [['forest', 'Forest'], ['charcoal', 'Charcoal'], ['coffee', 'Coffee'], ['midnight', 'Midnight'], ['ink', 'Ink'], ['black', 'Black']],
  };
  const root = document.documentElement;
  const native = window.Native;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const known = (group, name) => (THEMES[group].some(([v]) => v === name) ? name : THEMES[group][0][0]);
  const saved = localStorage.getItem('theme');
  // mode is auto, light or dark. The last light and dark picks are both kept, so auto can switch between them.
  const look = { mode: saved === 'light' || saved === 'dark' ? saved : 'auto', light: known('light', localStorage.getItem('light')), dark: known('dark', localStorage.getItem('dark')) };
  const systemDark = () => (native && native.night ? native.night() : media.matches);

  function apply() {
    const group = look.mode === 'auto' ? (systemDark() ? 'dark' : 'light') : look.mode;
    root.dataset.theme = look[group];
    const paper = getComputedStyle(root).getPropertyValue('--paper').trim();
    document.querySelector('meta[name=theme-color]').content = paper;
    // The phone colours its own bars, and starts in this colour next time.
    if (native && native.look) native.look(look[group], paper, group === 'dark');
  }
  function set(change) {
    Object.assign(look, change);
    // Only what was picked is kept, so everything else can follow the defaults.
    for (const [k, v] of Object.entries(change)) localStorage.setItem(k === 'mode' ? 'theme' : k, v);
    apply();
  }
  media.addEventListener('change', apply);
  globalThis.nativeNight = apply; // Android calls this when its dark setting changes
  globalThis.Look = { THEMES, look, set };
  apply();
})();
