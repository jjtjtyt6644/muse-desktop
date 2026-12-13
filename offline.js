// Offline screen: count down, then go back to Muse. Retries at once when the
// connection returns or when "Try now" is clicked. Main process sets the delay.
const HOME = 'https://muse.ai';
const params = new URLSearchParams(location.search);
const delay = Math.max(2, Math.min(60, Number(params.get('delay')) || 5));
const accent = params.get('accent');
if (/^#[0-9a-f]{6}$/i.test(accent || '')) document.documentElement.style.setProperty('--accent', accent);

const bar = document.getElementById('bar');
const count = document.getElementById('count');
const start = Date.now();
let gone = false;
const go = () => { if (gone) return; gone = true; document.getElementById('msg').textContent = 'Reconnecting…'; location.replace(HOME); };

bar.style.transition = `transform ${delay}s linear`;
requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = 'scaleX(1)'; }));
const tick = () => {
  const left = Math.ceil(delay - (Date.now() - start) / 1000);
  if (left <= 0) return go();
  count.textContent = left + 's';
  setTimeout(tick, 250);
};
tick();
document.getElementById('retry').addEventListener('click', go);
window.addEventListener('online', go);
