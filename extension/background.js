// Clearance background worker.
// Every 5 minutes it reads Canvas and LinkedIn through your normal logins
// (whichever are turned on in settings), sends what it found to the hub, then
// asks the hub whether there is work to attend to and turns the redirect rule
// for your blocked sites on or off.

import {
  RULE_ID, blockRule, hubRequestUrl, canvasItems, canvasPaths, COUNT_ANNOUNCEMENTS,
  LINKEDIN_BASE, profileUrn, linkedinConversationsPath, conversationList, linkedinItems,
  cleanSettings, LEGACY_SETTINGS, cleanSites, hostMatches,
  parseProject, addProjectMinute, dayIn, figmaEditedToday, githubWorkedToday, isWorkUrl, isJobUrl, isSubmittedUrl, submittedWords, SUBMITTED_ORIGINS, addWorkMinute, breakInfo,
  GOAL_TYPES, goalKey, timeGoals, leetcodeSolved, codeforcesSolved, githubPushes, duolingoDone, ankiReviewed,
  hackerrankSolved, codewarsSolved, atcoderSolved, gitlabPushes, finishGoalsFor, finishCounts, projectOrigins,
} from './lib.js';

const POLL_MINUTES = 5;
export const TEST_MS = 60 * 1000;

/** Turns the block on for one minute so you can see it work before setup. */
export async function startTest() {
  const testUntil = Date.now() + TEST_MS;
  await chrome.storage.local.set({ testUntil });
  await applyBlock(true, 1);
  chrome.alarms.create('test-end', { when: testUntil });
  return chrome.storage.local.get(null);
}

export async function endTest() {
  await chrome.storage.local.remove('testUntil');
  return poll(false);
}

/** Blocks if the hub says so, unless you are on your break, or if a test is running. */
async function setBlock(blocked, count) {
  const { testUntil, breakTime } = await chrome.storage.local.get(['testUntil', 'breakTime']);
  const testing = !!testUntil && testUntil > Date.now();
  const rest = breakInfo({ breakTime });
  await applyBlock((blocked && !rest.on) || testing, testing && !blocked ? 1 : count);
  if (rest.on && !testing) {
    await chrome.action.setBadgeBackgroundColor({ color: '#2E7D4F' });
    await chrome.action.setBadgeText({ text: rest.left + 'm' });
  }
}

/** Opens your blocked sites for the length of a break, once a day. */
export async function startBreak(now = Date.now()) {
  const state = await chrome.storage.local.get(null);
  const rest = breakInfo(state, now);
  if (!rest.available) return state;
  const until = now + rest.minutes * 60000;
  const day = dayIn(new Date(now), cleanSettings(state.settings).timeZone);
  await chrome.storage.local.set({ breakTime: { day, until } });
  chrome.alarms.create('break-end', { when: until });
  await reapply();
  return chrome.storage.local.get(null);
}

/**
 * Ends the break, on time or early, and keeps the day so it stays used. Tabs
 * still open on a blocked site are sent to the blocked page, or a video that
 * is already playing would just carry on.
 */
export async function endBreak(now = Date.now()) {
  const { breakTime } = await chrome.storage.local.get(['breakTime']);
  if (!breakTime || !breakTime.until) return chrome.storage.local.get(null);
  await chrome.storage.local.set({ breakTime: { day: breakTime.day, until: 0 } });
  await reapply();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter((t) => t.url).map((t) => checkTab(t.id, t.url, now).catch(() => {})));
  return chrome.storage.local.get(null);
}

/** Runs every minute: counts the break down, and ends it if its alarm was lost. */
export async function breakTick(now = Date.now()) {
  const { breakTime } = await chrome.storage.local.get(['breakTime']);
  if (!breakTime || !breakTime.until) return;
  if (breakTime.until <= now) await endBreak(now);
  else await reapply();
}

export async function applyBlock(blocked, count) {
  const { sites } = await chrome.storage.local.get(['sites']);
  const list = cleanSites(sites);
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [RULE_ID],
    addRules: blocked && list.length ? [blockRule(chrome.runtime.getURL('blocked.html'), list)] : [],
  });
  await chrome.action.setBadgeBackgroundColor({ color: '#B3261E' });
  await chrome.action.setBadgeText({ text: blocked ? String(Math.min(count || 1, 99)) : '' });
}

async function canvasGet(base, path) {
  const res = await fetch(base + path, { credentials: 'include', headers: { Accept: 'application/json' } });
  const signedOut = new Error('Sign in to Canvas in Chrome so Clearance can see your work.');
  if (res.status === 401 || !res.url.startsWith(base)) throw signedOut;
  if (!res.ok) throw new Error('Canvas returned ' + res.status);
  const text = await res.text();
  try {
    return JSON.parse(text.replace(/^while\(1\);/, ''));
  } catch (err) {
    throw signedOut;
  }
}

/** Reads Canvas as you and sends the result to the hub. */
export async function reportCanvas(hubUrl, apiKey, base, now = new Date()) {
  const allowed = await chrome.permissions.contains({ origins: [base + '/*'] });
  if (!allowed) throw new Error('Open Clearance settings and click Save to let it read Canvas.');
  const first = canvasPaths(now, []);
  const courses = await canvasGet(base, first.courses);
  const planner = await canvasGet(base, first.planner);
  const ids = courses.filter((c) => c && c.id).map((c) => c.id);
  const annPath = COUNT_ANNOUNCEMENTS ? canvasPaths(now, ids).announcements : null;
  const announcements = annPath ? await canvasGet(base, annPath) : [];
  const items = canvasItems(courses, planner, announcements, base);
  await sendReport(hubUrl, apiKey, 'canvas', { items });
  return items.length;
}

// text/plain keeps this a simple request; the hub parses the JSON itself.
async function sendReport(hubUrl, apiKey, source, fields) {
  const res = await fetch(hubUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ key: apiKey, source, ...fields }),
    redirect: 'follow',
  });
  const reply = await res.json();
  if (!reply.ok) throw new Error(reply.error === 'unauthorized' ? 'The hub rejected the API key.' : 'The hub did not take the ' + source + ' report.');
  return reply;
}

/**
 * Keeps your settings here and in the hub the same. Saving the settings page
 * sends them to the hub. Otherwise the hub's copy wins, so an update that adds
 * a setting never sends old choices back over newer ones. Returns the
 * settings to use.
 */
export async function syncSettings(hubUrl, apiKey, settings, pull) {
  const { settingsSynced } = await chrome.storage.local.get(['settingsSynced']);
  if (!sameSettings(settingsSynced, hubUrl, settings)) {
    const saved = (await sendReport(hubUrl, apiKey, 'settings', { settings })).settings;
    // Not marked as sent, so the hub's shorter list never replaces yours.
    if (saved && (saved.goals || []).length < settings.goals.length) throw new Error('your hub is older than this version and does not know some of your daily goals. Paste the latest backend/hub/Code.gs into it and deploy a new version.');
    if (saved && !saved.freeUntil && settings.freeAfter && settings.freeUntil !== '06:00') throw new Error('your hub is older than this version, so blocking still starts again at 6 AM. Paste the latest backend/hub/Code.gs into it and deploy a new version.');
    await chrome.storage.local.set({ settingsSynced: JSON.stringify({ hubUrl, settings }) });
    return settings;
  }
  if (!pull) return settings;
  const res = await fetch(hubUrl + '?settings=1&key=' + encodeURIComponent(apiKey), { cache: 'no-store', redirect: 'follow' });
  const reply = await res.json();
  if (!reply || !reply.settings) return settings;
  // An older hub may not know every setting, so keep yours for those.
  const merged = cleanSettings({ ...settings, ...reply.settings });
  if (JSON.stringify(merged) === JSON.stringify(settings)) return settings;
  // You may have saved the settings page while the hub was answering.
  const latest = await chrome.storage.local.get(['settings', 'settingsSynced', 'hubUrl']);
  if (latest.hubUrl !== hubUrl || !sameSettings(latest.settingsSynced, hubUrl, cleanSettings(latest.settings))) return cleanSettings(latest.settings);
  await chrome.storage.local.set({ settings: merged, settingsSynced: JSON.stringify({ hubUrl, settings: merged }) });
  return merged;
}

/** True if these settings are what the hub was last sent. Both are cleaned first, so a setting added by an update is not a change. */
function sameSettings(synced, hubUrl, settings) {
  try {
    const last = JSON.parse(synced);
    return last.hubUrl === hubUrl && JSON.stringify(cleanSettings(last.settings)) === JSON.stringify(settings);
  } catch (err) {
    return false;
  }
}

async function linkedinGet(path, csrf, accept) {
  const signedOut = new Error('Sign in to LinkedIn in Chrome so Clearance can see your messages.');
  const res = await fetch(LINKEDIN_BASE + path, {
    credentials: 'include',
    headers: { 'csrf-token': csrf, 'x-restli-protocol-version': '2.0.0', accept },
  });
  if (res.status === 401 || res.status === 403 || !res.url.startsWith(LINKEDIN_BASE)) throw signedOut;
  if (!res.ok) throw new Error('LinkedIn returned ' + res.status);
  return res.json();
}

/** Reads your LinkedIn inbox as you and sends who is waiting on a reply. */
export async function reportLinkedin(hubUrl, apiKey, now = new Date()) {
  const cookie = await chrome.cookies.get({ url: LINKEDIN_BASE, name: 'JSESSIONID' });
  if (!cookie || !cookie.value) throw new Error('Sign in to LinkedIn in Chrome so Clearance can see your messages.');
  const csrf = cookie.value.replace(/"/g, '');
  const me = profileUrn(await linkedinGet('/voyager/api/me', csrf, 'application/vnd.linkedin.normalized+json+2.1'));
  if (!me) throw new Error('Sign in to LinkedIn in Chrome so Clearance can see your messages.');
  const list = conversationList(await linkedinGet(linkedinConversationsPath(me), csrf, 'application/graphql'));
  if (!list) throw new Error('LinkedIn changed its site, so the LinkedIn check needs an update.');
  const items = linkedinItems(me, list, now);
  await sendReport(hubUrl, apiKey, 'linkedin', { items });
  return items.length;
}

/* ---------- projects ---------- */

/** Today's progress, starting fresh when the date changed. */
async function todaysProgress(settings, now = new Date()) {
  const day = dayIn(now, settings.timeZone);
  const { projectProgress: p } = await chrome.storage.local.get(['projectProgress']);
  return p && p.day === day ? p : { day, minutes: {}, edited: {} };
}

/**
 * Runs every minute. If Chrome is in front and you are not idle, the tab you
 * are on earns a minute for each project with a time goal it belongs to, and
 * a minute of work time if it is a work site. Reaching a goal checks with the
 * hub right away so the block lifts.
 */
export async function trackMinute(now = new Date()) {
  const stored = await chrome.storage.local.get(['settings', 'sites']);
  const settings = cleanSettings(stored.settings);
  const timed = settings.projects.filter((p) => p.goal === 'time').concat(timeGoals(settings));
  if (!timed.length && !settings.workMinutes) return;
  if ((await chrome.idle.queryState(120)) !== 'active') return;
  const win = await chrome.windows.getLastFocused().catch(() => null);
  if (!win || !win.focused) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  if (!tab || !tab.url) return;
  const before = await todaysProgress(settings, now);
  let after = addProjectMinute(before, timed, tab.url, before.day);
  if (settings.workMinutes && isWorkUrl(tab.url, settings, cleanSites(stored.sites))) after = addWorkMinute(after, tab.url, before.day);
  if (JSON.stringify(after) === JSON.stringify(before)) return;
  await chrome.storage.local.set({ projectProgress: after });
  const reached = timed.some((p) => {
    const key = parseProject(p.url).key;
    return (before.minutes[key] || 0) < p.minutes && after.minutes[key] >= p.minutes;
  }) || (settings.workMinutes > 0 && (before.work || 0) < settings.workMinutes && after.work >= settings.workMinutes);
  if (reached) poll(true);
}

async function figmaGet(path, token) {
  const res = await fetch('https://api.figma.com/v1' + path, { headers: { 'X-Figma-Token': token } });
  if (res.status === 403 || res.status === 401) throw new Error('Figma did not accept your access token. Make a new one in Figma and paste it in Clearance settings.');
  if (res.status === 404) throw new Error('Figma could not find one of your project files. Check the link in Clearance settings.');
  if (!res.ok) throw new Error('Figma returned ' + res.status);
  return res.json();
}

async function githubGet(path, token, notFound) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch('https://api.github.com' + path, { headers });
  if (res.status === 404) throw new Error(notFound || 'GitHub could not find one of your project repos. If it is private, add a GitHub token in Clearance settings.');
  if (res.status === 401) throw new Error('GitHub did not accept your token. Make a new one and paste it in Clearance settings.');
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests right now. Adding a GitHub token in settings raises the limit.');
  if (!res.ok) throw new Error('GitHub returned ' + res.status);
  return res.json();
}

/* ---------- daily goals ---------- */

async function goalJson(site, url, options) {
  let res;
  try {
    res = await fetch(url, { credentials: 'omit', cache: 'no-store', ...options });
  } catch (err) {
    throw new Error('Could not reach ' + site + '.');
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new Error(site + ' returned ' + res.status + '.');
  return data;
}

/** Reads how much of a goal is done today. Each site shows this without a login, from a public profile. */
async function goalCount(goal, day, timeZone, githubToken) {
  const user = encodeURIComponent(goal.user || '');
  const missing = (site) => new Error(site + ' could not find the user ' + goal.user + '. Check it in Clearance settings.');
  if (goal.type === 'leetcode') {
    const data = await goalJson('LeetCode', 'https://leetcode.com/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'query($u:String!){matchedUser(username:$u){username} recentAcSubmissionList(username:$u,limit:20){titleSlug timestamp}}',
        variables: { u: goal.user },
      }),
    });
    if (!data.data || !data.data.matchedUser) throw missing('LeetCode');
    return leetcodeSolved(data.data.recentAcSubmissionList, day, timeZone);
  }
  if (goal.type === 'codeforces') {
    const data = await goalJson('Codeforces', 'https://codeforces.com/api/user.status?from=1&count=100&handle=' + user);
    if (data.status !== 'OK') throw /not found/i.test(data.comment || '') ? missing('Codeforces') : new Error('Codeforces is busy right now.');
    return codeforcesSolved(data.result, day, timeZone);
  }
  if (goal.type === 'hackerrank') {
    const data = await goalJson('HackerRank', 'https://www.hackerrank.com/rest/hackers/' + user + '/recent_challenges?limit=50&response_version=v2');
    if (!data.models) throw missing('HackerRank');
    return hackerrankSolved(data.models, day, timeZone);
  }
  if (goal.type === 'codewars') {
    const data = await goalJson('Codewars', 'https://www.codewars.com/api/v1/users/' + user + '/code-challenges/completed?page=0');
    if (!data.data) throw missing('Codewars');
    return codewarsSolved(data.data, day, timeZone);
  }
  if (goal.type === 'atcoder') {
    // AtCoder has no list of its own. AtCoder Problems, a free site most people there use, does.
    const since = Math.floor(Date.now() / 1000) - 2 * 86400;
    return atcoderSolved(await goalJson('AtCoder Problems', 'https://kenkoooo.com/atcoder/atcoder-api/v3/user/submissions?from_second=' + since + '&user=' + user), day, timeZone);
  }
  if (goal.type === 'gitlab') {
    const data = await goalJson('GitLab', 'https://gitlab.com/api/v4/users/' + user + '/events?per_page=100');
    if (!Array.isArray(data)) throw missing('GitLab');
    return gitlabPushes(data, day, timeZone);
  }
  if (goal.type === 'github') {
    // With a token this also lists your private repos.
    const path = '/users/' + user + '/events' + (githubToken ? '' : '/public') + '?per_page=100';
    return githubPushes(await githubGet(path, githubToken, 'GitHub could not find the user ' + goal.user + '. Check it in Clearance settings.'), day, timeZone);
  }
  if (goal.type === 'duolingo') {
    const data = await goalJson('Duolingo', 'https://www.duolingo.com/2017-06-30/users?fields=users%7BstreakData%7BcurrentStreak%7D%7D&username=' + user);
    if (!data.users || !data.users.length) throw missing('Duolingo');
    return duolingoDone(data.users[0], day);
  }
  // Anki answers on this computer through its free AnkiConnect add-on.
  const data = await goalJson('Anki', 'http://127.0.0.1:8765', { method: 'POST', body: JSON.stringify({ action: 'getNumCardsReviewedByDay', version: 6 }) })
    .catch(() => { throw new Error('Open Anki with the AnkiConnect add-on so Clearance can count your cards.'); });
  if (data.error) throw new Error('Anki said: ' + String(data.error).slice(0, 100));
  return ankiReviewed(data.result, day);
}

/**
 * Updates today's counts for the goals a site or Anki keeps. A count never
 * goes down during the day, and a goal that is met is not checked again.
 */
async function checkGoals(settings, progress, githubToken, problems) {
  progress.counts = progress.counts || {};
  for (const goal of settings.goals) {
    const { origin } = GOAL_TYPES[goal.type];
    const key = goalKey(goal);
    const before = progress.counts[key] || 0;
    if (!origin || before >= goal.count) continue;
    try {
      if (!(await chrome.permissions.contains({ origins: [origin] }))) throw new Error('Open Clearance settings and click Save to let it check your daily goals.');
      progress.counts[key] = Math.max(before, await goalCount(goal, progress.day, settings.timeZone, githubToken));
    } catch (err) {
      problems.push(String((err && err.message) || err));
    }
  }
}

/* ---------- "finish something" goals ---------- */

/**
 * Puts the page script on the sites with a finish goal, and takes it off the
 * rest. Tabs already open get it too, so a page you just finished can count.
 */
export async function watchFinishPages() {
  if (!chrome.scripting) return;
  const { settings } = await chrome.storage.local.get(['settings']);
  const wanted = [...new Set(cleanSettings(settings).goals.filter((g) => g.type === 'finish').flatMap(projectOrigins))];
  const matches = [];
  for (const origin of wanted) if (await chrome.permissions.contains({ origins: [origin] })) matches.push(origin);
  const old = await chrome.scripting.getRegisteredContentScripts({ ids: ['finish'] });
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: ['finish'] });
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([{ id: 'finish', js: ['finish.js'], matches, runAt: 'document_idle', allFrames: true }]);
  const tabs = await chrome.tabs.query({ url: matches });
  await Promise.all(tabs.map((t) => chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['finish.js'] }).catch(() => {})));
}

let finishQueue = Promise.resolve();

/** Counts a finished page once. Queued, so two at the same moment both count. */
export function countFinish(msg, now = new Date()) {
  const run = finishQueue.then(async () => {
    const settings = cleanSettings((await chrome.storage.local.get(['settings'])).settings);
    const goal = settings.goals.find((g) => g.type === 'finish' && goalKey(g) === msg.key);
    if (!goal || !finishGoalsFor(msg.url, settings).some((g) => g.key === msg.key)) return false;
    const progress = await todaysProgress(settings, now);
    if (!finishCounts(progress.finished, msg.key, msg, now.getTime())) return false;
    const counts = { ...progress.counts, [msg.key]: ((progress.counts || {})[msg.key] || 0) + 1 };
    const finished = (progress.finished || []).concat({ key: msg.key, url: msg.url, at: now.getTime() }).slice(-200);
    await chrome.storage.local.set({ projectProgress: { ...progress, counts, finished } });
    return true;
  });
  finishQueue = run.catch(() => {});
  return run;
}

/**
 * Checks Figma and GitHub projects with an "any change today" goal and your
 * daily goals, then sends today's minutes, edits and counts to the hub. Google Docs edits are checked by the
 * hub itself. An edit stays counted for the rest of the day.
 */
export async function reportProjects(hubUrl, apiKey, settings, now = new Date()) {
  const progress = await todaysProgress(settings, now);
  const { figmaToken, githubToken } = await chrome.storage.local.get(['figmaToken', 'githubToken']);
  const problems = [];
  let figmaMe = null;
  for (const project of settings.projects) {
    const p = parseProject(project.url);
    if (project.goal !== 'edit' || progress.edited[p.key]) continue;
    try {
      if (p.type === 'figma') {
        if (!figmaToken) throw new Error('Add a Figma access token in Clearance settings so it can see your Figma edits.');
        if (!figmaMe) figmaMe = (await figmaGet('/me', figmaToken)).id;
        const data = await figmaGet('/files/' + p.id + '/versions', figmaToken);
        if (figmaEditedToday(data.versions, figmaMe, progress.day, settings.timeZone)) progress.edited[p.key] = true;
      } else if (p.type === 'github') {
        if (!settings.githubUser) throw new Error('Add your GitHub username in Clearance settings so it can see your pushes.');
        const activity = await githubGet('/repos/' + p.id + '/activity?time_period=day&per_page=30&actor=' + encodeURIComponent(settings.githubUser), githubToken);
        if (githubWorkedToday(activity, settings.githubUser, progress.day, settings.timeZone)) progress.edited[p.key] = true;
      }
    } catch (err) {
      problems.push(String((err && err.message) || err));
    }
  }
  await checkGoals(settings, progress, githubToken, problems);
  // The timer or a finished page may have added something while the sites were answering.
  const latest = await todaysProgress(settings, now);
  if (latest.day === progress.day) {
    Object.assign(progress, { minutes: latest.minutes, work: latest.work, workHosts: latest.workHosts, finished: latest.finished });
    for (const [key, n] of Object.entries(latest.counts || {})) progress.counts[key] = Math.max(progress.counts[key] || 0, n);
  }
  await chrome.storage.local.set({ projectProgress: progress });
  await sendReport(hubUrl, apiKey, 'projects', { day: progress.day, minutes: progress.minutes, edited: progress.edited, counts: progress.counts, work: progress.work || 0 });
  if (problems.length) throw new Error([...new Set(problems)].join(' '));
}

/* ---------- hiding work tabs ---------- */

const NO_GROUP = -1;

/**
 * Every open tab outside incognito, and the ones on work sites. All of
 * LinkedIn is included here, though only its job pages count as work time.
 */
async function findWorkTabs() {
  const stored = await chrome.storage.local.get(['settings', 'sites']);
  const saved = cleanSettings(stored.settings);
  const settings = { ...saved, workSites: [...saved.workSites, 'linkedin.com'] };
  const blocked = cleanSites(stored.sites);
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const open = windows.filter((w) => !w.incognito).flatMap((w) => w.tabs);
  return { open, work: open.filter((t) => t.url && isWorkUrl(t.url, settings, blocked)) };
}

/** Closes every work tab, and keeps the addresses so they can be opened again. */
export async function closeWorkTabs(now = Date.now()) {
  const { hiddenTabs } = await chrome.storage.local.get(['hiddenTabs']);
  const { open, work } = await findWorkTabs();
  if (!work.length) return 0;
  await closeTabs(work, open, now);
  if (hiddenTabs) await chrome.storage.local.remove('hiddenTabs');
  return work.length;
}

async function closeTabs(list, open, now) {
  const tabs = list.map((t) => ({ url: t.url, windowId: t.windowId, pinned: !!t.pinned }));
  await chrome.storage.local.set({ closedTabs: { tabs, at: now } });
  // Chrome should not be left with no window at all.
  if (list.length === open.length) await chrome.windows.create({});
  await chrome.tabs.remove(list.map((t) => t.id));
}

/** Runs in the page, and only answers yes or no. The page's text stays there. */
function pageSays(words) {
  return !!document.body && document.body.innerText.replace(/\s+/g, ' ').toLowerCase().includes(words);
}

/** Whether this tab shows an application that went through. Anything unsure is a no. */
async function isSubmittedTab(tab) {
  if (isSubmittedUrl(tab.url, tab.title)) return true;
  const words = submittedWords(tab.url);
  if (!words || tab.discarded) return false;
  const read = chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageSays, args: [words] });
  // A frozen tab may never answer.
  const late = new Promise((resolve) => setTimeout(() => resolve([]), 3000));
  const [frame] = await Promise.race([read, late]).catch(() => []);
  return !!(frame && frame.result);
}

/** Closes the applications you already sent. Returns how many, and how many job tabs stay open. */
export async function closeSubmittedTabs(now = Date.now()) {
  if ((await chrome.storage.local.get(['hiddenTabs'])).hiddenTabs) return { count: 0, left: 0 };
  const { open, work } = await findWorkTabs();
  const jobs = work.filter((t) => isJobUrl(t.url));
  const sent = await Promise.all(jobs.map(isSubmittedTab));
  const done = jobs.filter((t, i) => sent[i]);
  if (done.length) await closeTabs(done, open, now);
  return { count: done.length, left: jobs.length - done.length };
}

/** Opens the tabs from the last close again, skipping any that are already open. */
export async function reopenWorkTabs() {
  const { closedTabs } = await chrome.storage.local.get(['closedTabs']);
  if (!closedTabs) return 0;
  const { open } = await findWorkTabs();
  const windows = new Set(open.map((t) => t.windowId));
  for (const t of closedTabs.tabs) {
    if (open.some((o) => o.url === t.url)) continue;
    await chrome.tabs.create({ url: t.url, pinned: t.pinned, active: false, ...(windows.has(t.windowId) ? { windowId: t.windowId } : {}) });
  }
  await chrome.storage.local.remove('closedTabs');
  return closedTabs.tabs.length;
}

/**
 * Moves every work tab into a window of its own and minimizes it. Chrome has
 * no way to make a tab invisible, and moving keeps the page as it was, so
 * nothing you were typing is lost. hiddenTabs remembers where each one goes.
 */
export async function hideWorkTabs() {
  if ((await chrome.storage.local.get(['hiddenTabs'])).hiddenTabs) return 0;
  const { open, work } = await findWorkTabs();
  if (!work.length) return 0;
  const ids = new Set(work.map((t) => t.id));

  // A window with nothing left would close, so it gets a new tab first.
  const fillers = [];
  for (const id of new Set(work.map((t) => t.windowId))) {
    if (open.every((t) => t.windowId !== id || ids.has(t.id))) fillers.push((await chrome.tabs.create({ windowId: id })).id);
  }
  const tabs = work.map((t) => ({ id: t.id, windowId: t.windowId, index: t.index, pinned: !!t.pinned, url: t.url, groupId: t.groupId }));
  const home = await chrome.windows.create({ focused: false });
  // Saved before anything moves, so a tab can always be brought back.
  await chrome.storage.local.set({ hiddenTabs: { windowId: home.id, tabs, fillers, count: tabs.length } });

  // A tab group that is all work moves in one piece and keeps its name.
  const whole = new Set(work.map((t) => t.groupId).filter((g) => g !== undefined && g !== NO_GROUP && open.every((t) => t.groupId !== g || ids.has(t.id))));
  for (const g of whole) await chrome.tabGroups.move(g, { windowId: home.id, index: -1 });
  for (const t of work) if (!whole.has(t.groupId)) await chrome.tabs.move(t.id, { windowId: home.id, index: -1 });
  await Promise.all(home.tabs.map((t) => chrome.tabs.remove(t.id).catch(() => {})));
  await chrome.windows.update(home.id, { state: 'minimized' });
  return tabs.length;
}

/**
 * Puts the hidden tabs back in their windows, in order. One whose window is
 * gone goes to the window you are using. One that is no longer open, say
 * after Chrome restarted, is opened again from its address.
 */
export async function showWorkTabs() {
  const { hiddenTabs } = await chrome.storage.local.get(['hiddenTabs']);
  if (!hiddenTabs) return 0;
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const open = windows.filter((w) => !w.incognito).flatMap((w) => w.tabs);
  // Tab numbers start over when Chrome restarts, so the hidden window's tabs
  // are only trusted if they are still together in it.
  const mine = new Map(open.filter((t) => t.windowId === hiddenTabs.windowId && hiddenTabs.tabs.some((h) => h.id === t.id)).map((t) => [t.id, t]));
  const others = windows.filter((w) => !w.incognito && w.id !== hiddenTabs.windowId);
  const here = others.find((w) => w.focused) || others[0];
  if (!here) {
    // Only the hidden window is left, so just show it.
    await chrome.windows.update(hiddenTabs.windowId, { state: 'normal', focused: true }).catch(() => {});
  }
  const moved = new Set();
  for (const h of [...hiddenTabs.tabs].sort((a, b) => a.index - b.index)) {
    const tab = mine.get(h.id);
    if (!tab) {
      if (!open.some((t) => t.url === h.url)) await chrome.tabs.create({ url: h.url, active: false, ...(here ? { windowId: here.id } : {}) });
      continue;
    }
    if (!here) continue;
    const known = others.some((w) => w.id === h.windowId);
    const to = { windowId: known ? h.windowId : here.id, index: known ? h.index : -1 };
    if (tab.groupId !== undefined && tab.groupId !== NO_GROUP) {
      if (!moved.has(tab.groupId)) {
        moved.add(tab.groupId);
        await chrome.tabGroups.move(tab.groupId, to).catch(() => chrome.tabGroups.move(tab.groupId, { ...to, index: -1 }));
      }
      continue;
    }
    await chrome.tabs.move(h.id, to).catch(() => chrome.tabs.move(h.id, { ...to, index: -1 }));
    if (h.pinned) await chrome.tabs.update(h.id, { pinned: true });
    // Its group stayed behind if it also had other tabs, so join it again.
    if (h.groupId !== undefined && h.groupId !== NO_GROUP) await chrome.tabs.group({ groupId: h.groupId, tabIds: [h.id] }).catch(() => {});
  }
  for (const id of hiddenTabs.fillers || []) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab && /^chrome:\/\/(newtab|new-tab-page)/.test(tab.url || '')) await chrome.tabs.remove(id);
  }
  await chrome.storage.local.remove('hiddenTabs');
  return hiddenTabs.count;
}

// What the popup's buttons ask for.
const WORK_TABS = { 'hide-work': () => hideWorkTabs(), 'show-work': () => showWorkTabs(), 'close-work': () => closeWorkTabs(), 'close-sent': () => closeSubmittedTabs(), 'reopen-work': () => reopenWorkTabs() };

/** Asks the hub for the status, saves it and updates the block. */
export async function poll(refresh = false) {
  const stored = await chrome.storage.local.get(['hubUrl', 'apiKey', 'settings']);
  const { hubUrl, apiKey } = stored;
  if (!hubUrl || !apiKey) {
    await chrome.storage.local.set({ configured: false });
    await setBlock(false);
    return chrome.storage.local.get(null);
  }
  let settings = cleanSettings(stored.settings);
  // Settings first, so the hub checks the right things. Then Canvas and
  // LinkedIn, so the status below already includes them. A problem with one
  // (like being signed out) is shown but does not stop the rest.
  try {
    settings = await syncSettings(hubUrl, apiKey, settings, refresh);
    await chrome.storage.local.set({ settingsError: null });
  } catch (err) {
    await chrome.storage.local.set({ settingsError: String((err && err.message) || err) });
  }
  if (settings.canvasUrl) {
    try {
      await reportCanvas(hubUrl, apiKey, settings.canvasUrl);
      await chrome.storage.local.set({ canvasError: null, canvasOkAt: Date.now() });
    } catch (err) {
      await chrome.storage.local.set({ canvasError: String((err && err.message) || err) });
    }
  } else {
    await chrome.storage.local.set({ canvasError: null });
  }
  if (settings.linkedin) {
    try {
      await reportLinkedin(hubUrl, apiKey);
      await chrome.storage.local.set({ linkedinError: null, linkedinOkAt: Date.now() });
    } catch (err) {
      await chrome.storage.local.set({ linkedinError: String((err && err.message) || err) });
    }
  } else {
    await chrome.storage.local.set({ linkedinError: null });
  }
  if (settings.projects.length || settings.workMinutes || settings.goals.length) {
    try {
      await reportProjects(hubUrl, apiKey, settings);
      await chrome.storage.local.set({ projectsError: null });
    } catch (err) {
      await chrome.storage.local.set({ projectsError: String((err && err.message) || err) });
    }
  } else {
    await chrome.storage.local.set({ projectsError: null });
  }
  try {
    const res = await fetch(hubRequestUrl(hubUrl, apiKey, refresh), { cache: 'no-store', redirect: 'follow' });
    const data = await res.json();
    if (data.error) throw new Error(data.error === 'unauthorized' ? 'The hub rejected the API key.' : data.error);
    if (typeof data.blocked !== 'boolean') throw new Error('The hub sent something unexpected.');
    await chrome.storage.local.set({ configured: true, status: data, lastOkAt: Date.now(), lastError: null });
    await setBlock(data.blocked, data.items && data.items.length);
  } catch (err) {
    // Keep the last known block state. Going offline should not unblock.
    await chrome.storage.local.set({ configured: true, lastError: String((err && err.message) || err) });
  }
  return chrome.storage.local.get(null);
}

/**
 * True if the address is on a blocked site while the block is on. The
 * redirect rule misses sites like X that load pages from their own offline
 * copy (a service worker) without asking the network, so every tab that
 * lands on a blocked site is checked here too.
 */
export async function shouldBlockTab(url, now = Date.now()) {
  let u;
  try {
    u = new URL(url);
  } catch (err) {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  const { status, testUntil, sites, configured, breakTime } = await chrome.storage.local.get(['status', 'testUntil', 'sites', 'configured', 'breakTime']);
  const testing = !!testUntil && testUntil > now;
  const on = testing || (configured !== false && !!(status && status.blocked) && !breakInfo({ breakTime }, now).on);
  return on && hostMatches(u.hostname, cleanSites(sites));
}

/**
 * The address to check for a tab update, or null. Chrome only sends info.url
 * when the address changes, so reloading a tab that is already on X has none.
 * Then the tab's own address is used once the page finishes loading. Not
 * earlier, because while loading it can still be the page being left.
 */
export function updatedAddress(info, tab) {
  if (info.url) return info.url;
  return info.status === 'complete' && tab && tab.url ? tab.url : null;
}

export async function checkTab(tabId, url, now = Date.now()) {
  if (await shouldBlockTab(url, now)) {
    await chrome.tabs.update(tabId, { url: chrome.runtime.getURL('blocked.html') + '#' + url });
  }
}

/** Puts the current block on the new site list right after you edit it. */
export async function reapply() {
  const { status } = await chrome.storage.local.get(['status']);
  await setBlock(!!(status && status.blocked), status && status.items && status.items.length);
}

function startTimer() {
  chrome.alarms.create('poll', { periodInMinutes: POLL_MINUTES });
  chrome.alarms.create('track', { periodInMinutes: 1 });
}

if (globalThis.chrome && chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(async (details) => {
    startTimer();
    watchFinishPages().catch(() => {});
    if (details.reason === 'update') {
      const { hubUrl, settings } = await chrome.storage.local.get(['hubUrl', 'settings']);
      if (hubUrl && !settings) {
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        await chrome.storage.local.set({ settings: cleanSettings({ ...LEGACY_SETTINGS, timeZone }) });
      }
    }
    poll(true);
    if (details.reason === 'install') chrome.runtime.openOptionsPage();
  });
  chrome.runtime.onStartup.addListener(() => {
    startTimer();
    poll(false);
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'poll') poll(false);
    if (alarm.name === 'test-end') endTest();
    if (alarm.name === 'break-end') endBreak();
    if (alarm.name === 'track') {
      trackMinute().catch(() => {});
      breakTick().catch(() => {});
    }
  });
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // From finish.js. The address comes from Chrome, not from the page.
    if (msg && msg.type === 'finish-goals') {
      chrome.storage.local.get(['settings']).then(({ settings }) => sendResponse(finishGoalsFor(sender.url, cleanSettings(settings))));
      return true;
    }
    if (msg && msg.type === 'finished') {
      countFinish({ key: msg.key, url: sender.url, reopened: !!msg.reopened }).then((counted) => { if (counted) poll(true); }).catch(() => {});
      return false;
    }
    if (msg && msg.type === 'refresh') {
      poll(true).then(sendResponse);
      return true;
    }
    if (msg && msg.type === 'test-block') {
      startTest().then(sendResponse);
      return true;
    }
    if (msg && msg.type === 'start-break') {
      startBreak().then(sendResponse);
      return true;
    }
    if (msg && Object.hasOwn(WORK_TABS, msg.type)) {
      WORK_TABS[msg.type]().then((r) => sendResponse(typeof r === 'number' ? { count: r } : r), (err) => sendResponse({ error: String((err && err.message) || err) }));
      return true;
    }
    if (msg && msg.type === 'end-break') {
      endBreak().then(sendResponse);
      return true;
    }
    return false;
  });
  // Chrome's permission question can close the popup before it hears the answer.
  chrome.permissions.onAdded.addListener(async (added) => {
    if (!(added.permissions || []).includes('tabs') && !(added.origins || []).some((o) => SUBMITTED_ORIGINS.includes(o))) return;
    const { workTabsAsked: asked } = await chrome.storage.local.get(['workTabsAsked']);
    await chrome.storage.local.remove('workTabsAsked');
    if (asked && Date.now() - asked.at < 2 * 60000 && Object.hasOwn(WORK_TABS, asked.type)) WORK_TABS[asked.type]().catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    const url = updatedAddress(info, tab);
    if (url) checkTab(tabId, url).catch(() => {});
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) watchFinishPages().catch(() => {});
    if (area === 'local' && (changes.hubUrl || changes.apiKey || changes.settings)) poll(true);
    else if (area === 'local' && changes.sites) reapply();
  });
}
