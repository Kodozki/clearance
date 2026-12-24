// Moving the windows on the settings page: drag one by its title, or focus the
// dots next to the title and use the arrow keys.
import { cleanLayout } from './lib.js';

const board = document.querySelector('.board');
const cols = [...board.querySelectorAll('.col')];
const nameOf = (panel) => panel.id.slice(2);
const read = () => cols.map((col) => [...col.querySelectorAll(':scope > .panel')].map(nameOf));
const DEFAULT = read();
const resetButton = document.getElementById('resetLayout');
let saved = DEFAULT;
let drag = null;

/** Puts every window where it was last left. */
export function placePanels(raw = saved) {
  saved = cleanLayout(raw, DEFAULT);
  saved.forEach((names, i) => names.forEach((name) => cols[i].append(document.getElementById('p-' + name))));
  showReset();
}

function showReset() {
  resetButton.classList.toggle('hidden', JSON.stringify(saved) === JSON.stringify(DEFAULT));
}

function save() {
  // The hub window can be outside the columns, so fill in anything missing.
  saved = cleanLayout(read(), DEFAULT);
  chrome.storage.local.set({ layout: saved });
  showReset();
}

resetButton.addEventListener('click', () => {
  chrome.storage.local.remove('layout');
  placePanels(DEFAULT);
});

/** Puts `node` where the pointer is: the nearest column, above the first window whose middle is lower. */
function putAt(node, x, y) {
  const far = (r) => Math.max(r.left - x, 0, x - r.right) + Math.max(r.top - y, 0, y - r.bottom);
  const col = cols.reduce((a, b) => (far(b.getBoundingClientRect()) < far(a.getBoundingClientRect()) ? b : a));
  const next = [...col.children].find((c) => {
    if (c === node || c === drag.panel) return false;
    const r = c.getBoundingClientRect();
    return y < r.top + r.height / 2;
  }) || null;
  const after = node.nextElementSibling === drag.panel ? drag.panel.nextElementSibling : node.nextElementSibling;
  if (node.parentElement !== col || after !== next) col.insertBefore(node, next);
}

function lift() {
  const { panel } = drag;
  const r = panel.getBoundingClientRect();
  drag.dx = drag.startX - r.left;
  drag.dy = drag.startY - r.top;
  drag.slot = document.createElement('div');
  drag.slot.className = 'slot';
  drag.slot.style.height = r.height + 'px';
  panel.before(drag.slot);
  panel.style.width = r.width + 'px';
  panel.classList.add('lifted', 'placed');
  document.body.classList.add('arranging');
  drag.frame = requestAnimationFrame(follow);
}

/** Every frame, so the page can keep scrolling while the pointer rests near an edge. */
function follow() {
  if (!drag || !drag.slot) return;
  const { panel, x, y } = drag;
  const edge = 90;
  if (y < edge) scrollBy(0, (y - edge) / 6);
  else if (y > innerHeight - edge) scrollBy(0, (y - innerHeight + edge) / 6);
  panel.style.left = x - drag.dx + 'px';
  panel.style.top = y - drag.dy + 'px';
  putAt(drag.slot, x, y);
  drag.frame = requestAnimationFrame(follow);
}

function drop(keep) {
  if (!drag) return;
  const { panel, slot, home, homeNext, frame } = drag;
  if (slot) {
    if (keep) putAt(slot, drag.x, drag.y);
    cancelAnimationFrame(frame);
    if (keep) slot.replaceWith(panel);
    else { slot.remove(); home.insertBefore(panel, homeNext); }
    panel.classList.remove('lifted');
    panel.removeAttribute('style');
    document.body.classList.remove('arranging');
  }
  drag = null;
  if (slot && keep) save();
}

function nudge(panel, key) {
  const col = panel.parentElement;
  const i = cols.indexOf(col);
  if (key === 'ArrowUp' && panel.previousElementSibling) panel.previousElementSibling.before(panel);
  else if (key === 'ArrowDown' && panel.nextElementSibling) panel.nextElementSibling.after(panel);
  else if (key === 'ArrowLeft' && i > 0) cols[i - 1].insertBefore(panel, cols[i - 1].children[[...col.children].indexOf(panel)] || null);
  else if (key === 'ArrowRight' && i < cols.length - 1) cols[i + 1].insertBefore(panel, cols[i + 1].children[[...col.children].indexOf(panel)] || null);
  else return;
  panel.classList.add('placed');
  save();
  panel.querySelector('.grip').focus();
  panel.scrollIntoView({ block: 'nearest' });
}

for (const panel of document.querySelectorAll('.panel')) {
  const title = panel.querySelector('h2');
  const movable = () => panel.parentElement.classList.contains('col') && !document.body.classList.contains('guiding');
  const grip = document.createElement('button');
  grip.className = 'grip';
  grip.title = 'Drag to move, or use the arrow keys';
  grip.setAttribute('aria-label', 'Move ' + title.firstChild.textContent + ' with the arrow keys');
  title.prepend(grip);
  grip.addEventListener('keydown', (e) => {
    if (!/^Arrow/.test(e.key) || drag || !movable()) return;
    e.preventDefault();
    nudge(panel, e.key);
  });
  title.addEventListener('pointerdown', (e) => {
    if (drag || e.button !== 0 || e.target.closest('.ask') || !movable()) return;
    drag = { panel, id: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, home: panel.parentElement, homeNext: panel.nextElementSibling };
    title.setPointerCapture(e.pointerId);
  });
  title.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (!drag.slot && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 5) lift();
  });
  title.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.id) drop(true); });
  title.addEventListener('pointercancel', () => drop(false));
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) drop(false); });
