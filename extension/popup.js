import { clockLabel, breakInfo } from './lib.js';
import { getState, refreshState, onStateChange, renderItems, ago, renderStreak, renderApplied, openOptions, startTestBlock, isTesting, startBreak, endBreak, timeLabel } from './ui.js';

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
      $('summary').textContent = 'Nothing blocks after ' + clockLabel(status.freeAfter) + '. Blocking starts again at 6 AM.';
    }
    renderItems($('items'), status.items || [], 4);
  }
  renderStreak($('streak'), state.configured ? (state.status || {}).streak : null);
  renderApplied($('applied'), state.configured ? (state.status || {}).applied : null);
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
$('settings').addEventListener('click', openOptions);
$('test').addEventListener('click', async () => render(await startTestBlock()));

getState().then(render);
onStateChange(() => getState().then(render));
