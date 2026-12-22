import {
  isValidHubUrl, canvasOrigin, cleanSettings, HUB_TEMPLATE_URL, cleanSites, siteFromInput, siteOrigins, rankHistory, MAX_SITES,
  parseProject, projectOrigins, MAX_PROJECTS, suggestProjects, cleanHosts, cleanBreakMinutes,
} from './lib.js';

const $ = (id) => document.getElementById(id);

chrome.storage.local.get(['hubUrl', 'apiKey', 'settings', 'sites', 'figmaToken', 'githubToken', 'projectProgress', 'breakMinutes']).then(({ hubUrl, apiKey, settings, sites: saved, figmaToken, githubToken, projectProgress, breakMinutes }) => {
  const s = cleanSettings(settings);
  sites = cleanSites(saved);
  renderSites();
  $('hubUrl').value = hubUrl || '';
  $('apiKey').value = apiKey || '';
  showHub(!!(hubUrl && apiKey));
  $('canvasUrl').value = s.canvasUrl.replace(/^https:\/\//, '');
  $('schoolDomain').value = s.schoolDomain;
  $('ignoreSenders').value = s.ignoreSenders.join(', ');
  $('dailyApplications').value = String(s.dailyApplications);
  $('linkedin').checked = s.linkedin;
  $('tasks').checked = s.tasks;
  $('replies').checked = s.replies;
  $('freeAfter').value = s.freeAfter;
  $('breakMinutes').value = String(cleanBreakMinutes(breakMinutes));
  $('githubUser').value = s.githubUser;
  $('figmaToken').value = figmaToken || '';
  $('githubToken').value = githubToken || '';
  s.projects.forEach(addProjectRow);
  updateAccounts();
  $('workMinutes').value = String(s.workMinutes);
  $('workSites').value = s.workSites.join(', ');
  $('notWorkSites').value = s.notWorkSites.join(', ');
  renderWorkToday(projectProgress);
});

/* ---------- work time ---------- */

/** Lists what counted as work today, so a wrong guess is one click to fix. */
function renderWorkToday(progress) {
  const hosts = Object.entries((progress && progress.workHosts) || {}).sort((a, b) => b[1] - a[1]);
  $('workToday').classList.toggle('hidden', !hosts.length);
  if (!hosts.length) return;
  $('workTodayTitle').textContent = 'Counted as work today, ' + progress.work + ' min in all. Click Not work to stop counting a site, then Save.';
  const list = $('workList');
  list.replaceChildren();
  for (const [host, mins] of hosts.slice(0, 12)) {
    const li = document.createElement('li');
    const site = document.createElement('span');
    site.className = 'site';
    site.textContent = host;
    const m = document.createElement('span');
    m.className = 'mins';
    m.textContent = mins + ' min';
    const b = document.createElement('button');
    b.textContent = 'Not work';
    b.addEventListener('click', () => {
      $('notWorkSites').value = cleanHosts($('notWorkSites').value + ',' + host).join(', ');
      li.remove();
    });
    li.append(site, m, b);
    list.append(li);
  }
}

/* ---------- projects ---------- */

function addProjectRow(project) {
  const li = document.createElement('li');
  li.innerHTML = `
    <div class="prow"><input type="text" class="pname" placeholder="Name, like Squad" maxlength="40"><button class="remove" title="Remove this project">×</button></div>
    <input type="text" class="plink" placeholder="Paste a link: figma.com/design/…, docs.google.com/…, github.com/you/repo, or any site" spellcheck="false">
    <span class="kind"></span>
    <div class="goalrow">
      <select class="pgoal"><option value="edit">Any change today</option><option value="time">Time in Chrome</option></select>
      <input type="number" class="pmin" min="5" max="600" step="5"><span class="pminlabel">minutes</span>
    </div>`;
  const q = (c) => li.querySelector(c);
  q('.pname').value = (project && project.name) || '';
  q('.plink').value = (project && project.url) || '';
  q('.pgoal').value = (project && project.goal) || 'edit';
  q('.pmin').value = String((project && project.minutes) || 30);
  q('.remove').addEventListener('click', () => { li.remove(); updateAccounts(); });
  q('.plink').addEventListener('input', () => { updateRow(li); updateAccounts(); });
  q('.pgoal').addEventListener('change', () => { updateRow(li); updateAccounts(); });
  $('projects').append(li);
  updateRow(li);
}

/** Shows what the link is, and turns off "Any change today" for sites Clearance cannot see edits on. */
function updateRow(li) {
  const q = (c) => li.querySelector(c);
  const text = q('.plink').value.trim();
  const p = parseProject(text);
  const editOption = q('.pgoal option[value=edit]');
  editOption.disabled = !!p && !p.canEdit;
  if (p && !p.canEdit) q('.pgoal').value = 'time';
  q('.kind').textContent = !text ? '' : p ? p.label : 'That does not look like a link';
  q('.kind').classList.toggle('bad', !!text && !p);
  const timed = q('.pgoal').value === 'time';
  q('.pmin').classList.toggle('hidden', !timed);
  q('.pminlabel').classList.toggle('hidden', !timed);
}

function readProjects() {
  return [...document.querySelectorAll('#projects li')].map((li) => ({
    name: li.querySelector('.pname').value.trim(),
    url: li.querySelector('.plink').value.trim(),
    goal: li.querySelector('.pgoal').value,
    minutes: Number(li.querySelector('.pmin').value),
  }));
}

/** Shows the Figma and GitHub fields only when a project needs them. */
function updateAccounts() {
  const edits = readProjects().filter((p) => p.goal === 'edit').map((p) => parseProject(p.url)).filter(Boolean);
  $('figmaRow').classList.toggle('hidden', !edits.some((p) => p.type === 'figma'));
  $('githubRow').classList.toggle('hidden', !edits.some((p) => p.type === 'github'));
  const full = document.querySelectorAll('#projects li').length >= MAX_PROJECTS;
  $('addProject').classList.toggle('hidden', full);
  $('suggestProjects').classList.toggle('hidden', full);
}

$('suggestProjects').addEventListener('click', async () => {
  const granted = await chrome.permissions.request({ permissions: ['history'] });
  if (!granted) return show('Chrome needs your OK to look at your history for project ideas.', false);
  $('suggestProjects').disabled = true;
  const items = await chrome.history.search({ text: '', startTime: Date.now() - 21 * 86400000, maxResults: 10000 });
  $('suggestProjects').disabled = false;
  $('suggestProjects').textContent = 'Suggest again';
  const found = suggestProjects(items, readProjects(), { figmaToken: $('figmaToken').value.trim(), githubUser: $('githubUser').value.trim() });
  const list = $('projectSuggestions');
  list.replaceChildren();
  list.classList.remove('hidden');
  $('addSuggested').classList.toggle('hidden', !found.length);
  if (!found.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'No Figma files, Google Docs or GitHub repos you opened more than once in the last 3 weeks. Add one by hand, or use Work time.';
    list.append(li);
    return;
  }
  found.forEach((f, i) => {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = String(i);
    box.checked = i < 3;
    const name = document.createElement('span');
    name.className = 'domain';
    name.textContent = f.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = f.label;
    const visits = document.createElement('span');
    visits.className = 'visits';
    visits.textContent = f.visits + ' visits';
    label.append(box, name, tag, visits);
    li.append(label);
    list.append(li);
  });
  $('addSuggested').onclick = () => {
    const picked = [...list.querySelectorAll('input:checked')].map((b) => found[Number(b.value)]);
    const room = MAX_PROJECTS - document.querySelectorAll('#projects li').length;
    picked.slice(0, Math.max(0, room)).forEach((f) => addProjectRow(f));
    updateAccounts();
    list.classList.add('hidden');
    $('addSuggested').classList.add('hidden');
    show(picked.length > room ? 'Added ' + room + '. You can track up to ' + MAX_PROJECTS + ' projects.' : 'Added. Check the goals, then click Save and test.', picked.length <= room);
  };
});

$('addProject').addEventListener('click', () => {
  addProjectRow(null);
  updateAccounts();
  const rows = document.querySelectorAll('#projects li');
  rows[rows.length - 1].querySelector('.pname').focus();
});

/* ---------- connecting the hub ---------- */

/** Connected: hide the steps and show the key for the iPhone. */
function showHub(connected) {
  $('hubSteps').classList.toggle('hidden', connected);
  $('hubConnected').classList.toggle('hidden', !connected);
  $('keyRow').classList.toggle('hidden', !connected && !$('apiKey').value);
}

function connectMessage(text, ok) {
  $('connectResult').textContent = text;
  $('connectResult').className = ok ? 'ok' : 'error';
}

$('openTemplate').addEventListener('click', () => {
  chrome.tabs.create({ url: HUB_TEMPLATE_URL });
});

$('connect').addEventListener('click', async () => {
  const hubUrl = $('hubUrl').value.trim();
  if (!isValidHubUrl(hubUrl)) {
    return connectMessage('That is not the right link. It starts with https://script.google.com/macros/s/ and ends in /exec.', false);
  }
  $('connect').disabled = true;
  connectMessage('Connecting…', true);
  let reply;
  try {
    const res = await fetch(hubUrl + '?pair=1', { cache: 'no-store', redirect: 'follow' });
    reply = await res.json();
  } catch (err) {
    reply = null;
  }
  $('connect').disabled = false;
  if (!reply) {
    return connectMessage('Could not reach the hub. Check that you picked Web app when deploying, and that you copied the Web app URL.', false);
  }
  if (reply.error === 'already_set_up') {
    $('keyRow').classList.remove('hidden');
    $('keyHint').textContent = 'This hub was set up before, so paste its API key here: in the hub, open Project Settings, then Script properties, and copy API_KEY. Then click Save and test at the bottom.';
    return connectMessage('This hub already has a key.', false);
  }
  if (!reply.ok || !reply.key) return connectMessage('The hub did not answer as expected. Try deploying it again.', false);
  $('apiKey').value = reply.key;
  await chrome.storage.local.set({ hubUrl, apiKey: reply.key });
  showHub(true);
  connectMessage('Connected. Pick what to check below, then click Save and test.', true);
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
  if (!apiKey) return show('Connect your hub first, at the top of this page.', false);
  if (canvasUrl === null) return show('That Canvas address does not look right. Try something like canvas.yourschool.edu.', false);
  if (domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return show('The email ending should look like yourschool.edu or yourcompany.com.', false);
  if (!Number.isInteger(daily) || daily < 0 || daily > 20) return show('Applications per day should be a whole number from 0 to 20.', false);
  const projects = readProjects().filter((p) => p.url || p.name);
  for (const p of projects) {
    const parsed = parseProject(p.url);
    if (!parsed) return show('The link for ' + (p.name || 'a project') + ' does not look right. Paste the address from your browser.', false);
    if (p.goal === 'time' && !(Number.isInteger(p.minutes) && p.minutes >= 5 && p.minutes <= 600)) return show('Minutes for ' + (p.name || 'a project') + ' should be from 5 to 600.', false);
  }
  const workMinutes = Number($('workMinutes').value || 0);
  if (!Number.isInteger(workMinutes) || workMinutes < 0 || workMinutes > 720) return show('Minutes of work should be a whole number from 0 to 720.', false);
  const breakMinutes = Number($('breakMinutes').value || 0);
  if (breakMinutes !== 0 && !(Number.isInteger(breakMinutes) && breakMinutes >= 5 && breakMinutes <= 120)) return show('Your break should be from 5 to 120 minutes, or 0 to turn it off.', false);
  const githubUser = $('githubUser').value.trim().replace(/^@/, '');
  const figmaToken = $('figmaToken').value.trim();
  const edits = projects.filter((p) => p.goal === 'edit').map((p) => parseProject(p.url));
  if (edits.some((p) => p.type === 'figma') && !figmaToken) return show('Add a Figma access token so Clearance can see your Figma changes, or switch that project to Time in Chrome.', false);
  if (edits.some((p) => p.type === 'github') && !/^[A-Za-z0-9-]{1,39}$/.test(githubUser)) return show('Add your GitHub username so Clearance can see your pushes.', false);

  // Chrome only lets Clearance read your Canvas, and see which project tab is
  // open, after you allow it here. It has to be asked right after the click.
  const origins = [];
  if (canvasUrl) origins.push(canvasUrl + '/*');
  projects.filter((p) => p.goal === 'time').forEach((p) => origins.push(...projectOrigins(p)));
  // Work time has to see which site is in front, whatever it is.
  const permissions = workMinutes ? ['tabs'] : [];
  if (origins.length || permissions.length) {
    const granted = await chrome.permissions.request({ origins: [...new Set(origins)], permissions });
    if (!granted) return show('Clearance needs your OK to read Canvas and see which site is in front for projects and work time. It stays on this computer.', false);
  }

  const settings = cleanSettings({
    canvasUrl,
    schoolDomain: domain,
    ignoreSenders: $('ignoreSenders').value.split(/[,\s]+/).filter(Boolean),
    dailyApplications: daily,
    linkedin: $('linkedin').checked,
    tasks: $('tasks').checked,
    replies: $('replies').checked,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    freeAfter: $('freeAfter').value,
    projects,
    githubUser,
    workMinutes,
    workSites: $('workSites').value,
    notWorkSites: $('notWorkSites').value,
  });
  $('save').disabled = true;
  show('Testing…', true);
  await chrome.storage.local.set({ hubUrl, apiKey, settings, breakMinutes, figmaToken, githubToken: $('githubToken').value.trim() });
  const state = await chrome.runtime.sendMessage({ type: 'refresh' });
  $('save').disabled = false;
  if (state.lastError) return show('Saved, but the test failed: ' + state.lastError, false);
  const problems = [state.settingsError, state.canvasError, state.linkedinError, state.projectsError].filter(Boolean);
  if (problems.length) return show('Saved, but: ' + problems.join(' '), false);
  const s = state.status;
  if (s.freeAfter) return show('Working. It is free time now, so nothing is blocked until 6 AM.', true);
  show(s.blocked ? 'Working. ' + s.items.length + ' item(s) need attention, so your blocked sites are closed.' : 'Working. You are clear right now.', true);
});
