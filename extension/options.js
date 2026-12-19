import { isValidHubUrl, canvasOrigin, cleanSettings } from './lib.js';

const $ = (id) => document.getElementById(id);

chrome.storage.local.get(['hubUrl', 'apiKey', 'settings']).then(({ hubUrl, apiKey, settings }) => {
  const s = cleanSettings(settings);
  $('hubUrl').value = hubUrl || '';
  $('apiKey').value = apiKey || '';
  $('canvasUrl').value = s.canvasUrl.replace(/^https:\/\//, '');
  $('schoolDomain').value = s.schoolDomain;
  $('ignoreSenders').value = s.ignoreSenders.join(', ');
  $('dailyApplications').value = String(s.dailyApplications);
  $('linkedin').checked = s.linkedin;
  $('freeAfter').value = s.freeAfter;
});

function show(text, ok) {
  $('result').textContent = text;
  $('result').className = ok ? 'ok' : 'error';
}

$('save').addEventListener('click', async () => {
  const hubUrl = $('hubUrl').value.trim();
  const apiKey = $('apiKey').value.trim();
  const canvasUrl = canvasOrigin($('canvasUrl').value);
  const domain = $('schoolDomain').value.trim().replace(/^@/, '').toLowerCase();
  const daily = Number($('dailyApplications').value || 0);
  if (!isValidHubUrl(hubUrl)) return show('The hub URL should be a script.google.com link ending in /exec.', false);
  if (!apiKey) return show('Paste the API key too.', false);
  if (canvasUrl === null) return show('That Canvas address does not look right. Try something like canvas.yourschool.edu.', false);
  if (domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return show('The school email ending should look like yourschool.edu.', false);
  if (!Number.isInteger(daily) || daily < 0 || daily > 20) return show('Applications per day should be a whole number from 0 to 20.', false);

  // Chrome only lets Clearance read your Canvas after you allow it here, and
  // it has to be asked right after the click.
  if (canvasUrl) {
    const granted = await chrome.permissions.request({ origins: [canvasUrl + '/*'] });
    if (!granted) return show('Clearance needs permission to read ' + canvasUrl + ' to check Canvas.', false);
  }

  const settings = cleanSettings({
    canvasUrl,
    schoolDomain: domain,
    ignoreSenders: $('ignoreSenders').value.split(/[,\s]+/).filter(Boolean),
    dailyApplications: daily,
    linkedin: $('linkedin').checked,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    freeAfter: $('freeAfter').value,
  });
  $('save').disabled = true;
  show('Testing…', true);
  await chrome.storage.local.set({ hubUrl, apiKey, settings });
  const state = await chrome.runtime.sendMessage({ type: 'refresh' });
  $('save').disabled = false;
  if (state.lastError) return show('Saved, but the test failed: ' + state.lastError, false);
  const problems = [state.settingsError, state.canvasError, state.linkedinError].filter(Boolean);
  if (problems.length) return show('Saved, but: ' + problems.join(' '), false);
  const s = state.status;
  if (s.freeAfter) return show('Working. It is free time now, so nothing is blocked until midnight.', true);
  show(s.blocked ? 'Working. ' + s.items.length + ' item(s) need attention, so YouTube, X and Instagram are blocked.' : 'Working. You are clear right now.', true);
});
