import {
  isValidHubUrl, canvasOrigin, cleanSettings, HUB_TEMPLATE_URL, cleanSites, siteFromInput, siteOrigins, rankHistory, MAX_SITES,
  parseProject, projectOrigins, MAX_PROJECTS, suggestProjects, cleanHosts, cleanBreakMinutes,
  GOAL_TYPES, MAX_GOALS, goalUser, goalKey, breakInfo, clockLabel,
} from './lib.js';
import { placePanels } from './arrange.js';
import { getState, onStateChange, renderItems, streakText, timeLabel } from './ui.js';

const $ = (id) => document.getElementById(id);

chrome.storage.local.get(['hubUrl', 'apiKey', 'settings', 'sites', 'figmaToken', 'githubToken', 'projectProgress', 'breakMinutes', 'guideSeen', 'layout']).then(({ layout, guideSeen, hubUrl, apiKey, settings, sites: saved, figmaToken, githubToken, projectProgress, breakMinutes }) => {
  const s = cleanSettings(settings);
  sites = cleanSites(saved);
  renderSites();
  $('hubUrl').value = hubUrl || '';
  $('apiKey').value = apiKey || '';
  showHub(!!(hubUrl && apiKey));
  placePanels(layout);
  if (!(hubUrl && apiKey)) $('setup').append($('p-hub'));
  if (!(hubUrl && apiKey) && !guideSeen) showGuide(1);
  $('canvasUrl').value = s.canvasUrl.replace(/^https:\/\//, '');
  $('schoolDomain').value = s.schoolDomain;
  $('ignoreSenders').value = s.ignoreSenders.join(', ');
  if (s.dailyApplications) addGoalRow({ type: 'applications', count: s.dailyApplications });
  s.goals.forEach(addGoalRow);
  $('linkedin').checked = s.linkedin;
  $('tasks').checked = s.tasks;
  $('replies').checked = s.replies;
  $('freeAfter').value = s.freeAfter;
  $('freeUntil').value = s.freeUntil;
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
  showStates();
  showDraft();
});

/* ---------- the screen itself ---------- */

/** Marks each window with whether that check is on, going by what is filled in. */
function showStates() {
  const filled = (id) => $(id).value.trim() !== '';
  const count = (id) => $(id).children.length;
  const states = {
    sites: sites.length || '',
    goals: count('goals') || '',
    projects: count('projects') || '',
    todo: $('tasks').checked,
    work: Number($('workMinutes').value) > 0,
    canvas: filled('canvasUrl'),
    email: filled('schoolDomain') || $('replies').checked,
    linkedin: $('linkedin').checked,
    break: Number($('breakMinutes').value) > 0,
    free: filled('freeAfter'),
  };
  for (const [name, on] of Object.entries(states)) {
    const panel = $('p-' + name);
    panel.classList.toggle('on', !!on);
    panel.querySelector('.state').textContent = !on ? 'Off' : on === true ? 'On' : String(on);
  }
}
// A ? on each window shows what it does.
for (const panel of document.querySelectorAll('.panel')) {
  if (!panel.querySelector('.hint')) continue;
  const name = panel.querySelector('h2').textContent;
  const ask = document.createElement('button');
  ask.className = 'ask';
  ask.textContent = '?';
  ask.title = 'What this does';
  ask.setAttribute('aria-label', 'What ' + name + ' does');
  ask.setAttribute('aria-expanded', 'false');
  ask.addEventListener('click', () => ask.setAttribute('aria-expanded', String(panel.classList.toggle('help'))));
  panel.querySelector('h2').append(ask);
}
for (const type of ['input', 'change']) document.querySelector('main').addEventListener(type, showStates);
for (const id of ['sites', 'goals', 'projects']) new MutationObserver(showStates).observe($(id), { childList: true });

/** The first window: the same answer the popup gives. */
function showNow(state) {
  const status = state.status || {};
  const rest = breakInfo(state);
  const items = state.configured && !status.freeAfter ? status.items || [] : [];
  let look = ['clear', 'Clear', 'Everything on your list is handled.'];
  if (!state.configured) look = ['setup', 'Not set up', 'Connect your hub to start.'];
  else if (rest.on) look = ['clear', 'On break', 'Your sites are open until ' + timeLabel(rest.until) + '.'];
  else if (status.freeAfter) look = ['clear', 'Free time', 'Nothing blocks until ' + clockLabel(status.freeUntil || '06:00') + '.'];
  else if (status.blocked) look = ['blocked', 'Blocked', 'Handle these and your sites open again.'];
  $('p-status').classList.remove('setup', 'clear', 'blocked');
  $('p-status').classList.add(look[0]);
  $('p-status').querySelector('.state').textContent = look[1];
  $('nowText').textContent = look[2];
  showDays(state.configured ? status.streak : null);
  const days = (state.configured && status.streak && status.streak.current) || 0;
  $('mini').textContent = '\u{1F525} ' + days + '-day streak';
  $('mini').classList.toggle('hidden', !days);
  $('nowItems').replaceChildren();
  if (items.length) renderItems($('nowItems'), items, 3);
}

/* ---------- the guide for new people ---------- */

const STEPS = [
  { title: 'What distracts you?', text: 'Clearance closes these sites until your work is done, then opens them again. Remove any you want to keep and add your own.' },
  { title: 'Connect your Google account', text: 'Clearance checks your to-do list and email through a small script that lives in your own Google account. This is the longest step, about 3 minutes, and you only do it once.' },
  { title: 'What should be done first?', text: 'Your sites stay closed until these are handled. Start with one or two. You can add more later, like email and time on a project.' },
  { title: 'When is it OK to relax?', text: 'Pick a time each night when nothing is blocked, and how long your one break a day can be.' },
];
let step = 0; // 0 means the guide is closed

function showGuide(n) {
  step = n;
  document.body.classList.toggle('guiding', !!n);
  $('guide').classList.toggle('hidden', !n);
  for (const p of document.querySelectorAll('.panel')) p.classList.toggle('step', Number(p.dataset.step) === n);
  $('guideBack').classList.toggle('hidden', n < 2);
  $('guideNext').classList.toggle('hidden', !n || n === STEPS.length);
  $('save').classList.toggle('hidden', !!n && n < STEPS.length);
  $('save').textContent = n ? 'Save and finish' : 'Save and test';
  $('guideToggle').textContent = n ? 'Skip the guide' : 'Setup guide';
  show('', true);
  scrollTo(0, 0);
  if (!n) return;
  $('guideCount').textContent = 'Step ' + n + ' of ' + STEPS.length;
  $('guideTitle').textContent = STEPS[n - 1].title;
  $('guideText').textContent = STEPS[n - 1].text;
  $('guideTitle').focus({ preventScroll: true });
}

function closeGuide() {
  if (!step) return;
  chrome.storage.local.set({ guideSeen: true });
  showGuide(0);
  // Connected now, so the hub no longer needs the whole top row.
  if ($('apiKey').value) placePanels();
}

/** What still has to be fixed on this step, or nothing. */
function stepProblem() {
  if (step === 2 && !($('hubUrl').value.trim() && $('apiKey').value.trim())) return 'Connect your hub first. You can also skip the guide and come back to it later.';
  if (step === 3 && canvasOrigin($('canvasUrl').value) === null) return 'That Canvas address does not look right. Try something like canvas.yourschool.edu.';
  if (step === 3) return readGoals().error;
}

$('guideNext').addEventListener('click', () => {
  const problem = stepProblem();
  if (problem) return show(problem, false);
  showGuide(step + 1);
});
$('guideBack').addEventListener('click', () => showGuide(step - 1));
$('guideToggle').addEventListener('click', () => (step ? closeGuide() : showGuide(1)));

/** The streak, big, in the top right corner. */
function showDays(streak) {
  const text = streakText(streak);
  $('days').replaceChildren();
  if (!text) return;
  const part = (tag, cls, words) => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = words;
    return node;
  };
  const n = streak.current || 0;
  if (n) {
    const fire = part('span', 'fire', '\u{1F525}');
    fire.setAttribute('aria-hidden', 'true');
    $('days').append(fire);
  }
  const side = document.createElement('div');
  side.append(part('span', 'label', 'Day streak'), part('span', 'note', text.note));
  $('days').append(part('b', '', String(n)), side);
}
getState().then(showNow);
onStateChange(() => getState().then(showNow));

function tick() {
  $('clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
}
tick();
setInterval(tick, 1000);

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

/* ---------- daily goals ---------- */

// Job applications have their own setting in the hub, since it also keeps a
// running total of them. Here they are one more kind of goal.
const APPLICATIONS = { label: 'Job applications', unit: 'applications a day', min: 1, max: 20, start: 3 };
const goalType = (type) => (type === 'applications' ? APPLICATIONS : GOAL_TYPES[type]);

const GOAL_HINTS = {
  leetcode: 'Different problems with an accepted answer today. LeetCode shows this on your public profile, so there is nothing to sign in to.',
  codeforces: 'Different problems accepted today, read from your public profile.',
  github: "Pushes to any public repo. Private ones count too if you add a GitHub token under Projects. GitHub can take a few minutes to list a push.",
  anki: 'Needs Anki on this computer with the free AnkiConnect add-on (code 2055492159). Keep Anki open while you review.',
  duolingo: 'Done once your streak includes today.',
  hackerrank: 'Different challenges solved today, read from your public profile.',
  codewars: 'Different kata completed today, read from your public profile.',
  atcoder: 'Different problems accepted today, read from AtCoder Problems (kenkoooo.com). It can take a few minutes to list one, and it shows 0 if the username is wrong.',
  gitlab: 'Pushes to any public project on gitlab.com.',
  finish: 'Counts once each time the site shows these words, like Quiz complete or Application submitted. Pick words that only show up when you are done. Reloading the page does not count again.',
  time: 'Counts while the site is the tab in front and you are active.',
  sentmail: "New conversations you start from the hub's Gmail. Replies and emails to yourself do not count.",
  gotmail: "Emails that arrive in the hub's Gmail today with this phrase in them, like a receipt or a confirmation.",
  applications: 'Counted from "thanks for applying" emails in the hub\'s Gmail since midnight.',
};

function addGoalRow(goal) {
  const type = goalType(goal.type);
  const li = document.createElement('li');
  li.dataset.type = goal.type;
  li.innerHTML = `
    <div class="prow"><span class="gtitle"></span><button class="remove" title="Remove this goal">×</button></div>
    <input type="text" class="gname" placeholder="Name, like Khan Academy" maxlength="40" aria-label="Name">
    <input type="text" class="guser" autocomplete="off" spellcheck="false" aria-label="Username">
    <input type="text" class="gurl" placeholder="Site address, like khanacademy.org" spellcheck="false" aria-label="Site address">
    <input type="text" class="gphrase" placeholder="Phrase to look for, like order confirmed" maxlength="80" aria-label="Phrase">
    <div class="gpicks hidden"></div>
    <div class="goalrow"><input type="number" class="gcount" step="1" aria-label="How many"><span class="gunit"></span></div>
    <p class="hint"></p>`;
  const q = (c) => li.querySelector(c);
  q('.gtitle').textContent = type.label;
  q('.gname').value = goal.name || '';
  q('.guser').value = goal.user || '';
  q('.guser').placeholder = 'Your ' + type.label.split(' ')[0] + ' username';
  q('.gurl').value = goal.url || '';
  q('.gphrase').value = goal.phrase || '';
  q('.gcount').value = String(goal.count || type.start);
  q('.gcount').min = String(type.min);
  q('.gcount').max = String(type.max);
  q('.gunit').textContent = type.unit;
  q('.hint').textContent = GOAL_HINTS[goal.type];
  if (goal.type === 'finish') q('.gphrase').placeholder = 'Words it shows when you are done, like Quiz complete';
  const site = goal.type === 'time' || goal.type === 'finish';
  const own = site || goal.type === 'gotmail';
  q('.gname').classList.toggle('hidden', !own);
  q('.guser').classList.toggle('hidden', !type.user);
  q('.gurl').classList.toggle('hidden', !site);
  q('.gphrase').classList.toggle('hidden', goal.type !== 'gotmail' && goal.type !== 'finish');
  q('.goalrow').classList.toggle('hidden', type.max === 1);
  q('.remove').addEventListener('click', () => { li.remove(); updateGoalPicker(); });
  $('goals').append(li);
  updateGoalPicker();
  return li;
}

/** Opened from "Count this page" in the popup: a filled-in goal, with other lines from the page to choose from. */
async function showDraft() {
  const { goalDraft: draft } = await chrome.storage.local.get(['goalDraft']);
  if (!draft) return;
  await chrome.storage.local.remove('goalDraft');
  if (Date.now() - draft.at > 10 * 60000) return;
  if ($('addGoal').disabled) return show('You already have ' + MAX_GOALS + ' daily goals. Remove one first.', false);
  const li = addGoalRow({ type: 'finish', name: draft.host, url: draft.host, phrase: draft.phrases[0] || '' });
  li.classList.add('new', 'fresh');
  closeGuide();
  const picks = li.querySelector('.gpicks');
  if (draft.phrases.length > 1) {
    picks.classList.remove('hidden');
    for (const text of draft.phrases) {
      const b = document.createElement('button');
      b.textContent = text;
      b.addEventListener('click', () => { li.querySelector('.gphrase').value = text; });
      picks.append(b);
    }
  }
  li.scrollIntoView({ block: 'center' });
  li.querySelector('.gphrase').focus({ preventScroll: true });
}
// Settings may already be open in a tab when the popup sends a draft.
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.goalDraft && c.goalDraft.newValue) showDraft(); });

/** Hides the picker when the list is full, and stops a second row for goals that can only be added once. */
function updateGoalPicker() {
  const rows = [...$('goals').children].map((li) => li.dataset.type);
  $('addGoal').disabled = rows.filter((t) => t !== 'applications').length >= MAX_GOALS;
  $('addGoal').options[0].textContent = $('addGoal').disabled ? 'That is the most goals you can have' : 'Choose one…';
  for (const o of $('addGoal').options) o.disabled = ['anki', 'sentmail', 'applications'].includes(o.value) && rows.includes(o.value);
}

$('addGoal').addEventListener('change', () => {
  const o = $('addGoal').selectedOptions[0];
  $('addGoal').value = '';
  if (!o || !o.value) return;
  const li = addGoalRow({ type: o.value, name: o.dataset.name, url: o.dataset.url });
  li.classList.add('fresh'); // a goal you just added explains itself
  const first = [...li.querySelectorAll('input')].find((i) => !i.classList.contains('hidden') && !i.value) || li.querySelector('.gcount');
  first.focus();
});

/** The goals on the page, or { error } with the first thing to fix. */
function readGoals() {
  const goals = [];
  let applications = 0;
  const seen = new Set();
  for (const li of $('goals').children) {
    const v = (c) => li.querySelector(c).value.trim();
    const kind = li.dataset.type;
    const type = goalType(kind);
    const count = Number(v('.gcount'));
    if (!Number.isInteger(count) || count < type.min || count > type.max) return { error: type.label + ' should be a whole number from ' + type.min + ' to ' + type.max + '.' };
    if (kind === 'applications') {
      applications = count;
      continue;
    }
    const goal = { type: kind, count };
    if (type.user) {
      goal.user = goalUser(v('.guser'));
      if (!goal.user) return { error: 'Add your ' + type.label.split(' ')[0] + ' username.' };
    }
    if (kind === 'time' || kind === 'finish') {
      goal.url = v('.gurl');
      goal.name = v('.gname');
      if (!parseProject(goal.url)) return { error: 'The site for ' + (goal.name || 'one of your goals') + ' does not look right. Try something like khanacademy.org.' };
    }
    if (kind === 'gotmail' || kind === 'finish') {
      goal.phrase = v('.gphrase');
      goal.name = v('.gname');
      if (goal.phrase.replace(/["\\\s]+/g, ' ').trim().length < 3) return { error: kind === 'finish' ? 'Add the words the site shows when you are done.' : 'Add the phrase to look for in your emails.' };
    }
    if (seen.has(goalKey(goal))) return { error: 'You have the same goal twice: ' + (goal.name || type.label) + '.' };
    seen.add(goalKey(goal));
    goals.push(goal);
  }
  return { goals, applications };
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
  $('hubIntro').classList.toggle('hidden', connected);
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
    $('keyHint').classList.add('keep');
    $('keyHint').textContent = 'This hub was set up before, so paste its API key here: in the hub, open Project Settings, then Script properties, and copy API_KEY. Then click Save and test at the bottom.';
    return connectMessage('This hub already has a key.', false);
  }
  if (!reply.ok || !reply.key) return connectMessage('The hub did not answer as expected. Try deploying it again.', false);
  $('apiKey').value = reply.key;
  await chrome.storage.local.set({ hubUrl, apiKey: reply.key });
  showHub(true);
  if (step) show('', true);
  connectMessage(step ? 'Connected. Click Next.' : 'Connected. Pick what to check, then click Save and test.', true);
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
  const { goals, applications, error: goalError } = readGoals();
  if (!isValidHubUrl(hubUrl)) return show('The hub URL should be a script.google.com link ending in /exec.', false);
  if (!apiKey) return show('Connect your hub first, under Your hub.', false);
  if (canvasUrl === null) return show('That Canvas address does not look right. Try something like canvas.yourschool.edu.', false);
  if (domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return show('The email ending should look like yourschool.edu or yourcompany.com.', false);
  if (goalError) return show(goalError, false);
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
  if ($('freeAfter').value && !$('freeUntil').value) return show('Pick when blocking starts again.', false);
  if ($('freeAfter').value && $('freeAfter').value === $('freeUntil').value) return show('Free time should start and end at different times.', false);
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
  for (const g of goals) {
    if (g.type === 'time' || g.type === 'finish') origins.push(...projectOrigins(g));
    else if (GOAL_TYPES[g.type].origin) origins.push(GOAL_TYPES[g.type].origin);
  }
  // Work time has to see which site is in front, whatever it is.
  const permissions = workMinutes ? ['tabs'] : [];
  if (origins.length || permissions.length) {
    const granted = await chrome.permissions.request({ origins: [...new Set(origins)], permissions });
    if (!granted) return show('Clearance needs your OK to read Canvas, check your daily goals and see which site is in front. Your browsing stays on this computer.', false);
  }

  const settings = cleanSettings({
    canvasUrl,
    schoolDomain: domain,
    ignoreSenders: $('ignoreSenders').value.split(/[,\s]+/).filter(Boolean),
    dailyApplications: applications,
    goals,
    linkedin: $('linkedin').checked,
    tasks: $('tasks').checked,
    replies: $('replies').checked,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    freeAfter: $('freeAfter').value,
    freeUntil: $('freeUntil').value,
    projects,
    githubUser,
    workMinutes,
    workSites: $('workSites').value,
    notWorkSites: $('notWorkSites').value,
  });
  $('save').disabled = true;
  closeGuide();
  show('Testing…', true);
  await chrome.storage.local.set({ hubUrl, apiKey, settings, breakMinutes, figmaToken, githubToken: $('githubToken').value.trim() });
  const state = await chrome.runtime.sendMessage({ type: 'refresh' });
  $('save').disabled = false;
  if (state.lastError) return show('Saved, but the test failed: ' + state.lastError, false);
  const problems = [state.settingsError, state.canvasError, state.linkedinError, state.projectsError].filter(Boolean);
  if (problems.length) return show('Saved, but: ' + problems.join(' '), false);
  const s = state.status;
  if (s.freeAfter) return show('Working. It is free time now, so nothing is blocked until ' + clockLabel(s.freeUntil || '06:00') + '.', true);
  show(s.blocked ? 'Working. ' + s.items.length + ' item(s) need attention, so your blocked sites are closed.' : 'Working. You are clear right now.', true);
});
