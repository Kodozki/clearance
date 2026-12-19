import {
  isValidHubUrl, canvasOrigin, cleanSettings, cleanSites, siteFromInput, siteOrigins, rankHistory, MAX_SITES,
} from './lib.js';

const $ = (id) => document.getElementById(id);

chrome.storage.local.get(['hubUrl', 'apiKey', 'settings', 'sites']).then(({ hubUrl, apiKey, settings, sites: saved }) => {
  const s = cleanSettings(settings);
  sites = cleanSites(saved);
  renderSites();
  $('hubUrl').value = hubUrl || '';
  $('apiKey').value = apiKey || '';
  $('canvasUrl').value = s.canvasUrl.replace(/^https:\/\//, '');
  $('schoolDomain').value = s.schoolDomain;
  $('ignoreSenders').value = s.ignoreSenders.join(', ');
  $('dailyApplications').value = String(s.dailyApplications);
  $('linkedin').checked = s.linkedin;
  $('tasks').checked = s.tasks;
  $('freeAfter').value = s.freeAfter;
});

/* ---------- blocked sites ---------- */

let sites = [];

function renderSites() {
  const list = $('sites');
  list.replaceChildren();
  if (!sites.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No sites yet, so nothing gets blocked';
    list.append(li);
  }
  for (const site of sites) {
    const li = document.createElement('li');
    li.textContent = site;
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = 'Stop blocking ' + site;
    x.addEventListener('click', () => saveSites(sites.filter((s) => s !== site)));
    li.append(x);
    list.append(li);
  }
}

function siteError(text) {
  $('siteError').textContent = text || '';
  $('siteError').classList.toggle('hidden', !text);
}

/** Saves the list. New sites need Chrome's OK first, asked right after the click. */
async function addSites(added) {
  added = added.filter((s) => !sites.includes(s));
  if (!added.length) return true;
  if (sites.length + added.length > MAX_SITES) {
    siteError('You can block up to ' + MAX_SITES + ' sites.');
    return false;
  }
  const granted = await chrome.permissions.request({ origins: siteOrigins(added) });
  if (!granted) {
    siteError('Chrome needs your OK before Clearance can block ' + added.join(', ') + '.');
    return false;
  }
  await saveSites(sites.concat(added));
  return true;
}

async function saveSites(next) {
  sites = cleanSites(next);
  siteError('');
  renderSites();
  await chrome.storage.local.set({ sites });
}

$('addSite').addEventListener('click', async () => {
  const site = siteFromInput($('newSite').value);
  if (!site) return siteError('That does not look like a website. Try something like reddit.com.');
  if (await addSites([site])) $('newSite').value = '';
});
$('newSite').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('addSite').click();
});

$('suggest').addEventListener('click', async () => {
  const granted = await chrome.permissions.request({ permissions: ['history'] });
  if (!granted) return siteError('Chrome needs your OK to look at your history for suggestions.');
  $('suggest').disabled = true;
  $('suggest').textContent = 'Looking…';
  const items = await chrome.history.search({ text: '', startTime: Date.now() - 30 * 86400000, maxResults: 10000 });
  const s = cleanSettings((await chrome.storage.local.get(['settings'])).settings);
  const skip = [s.canvasUrl && new URL(s.canvasUrl).hostname, s.schoolDomain];
  const found = rankHistory(items, sites, skip);
  $('suggest').disabled = false;
  $('suggest').textContent = 'Suggest again';
  renderSuggestions(found);
});

function renderSuggestions(found) {
  const list = $('suggestions');
  list.replaceChildren();
  list.classList.remove('hidden');
  $('addChecked').classList.toggle('hidden', !found.length);
  if (!found.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'Nothing new to suggest. Your most visited sites are already blocked or look like work.';
    list.append(li);
    return;
  }
  for (const f of found) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = f.domain;
    box.checked = f.suggested;
    const name = document.createElement('span');
    name.className = 'domain';
    name.textContent = f.domain;
    label.append(box, name);
    if (f.suggested) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'Time sink';
      label.append(tag);
    }
    const visits = document.createElement('span');
    visits.className = 'visits';
    visits.textContent = f.visits + ' visits';
    label.append(visits);
    li.append(label);
    list.append(li);
  }
}

$('addChecked').addEventListener('click', async () => {
  const boxes = [...document.querySelectorAll('#suggestions input:checked')];
  if (!boxes.length) return siteError('Check at least one site first.');
  if (await addSites(boxes.map((b) => b.value))) {
    boxes.forEach((b) => b.closest('li').remove());
    if (!document.querySelector('#suggestions input')) {
      $('suggestions').classList.add('hidden');
      $('addChecked').classList.add('hidden');
    }
  }
});

/* ---------- the rest of the settings ---------- */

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
  if (domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return show('The email ending should look like yourschool.edu or yourcompany.com.', false);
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
    tasks: $('tasks').checked,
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
  show(s.blocked ? 'Working. ' + s.items.length + ' item(s) need attention, so your blocked sites are closed.' : 'Working. You are clear right now.', true);
});
