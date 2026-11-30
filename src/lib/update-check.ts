// Keeps open tabs on the latest version of the app.
// A page that stays open (a phone tab, a laptop tab left for days) keeps running the version it loaded,
// so fixes only reached it after a manual refresh. This checks for a new release every few minutes and
// whenever the tab comes back into view; when one is out, it reloads straight away if the tab is in the
// background, or shows a "Reload" prompt if you're using it.
import { toast } from 'sonner';

const CHECK_EVERY_MS = 5 * 60 * 1000;

function scriptOf(html: string): string | null {
  const m = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/i) || html.match(/src="(\/assets\/index-[^"]+\.js)"/i);
  return m ? m[1] : null;
}

const loaded = (() => {
  const el = document.querySelector('script[type="module"][src]') as HTMLScriptElement | null;
  if (!el) return null;
  try { return new URL(el.src, location.href).pathname; } catch { return el.getAttribute('src'); }
})();

let prompted = false;

async function check() {
  if (!loaded || prompted || import.meta.env.DEV) return;
  try {
    const res = await fetch(`/?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const latest = scriptOf(await res.text());
    if (!latest || latest === loaded) return;
    // Admin tabs in the background reload by themselves; shoppers are only offered a reload.
    if (document.visibilityState === 'hidden' && location.pathname.startsWith('/admin')) { location.reload(); return; }
    prompted = true;
    toast('A new version of the app is available', {
      description: 'Reload to get the latest fixes.',
      duration: Infinity,
      action: { label: 'Reload', onClick: () => location.reload() },
    });
  } catch { /* offline or blocked: try again later */ }
}

export function startUpdateCheck() {
  setInterval(check, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('focus', check);
  setTimeout(check, 30 * 1000);
}
