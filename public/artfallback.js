/* If a /art/*.webp image is missing, show a clean flat icon tile instead (no gradients). */
(() => {
  const MAP = { watch: 'tv', movie: 'clapperboard', screen: 'cast', games: 'gamepad-2', ludo: 'dices', chess: 'crown', draw: 'pencil', ttt: 'x', c4: 'grid', couple: 'heart-handshake', sleep: 'moon', nudge: 'heart', memory: 'camera', schedule: 'calendar-clock', voice: 'mic' };
  function swap(img) {
    const m = img.dataset.art ? [0, img.dataset.art] : (img.getAttribute('src') || '').match(/\/art\/([\w-]+)\./);
    if (!m || img.dataset.fb) return;
    img.dataset.fb = 1;
    const d = document.createElement('div');
    d.className = 'artfb ' + (img.className || '');
    const IMG = { movie: 'movie', screen: 'screen', games: 'games' };
    const EMOJI = { memorygame: '🃏', snakes: '🐍', rps: '✊', wordchain: '🔤' };
    d.innerHTML = EMOJI[m[1]] ? `<span class="artemoji">${EMOJI[m[1]]}</span>` : IMG[m[1]] ? `<i class="ic img i-${IMG[m[1]]}"></i>` : `<svg class="ic"><use href="/icons.svg#i-${MAP[m[1]] || 'sparkles'}"/></svg>`;
    img.replaceWith(d);
  }
  const check = (img) => { if (img.complete && !img.naturalWidth && img.getAttribute('src')?.includes('/art/')) swap(img); };
  document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') swap(e.target); }, true);
  const scan = () => { document.querySelectorAll('img[data-art]').forEach(swap); document.querySelectorAll('img[src*="/art/"]').forEach(check); };
  scan(); document.addEventListener('DOMContentLoaded', scan);
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('load', scan);
})();
