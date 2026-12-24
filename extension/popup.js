import { clockLabel, breakInfo, finishPhrases, isJobUrl } from './lib.js';
import { getState, refreshState, onStateChange, renderItems, ago, renderStreak, renderApplied, renderDone, openOptions, startTestBlock, isTesting, startBreak, endBreak, timeLabel, moveWorkTabs } from './ui.js';

const $ = (id) => document.getElementById(id);

function render(state) {
  const pill = $('pill');
  if (!state.configured) {
    pill.className = 'pill setup';
    pill.textContent = 'Not set up';
    $('summary').textContent = 'Add your hub URL and API key in Settings to start.';
    $('items').replaceChildren();
  } else {
    const status = state.status || { blocked: false, items: [] };
    pill.className = 'pill ' + (status.blocked ? 'blocked' : 'clear');
    pill.textContent = status.blocked ? 'Blocked' : 'Clear';
    $('summary').textContent = status.blocked
      ? 'Your blocked sites are closed. Handle these and they open again.'
      : 'Everything on your list is handled.';
    if (status.freeAfter) {
      pill.textContent = 'Free time';
      $('summary').textContent = 'Nothing blocks after ' + clockLabel(status.freeAfter) + '. Blocking starts again at ' + clockLabel(status.freeUntil || '06:00') + '.';
    }
    renderItems($('items'), status.items || [], 4);
  }
  renderStreak($('streak'), state.configured ? (state.status || {}).streak : null);
  renderApplied($('applied'), state.configured ? (state.status || {}).applied : null);
  renderDone($('done'), state.configured && state.status ? state.status.done : null);
  const rest = breakInfo(state);
  if (rest.on) {
    pill.className = 'pill clear';
    pill.textContent = 'On break';
    $('summary').textContent = 'Your sites are open until ' + timeLabel(rest.until) + '. Then blocking starts again.';
  }
  const used = rest.used && rest.minutes > 0 && !!(state.status && state.status.blocked);
  $('break').classList.toggle('hidden', !(rest.on || rest.available || used));
  $('break').disabled = !rest.on && !rest.available;
  $('break').dataset.on = rest.on ? '1' : '';
  $('break').textContent = rest.on ? 'End break now' : rest.available ? 'Take a ' + rest.minutes + ' min break' : "Today's break is used";
  if (isTesting(state)) {
    pill.className = 'pill blocked';
    pill.textContent = 'Test block on';
    $('summary').textContent = 'Try opening one of your blocked sites. The test ends in about a minute.';
  }
  const tabs = (n) => n + ' work tab' + (n === 1 ? '' : 's');
  const hidden = state.hiddenTabs ? state.hiddenTabs.count : 0;
  $('work').dataset.type = hidden ? 'show-work' : 'hide-work';
  $('work').textContent = hidden ? 'Bring back ' + tabs(hidden) : 'Hide work tabs';
  $('closeWork').classList.toggle('hidden', !!hidden);
  // Offered for a day, in case closing them was a mistake.
  const closed = state.closedTabs && Date.now() - state.closedTabs.at < 86400000 ? state.closedTabs.tabs.length : 0;
  $('reopenWork').classList.toggle('hidden', !closed);
  $('reopenWork').textContent = 'Reopen ' + tabs(closed) + ' you closed';
  $('checked').textContent = state.configured ? 'Checked ' + ago(state.lastOkAt) : '';
  const problems = [];
  if (state.lastError) problems.push('Could not reach the hub: ' + state.lastError);
  if (state.configured && state.canvasError) problems.push(state.canvasError);
  if (state.configured && state.linkedinError) problems.push(state.linkedinError);
  if (state.configured && state.projectsError) problems.push(state.projectsError);
  if (state.configured && state.settingsError) problems.push('Settings did not reach the hub: ' + state.settingsError);
  $('error').textContent = problems.join(' ');
  $('error').classList.toggle('hidden', !problems.length);
}

$('check').addEventListener('click', async () => {
  $('check').disabled = true;
  $('check').textContent = 'Checking…';
  try {
    render(await refreshState());
  } finally {
    $('check').disabled = false;
    $('check').textContent = 'Check now';
  }
});
$('break').addEventListener('click', async () => render(await ($('break').dataset.on ? endBreak() : startBreak())));
async function workTabs(type) {
  const buttons = [$('work'), $('closeWork'), $('closeSent'), $('reopenWork')];
  buttons.forEach((b) => { b.disabled = true; });
  const reply = (await moveWorkTabs(type)) || {};
  buttons.forEach((b) => { b.disabled = false; });
  const none = reply.count === 0 && (type === 'hide-work' || type === 'close-work');
  let note = reply.error || (none ? 'No work tabs are open. You can change what counts as work in Settings.' : '');
  if (type === 'close-sent' && reply.count !== undefined) {
    const left = reply.left === 1 ? '1 job tab stays open.' : reply.left + ' job tabs stay open.';
    note = (reply.count ? 'Closed ' + reply.count + ' you already sent. ' : 'None of these clearly say they were sent. ') + (reply.left ? left : '');
  }
  $('workNote').textContent = note;
  $('workNote').classList.toggle('hidden', !note);
  render(await getState());
  showCloseSent();
}
/** Only there when a job tab is open and not hidden. */
async function showCloseSent() {
  const { hiddenTabs } = await chrome.storage.local.get(['hiddenTabs']);
  const tabs = await chrome.tabs.query({});
  $('closeSent').classList.toggle('hidden', !!hiddenTabs || !tabs.some((t) => isJobUrl(t.url)));
}
$('closeSent').addEventListener('click', () => workTabs('close-sent'));
$('work').addEventListener('click', () => workTabs($('work').dataset.type));
$('closeWork').addEventListener('click', () => workTabs('close-work'));
$('reopenWork').addEventListener('click', () => workTabs('reopen-work'));
$('settings').addEventListener('click', openOptions);

/** Runs in the page: the short lines you can see on it, and any text you highlighted. */
function readPage() {
  const heading = 'h1,h2,h3,h4,[role=heading],[role=alert],[role=status]';
  const lines = [];
  for (const node of document.querySelectorAll(heading + ',p,span,strong,b,div,li,td')) {
    if (lines.length >= 400) break;
    if (node.querySelector('p,div,li,h1,h2,h3,h4') || !node.checkVisibility()) continue;
    const text = (node.innerText || '').trim();
    if (text && text.length <= 60) lines.push({ text, heading: node.matches(heading) });
  }
  return { lines, selected: String(getSelection()).trim() };
}

// Learns what "done" looks like on a site. The page is only read on this
// click. Settings then opens with the goal filled in, ready to save.
$('teach').addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https?:/.test(tab.url || '')) throw new Error('not a website');
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
    const host = new URL(tab.url).hostname.replace(/^www\./, '');
    await chrome.storage.local.set({ goalDraft: { host, phrases: finishPhrases(result.lines, result.selected), at: Date.now() } });
    openOptions();
    window.close();
  } catch (err) {
    $('error').textContent = 'Open the page a website shows when you finish something, then click this.';
    $('error').classList.remove('hidden');
  }
});
$('test').addEventListener('click', async () => render(await startTestBlock()));

getState().then(render);
showCloseSent();
onStateChange(() => { getState().then(render); showCloseSent(); });
