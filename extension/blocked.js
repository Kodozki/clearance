import { clockLabel, cleanSites, hostMatches, breakInfo } from './lib.js';
import { getState, refreshState, onStateChange, renderItems, ago, renderStreak, renderApplied, renderDone, isTesting, startBreak, timeLabel } from './ui.js';

const $ = (id) => document.getElementById(id);

// The block rule puts the page you tried to open in the hash.
const original = location.hash.slice(1);
// Only send you back to one of your blocked sites, never anywhere else.
const { sites } = globalThis.chrome && chrome.storage ? await chrome.storage.local.get(['sites']) : {};
function isBlockedSite(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && hostMatches(u.hostname, cleanSites(sites));
  } catch (err) {
    return false;
  }
}
const safeOriginal = isBlockedSite(original) ? original : '';
const siteName = safeOriginal ? new URL(safeOriginal).hostname.replace(/^www\./, '') : '';

function render(state) {
  const status = state.status || { blocked: false, items: [] };
  const testing = isTesting(state);
  const rest = breakInfo(state);
  const blocked = (status.blocked && !rest.on) || testing;
  $('blocked').classList.toggle('hidden', !blocked);
  $('clear').classList.toggle('hidden', blocked);
  $('site').textContent = siteName ? siteName + (blocked ? ' is blocked for now' : ' is open again') : '';
  if (blocked) {
    const items = status.blocked ? status.items : [];
    const n = items.length;
    if (testing && !n) {
      $('heading').textContent = 'Test block';
      $('lead').textContent = "This is what you'll see while something on your list needs you. The test ends on its own in about a minute.";
    } else {
      $('heading').textContent = n === 1 ? 'Finish this first' : 'Finish these ' + n + ' first';
      $('lead').textContent = 'This site opens again once each item below is handled. It checks again every time you open it.';
    }
    renderItems($('items'), items);
  } else if (rest.on) {
    $('clear-title').textContent = 'On break';
    $('clear-lead').textContent = 'Your sites are open until ' + timeLabel(rest.until) + '. Then blocking starts again.';
  } else if (status.freeAfter) {
    $('clear-title').textContent = 'Free time';
    $('clear-lead').textContent = 'Nothing blocks after ' + clockLabel(status.freeAfter) + '. Blocking starts again at ' + clockLabel(status.freeUntil || '06:00') + '.';
  } else if (!state.configured) {
    $('clear-title').textContent = 'Not blocked';
    $('clear-lead').textContent = 'Real blocking starts once the hub is set up in Settings.';
  }
  const used = rest.used && rest.minutes > 0 && status.blocked;
  $('break').classList.toggle('hidden', !(rest.available || used));
  $('break').disabled = !rest.available;
  $('break').textContent = rest.available ? 'Take a ' + rest.minutes + ' min break' : "Today's break is used";
  renderStreak($('streak'), state.configured ? status.streak : null);
  renderApplied($('applied'), state.configured ? status.applied : null);
  renderDone($('done'), state.configured && state.status ? state.status.done : null);
  $('checked').textContent = state.configured ? 'Last checked ' + ago(state.lastOkAt) : '';
  const problems = [];
  if (state.lastError) problems.push('Could not reach the hub: ' + state.lastError);
  if (state.configured && state.canvasError) problems.push(state.canvasError);
  if (state.configured && state.linkedinError) problems.push(state.linkedinError);
  if (state.configured && state.projectsError) problems.push(state.projectsError);
  if (state.configured && state.settingsError) problems.push('Settings did not reach the hub: ' + state.settingsError);
  $('error').textContent = problems.join(' ');
  $('error').classList.toggle('hidden', !problems.length);
}

// A fresh check, so finishing something unlocks right away instead of at
// the next 5 minute timer.
async function checkNow() {
  const btn = $('check');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    const state = await refreshState();
    render(state);
    return state;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Check again';
  }
}

$('check').addEventListener('click', checkNow);

$('break').addEventListener('click', async () => {
  const state = await startBreak();
  render(state);
  if (breakInfo(state).on && safeOriginal) location.replace(safeOriginal);
});

$('continue').addEventListener('click', () => {
  location.href = safeOriginal || 'https://www.google.com/';
});

// Check as soon as the page opens. If everything is done, go on to the
// site you were opening.
const RECENT_MS = 20 * 1000;
getState().then(async (state) => {
  render(state);
  if (!state.configured || isTesting(state)) return;
  if (breakInfo(state).on) {
    if (safeOriginal) location.replace(safeOriginal);
    return;
  }
  const fresh = state.lastOkAt && Date.now() - state.lastOkAt < RECENT_MS;
  const after = fresh ? state : await checkNow();
  const clear = after && after.status && !after.status.blocked && !isTesting(after);
  if (clear && safeOriginal) location.replace(safeOriginal);
});
onStateChange(() => getState().then(render));
// The test ends on a timer, so re-check the page every few seconds.
setInterval(() => getState().then(render), 5000);
