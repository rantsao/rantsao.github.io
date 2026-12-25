'use strict';
/* 深浅色：自动（跟随系统）/ 浅色 / 深色。放在最前面执行，避免打开时闪一下。 */
const Theme = {
  night: null,   // 安卓 app 会直接告诉我们系统现在是不是深色；浏览器里用不到
  media: matchMedia('(prefers-color-scheme: dark)'),
  get() { try { return localStorage.getItem('studio-theme') || 'auto'; } catch { return 'auto'; } },
  set(v) { try { v === 'auto' ? localStorage.removeItem('studio-theme') : localStorage.setItem('studio-theme', v); } catch {} this.apply(); },
  dark() { const t = this.get(); return t === 'auto' ? this.night ?? this.media.matches : t === 'dark'; },
  apply() {
    const dark = this.dark(), auto = this.get() === 'auto' && this.night === null, root = document.documentElement;
    if (auto) delete root.dataset.theme; else root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#1c1a17' : '#efe8d9';
    try { window.AntouShell?.bars(dark); } catch {}   // 安卓 app：状态栏跟着变
  }
};
window.setSystemNight = v => { Theme.night = v; Theme.apply(); };
Theme.media.addEventListener('change', () => Theme.apply());
addEventListener('storage', e => { if (e.key === 'studio-theme') Theme.apply(); });
Theme.apply();
