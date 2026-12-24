/**
 * Clearance hub. Runs as a Google Apps Script web app in your personal
 * Google account.
 *
 * Every 10 minutes it checks this account's Gmail (unread mail from your
 * school, and today's "thanks for applying" emails) and combines it with
 * reports sent to it:
 *   - Canvas work due soon and LinkedIn messages waiting on you, sent by
 *     the Chrome extension, which reads them through your normal logins
 *   - time spent on your projects in Chrome, and Figma and GitHub edits,
 *     also sent by the extension. Google Docs edits it checks itself.
 *   - daily goals, like 3 LeetCode problems, counted by the extension.
 *     Email goals it counts itself.
 *   - a separate school inbox, sent by the optional school script
 * It saves one answer, blocked or clear, which the Chrome extension and
 * the iPhone Shortcut read from this web app.
 *
 * Your choices (Canvas address, school email domain, daily application
 * goal, LinkedIn on or off) are set on the Chrome extension's settings
 * page, which saves them here. Nothing in this file needs editing.
 *
 * Script properties (Project Settings > Script properties):
 *   API_KEY       made the first time the extension connects (or by
 *                 setup()); the extension, Shortcut and school
 *                 script send it so nobody else can read your status
 *   CANVAS_TOKEN  optional. Only for schools that allow Canvas tokens.
 *                 If set, the hub checks Canvas itself.
 */

const CONFIG = {
  dueWindowHours: 48,
  linkedinStaleMinutes: 120,
  projectsStaleMinutes: 120,
  maxLinkedinItems: 15,
  // Unread Canvas announcements do not block. Set to true to count
  // announcements from the last 14 days.
  countAnnouncements: false,
  announcementLookbackDays: 14,
  maxEmails: 15,
  maxTasks: 15,
  // Personal email from people you have written to, waiting on your answer.
  maxReplies: 10,
  replyLookbackDays: 7,
  // When the application total starts, also count this many days before today.
  backfillDays: 7,
  schoolStaleMinutes: 30,
  canvasStaleMinutes: 120,
  maxCanvasItems: 25,
  maxStatusItems: 25,
  minRefreshSeconds: 60,
  refreshEveryMinutes: 10,
};

// Settings each person picks on the extension's settings page. These are
// the values used until they save that page.
const DEFAULT_SETTINGS = {
  canvasUrl: '', // like https://canvas.school.edu. Empty means no Canvas check.
  schoolDomain: '', // like school.edu or company.com. Empty means no email check.
  ignoreSenders: [], // more mass-mail senders that should never block
  dailyApplications: 0, // applications to send each day. 0 turns this off.
  linkedin: false, // block until LinkedIn messages are answered
  tasks: false, // block until Google Tasks due today or earlier are done
  replies: false, // block until people you have emailed before get an answer
  timeZone: 'America/Los_Angeles', // when "today" starts
  freeAfter: '', // like "22:00". From then until freeUntil nothing blocks. Empty means never.
  freeUntil: '06:00', // when blocking starts again.
  projects: [], // up to 5 of { name, url, goal: 'edit' | 'time', minutes }
  githubUser: '', // your GitHub username, for GitHub projects
  workMinutes: 0, // minutes on work sites each day. 0 turns this off.
  workSites: [], // more sites that count as work (the extension decides)
  notWorkSites: [], // sites that never count as work
  goals: [], // up to 8 daily goals, like { type: 'leetcode', user: 'you', count: 3 }
};

// What a daily goal can count. Same types and limits as GOAL_TYPES in the
// extension's lib.js.
const GOAL_TYPES = {
  leetcode: { user: true, min: 1, max: 20, start: 3, url: 'https://leetcode.com/problemset/' },
  codeforces: { user: true, min: 1, max: 20, start: 2, url: 'https://codeforces.com/problemset' },
  hackerrank: { user: true, min: 1, max: 20, start: 2, url: 'https://www.hackerrank.com/dashboard' },
  codewars: { user: true, min: 1, max: 20, start: 2, url: 'https://www.codewars.com/dashboard' },
  atcoder: { user: true, min: 1, max: 20, start: 2, url: 'https://atcoder.jp/' },
  gitlab: { user: true, min: 1, max: 20, start: 1, url: 'https://gitlab.com/' },
  github: { user: true, min: 1, max: 20, start: 1, url: 'https://github.com/' },
  anki: { min: 1, max: 2000, start: 50 },
  duolingo: { user: true, min: 1, max: 1, start: 1, url: 'https://www.duolingo.com/learn' },
  finish: { min: 1, max: 50, start: 1 },
  time: { min: 5, max: 600, start: 30 },
  sentmail: { min: 1, max: 20, start: 2, mail: true },
  gotmail: { min: 1, max: 20, start: 1, mail: true },
};

// Senders that never block, for everyone. A word like "noreply" matches any
// address containing it.
const ALWAYS_IGNORE = ['noreply', 'no-reply', 'donotreply', 'do-not-reply'];

// Confirmation emails that mean "you applied". Rejections that happen to
// thank you for applying are left out.
CONFIG.applicationQuery =
  '-in:sent -from:messaging-digest-noreply@linkedin.com ' +
  '("thank you for applying" OR "thanks for applying" OR "received your application" OR ' +
  '"application received" OR "successfully submitted" OR "submitted successfully" OR ' +
  '"officially applied" OR "has your application" OR "thank you for your application" OR ' +
  '"your application was sent") ' +
  '-unfortunately -"not to move forward" -"not be moving forward" -"other candidates" -"not selected" ' +
  '-subject:reminder -subject:update -subject:"action required" -subject:"next steps" -subject:"create account"';

const DUE_TYPES = ['assignment', 'quiz', 'discussion_topic', 'sub_assignment'];

/* ---------- setup ---------- */

/** Run once from the editor. Makes the API key and the 10 minute timer. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_KEY')) {
    props.setProperty('API_KEY', Utilities.getUuid().replace(/-/g, ''));
  }
  startTimer_();
  const status = refresh();
  Logger.log('API_KEY (copy this into the extension and Shortcut): ' + props.getProperty('API_KEY'));
  Logger.log('First check: ' + JSON.stringify(status, null, 2));
}

/** Replaces any old 10 minute timer with a new one. */
function startTimer_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refresh') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refresh').timeBased().everyMinutes(CONFIG.refreshEveryMinutes).create();
}

/**
 * GET ?pair=1 on a brand-new hub. Makes the API key and the timer and hands
 * the key back once, so the extension can finish setup from the web app URL
 * alone, with no editor steps. Once a key exists this only says so, and the
 * key has to be pasted by hand.
 */
function pair_(props) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { error: 'busy' };
  try {
    if (props.getProperty('API_KEY')) return { error: 'already_set_up' };
    const key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('API_KEY', key);
    startTimer_();
    return { ok: true, key: key };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- settings ---------- */

/** Keeps only settings that look right, so a bad value cannot break the hub. */
function cleanSettings_(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  const url = String(raw.canvasUrl || '').trim().replace(/\/+$/, '');
  if (/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(url)) out.canvasUrl = url.toLowerCase();
  const domain = String(raw.schoolDomain || '').trim().replace(/^@/, '').toLowerCase();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) out.schoolDomain = domain;
  if (Array.isArray(raw.ignoreSenders)) {
    out.ignoreSenders = raw.ignoreSenders
      .map(function (x) { return String(x).trim().toLowerCase(); })
      .filter(function (x) { return /^[a-z0-9.@+_-]{2,80}$/.test(x); })
      .slice(0, 30);
  }
  const n = Number(raw.dailyApplications);
  if (Number.isInteger(n) && n >= 0 && n <= 20) out.dailyApplications = n;
  if (typeof raw.linkedin === 'boolean') out.linkedin = raw.linkedin;
  if (typeof raw.tasks === 'boolean') out.tasks = raw.tasks;
  if (typeof raw.replies === 'boolean') out.replies = raw.replies;
  if (/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(String(raw.timeZone || ''))) out.timeZone = raw.timeZone;
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.freeAfter || ''))) out.freeAfter = raw.freeAfter;
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.freeUntil || ''))) out.freeUntil = raw.freeUntil;
  out.projects = cleanProjects_(raw.projects);
  if (/^[A-Za-z0-9-]{1,39}$/.test(String(raw.githubUser || ''))) out.githubUser = raw.githubUser;
  const w = Number(raw.workMinutes);
  if (Number.isInteger(w) && w >= 0 && w <= 720) out.workMinutes = w;
  out.workSites = cleanHosts_(raw.workSites);
  out.notWorkSites = cleanHosts_(raw.notWorkSites);
  out.goals = cleanGoals_(raw.goals);
  return out;
}

/** Same rules as cleanHosts in the extension: plain site names, up to 50. */
function cleanHosts_(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[,\s]+/);
  const out = [];
  for (let i = 0; i < list.length && out.length < 50; i++) {
    let text = String(list[i] || '').trim().toLowerCase();
    if (!text) continue;
    if (!/^[a-z]+:\/\//.test(text)) text = 'https://' + text;
    const m = /^https?:\/\/([^\/?#:]+)/.exec(text);
    if (!m) continue;
    const host = m[1].replace(/^www\./, '');
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) && out.indexOf(host) < 0) out.push(host);
  }
  return out;
}

/* ---------- projects ---------- */

/**
 * What a project link points to. Same rules as parseProject in the
 * extension's lib.js, so both work out the same key.
 */
function parseProject_(url) {
  let text = String(url || '').trim();
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) text = 'https://' + text;
  const m0 = /^https?:\/\/([^\/?#:]+)(?::\d+)?([^?#]*)/i.exec(text);
  if (!m0 || !/\.[a-z]{2,}$/i.test(m0[1])) return null;
  const host = m0[1].toLowerCase().replace(/^www\./, '');
  const path = m0[2] || '/';
  let m;
  if (host === 'figma.com' && (m = /^\/(?:design|file|board|proto|slides)\/([A-Za-z0-9]{10,})/.exec(path))) {
    return { type: 'figma', key: 'figma:' + m[1], id: m[1], canEdit: true };
  }
  if (host === 'docs.google.com' && (m = /^\/(document|spreadsheets|presentation|forms)\/d\/([A-Za-z0-9_-]{20,})/.exec(path))) {
    return { type: 'gdoc', key: 'gdoc:' + m[2], id: m[2], canEdit: true };
  }
  if (host === 'github.com' && (m = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)/.exec(path))) {
    const repo = (m[1] + '/' + m[2].replace(/\.git$/, '')).toLowerCase();
    return { type: 'github', key: 'github:' + repo, id: repo, canEdit: true };
  }
  const prefix = path.replace(/\/+$/, '').toLowerCase();
  return { type: 'web', key: 'web:' + host + prefix, id: host + prefix, host: host, canEdit: false };
}

function cleanProjects_(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = {};
  const out = [];
  for (let i = 0; i < raw.length && out.length < 5; i++) {
    const r = raw[i];
    if (!r || typeof r !== 'object') continue;
    const p = parseProject_(r.url);
    if (!p || seen[p.key]) continue;
    seen[p.key] = true;
    const minutes = Number(r.minutes);
    out.push({
      name: String(r.name || '').trim().slice(0, 40) || p.id,
      url: String(r.url).trim().slice(0, 300),
      goal: r.goal === 'edit' && p.canEdit ? 'edit' : 'time',
      minutes: Number.isInteger(minutes) && minutes >= 5 && minutes <= 600 ? minutes : 30,
    });
  }
  return out;
}

/* ---------- daily goals ---------- */

/** The id a goal's count is saved under. Same as goalKey in the extension. */
function goalKey_(goal) {
  if (goal.type === 'time') return parseProject_(goal.url).key;
  if (goal.type === 'gotmail') return 'gotmail:' + goal.phrase.toLowerCase();
  if (goal.type === 'finish') return 'finish:' + parseProject_(goal.url).key.slice(0, 100) + ':' + goal.phrase.toLowerCase();
  return goal.type + (goal.user ? ':' + goal.user.toLowerCase() : '');
}

/** Same rules as cleanGoals in the extension: up to 8 valid goals, one per thing counted. */
function cleanGoals_(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = {};
  const out = [];
  for (let i = 0; i < raw.length && out.length < 8; i++) {
    const r = raw[i];
    const type = r && Object.prototype.hasOwnProperty.call(GOAL_TYPES, r.type) ? GOAL_TYPES[r.type] : null;
    if (!type) continue;
    const goal = { type: r.type };
    if (type.user) {
      if (!/^[A-Za-z0-9._-]{1,40}$/.test(String(r.user || ''))) continue;
      goal.user = String(r.user);
    }
    if (r.type === 'time' || r.type === 'finish') {
      const p = parseProject_(r.url);
      if (!p) continue;
      goal.url = String(r.url).trim().slice(0, 300);
      goal.name = String(r.name || '').trim().slice(0, 40) || p.host || p.id;
    }
    if (r.type === 'gotmail' || r.type === 'finish') {
      goal.phrase = String(r.phrase || '').replace(/["\\\s]+/g, ' ').trim().slice(0, 80);
      if (goal.phrase.length < 3) continue;
    }
    if (r.type === 'gotmail') {
      goal.name = String(r.name || '').trim().slice(0, 40) || goal.phrase.slice(0, 40);
    }
    const n = Number(r.count);
    goal.count = Number.isInteger(n) && n >= type.min && n <= type.max ? n : type.start;
    const key = goalKey_(goal);
    if (seen[key]) continue;
    seen[key] = true;
    out.push(goal);
  }
  return out;
}

/**
 * Counts today's email goals in this account's Gmail. For emails you send,
 * only new conversations count (a thread's id is the id of its first
 * message), so answering someone or writing to yourself does not. For emails
 * you get, each conversation with the phrase counts once.
 */
function countMailGoals_(now, s) {
  const after = ' after:' + Math.floor(midnight_(now, s) / 1000);
  const counts = {};
  s.goals.forEach(function (goal) {
    if (!GOAL_TYPES[goal.type].mail) return;
    const sent = goal.type === 'sentmail';
    const q = (sent ? 'in:sent -to:me' : '-in:sent -in:drafts "' + goal.phrase + '"') + after;
    const list = (Gmail.Users.Messages.list('me', { q: q, maxResults: 50 }) || {}).messages || [];
    const threads = {};
    list.forEach(function (m) { if (!sent || m.id === m.threadId) threads[m.threadId] = true; });
    counts[goalKey_(goal)] = Object.keys(threads).length;
  });
  return counts;
}

/** How much of each daily goal is done today, as [{ goal, done }]. */
function goalProgress_(props, now, s, mailGoals) {
  const day = dayKey_(now, s);
  const report = readJson_(props, 'PROJECTS_REPORT');
  const today = report && report.day === day ? report : {};
  const mail = mailGoals && mailGoals.day === day ? mailGoals.counts : {};
  return s.goals.map(function (goal) {
    const from = GOAL_TYPES[goal.type].mail ? mail : goal.type === 'time' ? today.minutes : today.counts;
    return { goal: goal, done: (from && from[goalKey_(goal)]) || 0 };
  });
}

/** Goals met today, for the "done today" list. Job applications is one of them. */
function doneGoals_(progress, applied, s) {
  const names = {
    leetcode: 'LeetCode', codeforces: 'Codeforces', hackerrank: 'HackerRank', codewars: 'Codewars', atcoder: 'AtCoder',
    github: 'GitHub pushes', gitlab: 'GitLab pushes', anki: 'Anki cards', duolingo: 'Duolingo', sentmail: 'New emails sent',
  };
  const out = progress
    .filter(function (p) { return p.done >= p.goal.count; })
    .map(function (p) { return { name: p.goal.name || names[p.goal.type], done: p.done, count: p.goal.count, unit: p.goal.type === 'time' ? 'min' : '' }; });
  if (s.dailyApplications > 0 && applied >= s.dailyApplications) out.push({ name: 'Applications', done: applied, count: s.dailyApplications, unit: '' });
  return out;
}

/** One item per daily goal that is not met yet. */
function goalItems_(progress) {
  const items = [];
  progress.forEach(function (p) {
    const goal = p.goal;
    const done = p.done;
    const left = goal.count - done;
    if (left <= 0) return;
    let url = GOAL_TYPES[goal.type].url || '';
    if (goal.url) url = /^https:\/\//.test(goal.url) ? goal.url : 'https://' + goal.url.replace(/^http:\/\//, '');
    items.push({
      source: 'goals',
      kind: 'goal',
      goal: goal.type,
      title: goalTitle_(goal, left),
      detail: goal.type === 'time' ? done + ' of ' + goal.count + ' min' : goal.count === 1 ? 'Not done yet' : done + ' of ' + goal.count + ' done',
      at: '',
      url: url,
    });
  });
  return items;
}

function goalTitle_(goal, left) {
  const some = function (one) { return left + ' more ' + one + (left === 1 ? '' : 's'); };
  if (goal.type === 'leetcode') return 'Solve ' + some('LeetCode problem');
  if (goal.type === 'codeforces') return 'Solve ' + some('Codeforces problem');
  if (goal.type === 'hackerrank') return 'Solve ' + some('HackerRank challenge');
  if (goal.type === 'codewars') return 'Solve ' + left + ' more Codewars kata';
  if (goal.type === 'atcoder') return 'Solve ' + some('AtCoder problem');
  if (goal.type === 'gitlab') return 'Push to GitLab ' + (goal.count === 1 ? 'today' : some('time'));
  if (goal.type === 'finish') return 'Finish ' + left + ' more on ' + goal.name;
  if (goal.type === 'github') return 'Push to GitHub ' + (goal.count === 1 ? 'today' : some('time'));
  if (goal.type === 'anki') return 'Review ' + some('Anki card');
  if (goal.type === 'duolingo') return "Do today's Duolingo lesson";
  if (goal.type === 'sentmail') return 'Send ' + some('new email');
  if (goal.type === 'gotmail') return goal.name + ': ' + left + ' more today';
  return 'Spend time on ' + goal.name;
}

/** Keeps a projects report from the extension to plain numbers and true values. */
function cleanProjectsReport_(body, now) {
  const minutes = {};
  const edited = {};
  const ok = function (k) { return typeof k === 'string' && k.length <= 200 && /^(figma|gdoc|github|web):/.test(k); };
  Object.keys(body.minutes || {}).slice(0, 20).forEach(function (k) {
    const n = Number(body.minutes[k]);
    if (ok(k) && Number.isInteger(n) && n >= 0 && n <= 1440) minutes[k] = n;
  });
  Object.keys(body.edited || {}).slice(0, 20).forEach(function (k) {
    if (ok(k) && body.edited[k] === true) edited[k] = true;
  });
  const counts = {};
  Object.keys(body.counts || {}).slice(0, 20).forEach(function (k) {
    const n = Number(body.counts[k]);
    const type = GOAL_TYPES[k.split(':')[0]];
    if (k.length <= 200 && type && !type.mail && Number.isInteger(n) && n >= 0 && n <= 100000) counts[k] = n;
  });
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || '')) ? body.day : '';
  const work = Number(body.work);
  return { day: day, minutes: minutes, edited: edited, counts: counts, work: Number.isInteger(work) && work >= 0 && work <= 1440 ? work : 0, reportedAt: now.toISOString() };
}

/**
 * Checks Google Docs projects with an "any change today" goal. A file counts
 * when its last change today was yours. Once counted it stays counted until
 * midnight, even if someone else edits after you.
 */
function checkDocEdits_(props, now, s) {
  const day = dayKey_(now, s);
  const prev = readJson_(props, 'PROJECT_DOCS');
  const state = prev && prev.day === day ? prev : { day: day, edited: {} };
  s.projects.forEach(function (project) {
    const p = parseProject_(project.url);
    if (project.goal !== 'edit' || p.type !== 'gdoc' || state.edited[p.key]) return;
    const f = Drive.Files.get(p.id, { fields: 'modifiedTime,lastModifyingUser(me)', supportsAllDrives: true });
    const mine = f && f.lastModifyingUser && f.lastModifyingUser.me;
    if (mine && f.modifiedTime && dayKey_(new Date(f.modifiedTime), s) === day) state.edited[p.key] = true;
  });
  props.setProperty('PROJECT_DOCS', JSON.stringify(state));
  return state;
}

/** One item per project whose goal for today is not met yet. */
function projectItems_(props, now, s, errors) {
  const chromeGoals = s.goals.some(function (g) { return !GOAL_TYPES[g.type].mail; });
  if (!s.projects.length && !s.workMinutes && !chromeGoals) return [];
  const day = dayKey_(now, s);
  const needsChrome = chromeGoals || s.workMinutes > 0 || s.projects.some(function (p) { return parseProject_(p.url).type !== 'gdoc' || p.goal === 'time'; });
  const report = readJson_(props, 'PROJECTS_REPORT');
  if (needsChrome) {
    if (!report) {
      errors.push('projects: no report yet (open Chrome with the Clearance extension)');
    } else {
      const minutes = Math.round((now.getTime() - Date.parse(report.reportedAt)) / 60000);
      if (minutes > CONFIG.projectsStaleMinutes) errors.push('projects: last report from Chrome was ' + minutes + ' min ago');
    }
  }
  const today = report && report.day === day ? report : { minutes: {}, edited: {}, work: 0 };
  const docs = readJson_(props, 'PROJECT_DOCS');
  const docEdits = docs && docs.day === day ? docs.edited : {};
  const items = [];
  if (s.workMinutes > 0 && (today.work || 0) < s.workMinutes) {
    items.push({ source: 'projects', kind: 'project', title: 'Work time', detail: (today.work || 0) + ' of ' + s.workMinutes + ' min', goal: 'work', at: '', url: '' });
  }
  s.projects.forEach(function (project) {
    const p = parseProject_(project.url);
    const url = /^https:\/\//.test(project.url) ? project.url : 'https://' + project.url;
    if (project.goal === 'edit') {
      if (today.edited[p.key] || docEdits[p.key]) return;
      items.push({ source: 'projects', kind: 'project', title: 'Work on ' + project.name, detail: 'No changes yet today', goal: 'edit', at: '', url: url });
    } else {
      const done = today.minutes[p.key] || 0;
      if (done >= project.minutes) return;
      items.push({ source: 'projects', kind: 'project', title: 'Work on ' + project.name, detail: done + ' of ' + project.minutes + ' min', goal: 'time', at: '', url: url });
    }
  });
  return items;
}

/**
 * During your free time nothing blocks. The list stays so you
 * can still see it. Checked when the status is read, so it starts and ends
 * on time instead of waiting for the next check.
 */
function withFreeTime_(status, s, now) {
  if (!status || !s.freeAfter) return status;
  const clock = Utilities.formatDate(now, s.timeZone, 'HH:mm');
  const started = clock >= s.freeAfter;
  const over = clock >= s.freeUntil;
  // 10 PM to 6 AM runs past midnight. 12:30 AM to 6 AM does not.
  const free = s.freeAfter > s.freeUntil ? started || !over : started && !over;
  if (!free) return status;
  const out = JSON.parse(JSON.stringify(status));
  out.blocked = false;
  out.freeAfter = s.freeAfter;
  out.freeUntil = s.freeUntil;
  return out;
}

/** "22:00" -> "10 PM", "21:30" -> "9:30 PM". */
function clockLabel_(hhmm) {
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3);
  return ((h % 12) || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? ' AM' : ' PM');
}

function settings_(props) {
  return cleanSettings_(readJson_(props || PropertiesService.getScriptProperties(), 'SETTINGS'));
}

/** Unread mail from your school or work domain in the last 3 days, or null when none is set. */
function emailQuery_(s) {
  if (!s.schoolDomain) return null;
  return 'is:unread in:inbox newer_than:3d from:' + s.schoolDomain + ' ' +
    '-category:promotions -category:social ' +
    ALWAYS_IGNORE.concat(s.ignoreSenders).map(function (x) { return '-from:' + x; }).join(' ');
}

/* ---------- web endpoints ---------- */

/**
 * GET ?key=...            -> JSON status
 * GET ?key=...&refresh=1  -> re-check Gmail (and Canvas, with a token) first
 * GET ?key=...&format=text -> one line for the iPhone Shortcut,
 *                            starting with "Blocked:" or "Clear:"
 * GET ?key=...&settings=1  -> your settings, for the school script
 * GET ?pair=1              -> on a new hub only: makes and returns the API key
 */
function doGet(e) {
  const p = (e && e.parameter) || {};
  const props = PropertiesService.getScriptProperties();
  if (p.pair === '1') return json_(pair_(props));
  if (!authorized_(p.key, props)) return json_({ error: 'unauthorized' });
  if (p.settings === '1') return json_({ settings: settings_(props) });

  let status = readJson_(props, 'STATUS');
  const personal = readJson_(props, 'PERSONAL_REPORT');
  const age = personal ? Date.now() - Date.parse(personal.checkedAt) : Infinity;
  if (!status || !personal || (p.refresh === '1' && age > CONFIG.minRefreshSeconds * 1000)) {
    status = refresh();
  }
  const s = settings_(props);
  if (status) status.streak = streakView_(readJson_(props, 'STREAK'), new Date(), s);
  status = withFreeTime_(status, s, new Date());
  if (p.format === 'text') {
    return ContentService.createTextOutput(toText_(status, new Date()))
      .setMimeType(ContentService.MimeType.TEXT);
  }
  return json_(status);
}

/**
 * Reports come in here:
 *   {key, items}                   from the school script every 5 minutes
 *   {key, source: 'canvas', items} from the Chrome extension every 5 minutes
 *   {key, source: 'linkedin', items} from the Chrome extension every 5 minutes
 *   {key, source: 'projects', day, minutes, edited, counts} from the extension every 5 minutes
 *   {key, source: 'settings', settings} from the extension's settings page
 * Each report is saved on its own, then the status is rebuilt right away so
 * finishing something unblocks without waiting for the 10 minute timer.
 */
function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ error: 'bad json' });
  }
  const props = PropertiesService.getScriptProperties();
  if (!authorized_(body.key, props)) return json_({ error: 'unauthorized' });
  const list = Array.isArray(body.items) ? body.items : [];
  const now = new Date();

  let items;
  if (body.source === 'settings') {
    const s = cleanSettings_(body.settings);
    props.setProperty('SETTINGS', JSON.stringify(s));
    compose_(props, now);
    return json_({ ok: true, settings: s });
  }
  if (body.source === 'canvas') {
    if (props.getProperty('CANVAS_TOKEN')) return json_({ ok: true, ignored: 'hub checks Canvas itself' });
    items = cleanCanvasItems_(list);
    props.setProperty('CANVAS_REPORT', JSON.stringify({ items: items, reportedAt: now.toISOString() }));
  } else if (body.source === 'projects') {
    const report = cleanProjectsReport_(body, now);
    props.setProperty('PROJECTS_REPORT', JSON.stringify(report));
    items = Object.keys(report.minutes).concat(Object.keys(report.edited));
  } else if (body.source === 'linkedin') {
    items = cleanLinkedinItems_(list);
    props.setProperty('LINKEDIN_REPORT', JSON.stringify({ items: items, reportedAt: now.toISOString() }));
  } else {
    items = cleanSchoolItems_(list);
    props.setProperty('SCHOOL_REPORT', JSON.stringify({ items: items, reportedAt: now.toISOString() }));
  }
  compose_(props, now);
  return json_({ ok: true, received: items.length });
}

function cleanSchoolItems_(list) {
  return list.slice(0, CONFIG.maxEmails).map(function (i) {
    let url = typeof i.url === 'string' && i.url.indexOf('https://mail.google.com/') === 0 ? i.url : '';
    // School scripts set up before v0.15.2 send a link style that Gmail no longer opens.
    const old = /^https:\/\/mail\.google\.com\/mail\/u\/([^\/?#]+@[^\/?#]+)\/#inbox\/(\w+)$/.exec(url);
    if (old) url = 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(old[1]) + '#all/' + old[2];
    return {
      source: 'gmail-school',
      kind: 'email',
      account: 'school',
      title: clip_(String(i.title || '(no subject)')),
      from: clip_(String(i.from || ''), 60),
      at: String(i.at || ''),
      url: url,
    };
  });
}

function cleanCanvasItems_(list) {
  const canvasUrl = settings_().canvasUrl;
  const base = canvasUrl ? canvasUrl + '/' : null;
  return list
    .filter(function (i) { return i && (i.kind === 'due' || i.kind === 'announcement'); })
    .slice(0, CONFIG.maxCanvasItems)
    .map(function (i) {
      return {
        source: i.kind === 'due' ? 'canvas-due' : 'canvas-announcements',
        kind: i.kind,
        title: clip_(String(i.title || 'Untitled')),
        course: clip_(String(i.course || ''), 40),
        at: String(i.at || ''),
        url: base && typeof i.url === 'string' && i.url.indexOf(base) === 0 ? i.url : '',
      };
    });
}

function cleanLinkedinItems_(list) {
  return list
    .filter(function (i) { return i && typeof i === 'object'; })
    .slice(0, CONFIG.maxLinkedinItems)
    .map(function (i) {
      return {
        source: 'linkedin',
        kind: 'linkedin',
        title: clip_(String(i.title || 'A LinkedIn message')),
        from: clip_(String(i.from || ''), 60),
        at: String(i.at || ''),
        url: typeof i.url === 'string' && i.url.indexOf('https://www.linkedin.com/') === 0 ? i.url : '',
      };
    });
}

/* ---------- the check ---------- */

/** Checks Gmail (and Canvas, with a token), then rebuilds the status. Runs on the timer. */
function refresh() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    return readJson_(PropertiesService.getScriptProperties(), 'STATUS');
  }
  try {
    const now = new Date();
    const props = PropertiesService.getScriptProperties();
    const s = settings_(props);
    const errors = [];

    // If a source fails, keep what it said last time instead of
    // unblocking just because Canvas or Gmail had a hiccup.
    function collect(source, fn, previous) {
      try {
        return fn();
      } catch (err) {
        errors.push(source + ': ' + (err && err.message ? err.message : String(err)));
        return ((previous && previous.items) || []).filter(function (i) { return i.source === source; });
      }
    }

    if (s.canvasUrl && props.getProperty('CANVAS_TOKEN')) {
      const prevCanvas = readJson_(props, 'CANVAS_REPORT');
      let courses = null;
      const getCourses = function () {
        if (!courses) courses = getCourses_();
        return courses;
      };
      const due = collect('canvas-due', function () { return getDueItems_(now, getCourses()); }, prevCanvas);
      const ann = CONFIG.countAnnouncements
        ? collect('canvas-announcements', function () { return getAnnouncementItems_(now, getCourses()); }, prevCanvas)
        : [];
      props.setProperty('CANVAS_REPORT', JSON.stringify({ items: due.concat(ann), reportedAt: now.toISOString() }));
    }

    const prevPersonal = readJson_(props, 'PERSONAL_REPORT');
    const mail = collect('gmail-personal', function () { return searchEmail_('personal', emailQuery_(s)); }, prevPersonal);
    if (s.replies) {
      const replies = collect('gmail-replies', function () { return getReplyItems_(s); }, readJson_(props, 'REPLIES_REPORT'));
      props.setProperty('REPLIES_REPORT', JSON.stringify({ items: replies, checkedAt: now.toISOString() }));
    }
    const day = dayKey_(now, s);
    let applied;
    try {
      applied = s.dailyApplications > 0 ? countApplications_(now, s) : { day: day, count: 0, companies: [] };
      if (s.dailyApplications > 0) tallyApplications_(props, applied, now, s);
    } catch (err) {
      errors.push('applications: ' + (err && err.message ? err.message : String(err)));
      const prev = prevPersonal && prevPersonal.applied;
      applied = prev && prev.day === day ? prev : { day: day, count: 0, companies: [] };
    }
    let mailGoals = { day: day, counts: {} };
    try {
      mailGoals.counts = countMailGoals_(now, s);
    } catch (err) {
      errors.push('email goals: ' + (err && err.message ? err.message : String(err)));
      const prev = prevPersonal && prevPersonal.mailGoals;
      if (prev && prev.day === day) mailGoals = prev;
    }
    const tasks = s.tasks
      ? collect('tasks', function () { return getTaskItems_(now, s); }, { items: (prevPersonal && prevPersonal.tasks) || [] })
      : [];
    if (s.projects.some(function (p) { return p.goal === 'edit' && parseProject_(p.url).type === 'gdoc'; })) {
      try {
        checkDocEdits_(props, now, s);
      } catch (err) {
        errors.push('google docs: ' + (err && err.message ? err.message : String(err)));
      }
    }
    props.setProperty('PERSONAL_REPORT', JSON.stringify({ items: mail, tasks: tasks, applied: applied, mailGoals: mailGoals, errors: errors, checkedAt: now.toISOString() }));

    return compose_(props, now);
  } finally {
    lock.releaseLock();
  }
}

/** Combines the saved Canvas, personal mail and school mail reports into one status. */
function compose_(props, now) {
  const s = settings_(props);
  const personal = readJson_(props, 'PERSONAL_REPORT') || { items: [], errors: [] };
  const errors = (personal.errors || []).slice();
  const canvas = s.canvasUrl ? readCanvasReport_(props, now, errors) : [];
  const due = canvas
    .filter(function (i) { return i.kind === 'due'; })
    .sort(function (a, b) { return Date.parse(a.at) - Date.parse(b.at); });
  const ann = CONFIG.countAnnouncements ? canvas.filter(function (i) { return i.kind === 'announcement'; }) : [];
  const school = readSchoolReport_(props, now, errors);
  const quota = quotaItems_(personal.applied, now, s);
  const linkedin = s.linkedin ? readLinkedinReport_(props, now, errors) : [];
  const tasks = s.tasks ? personal.tasks || [] : [];
  const projects = projectItems_(props, now, s, errors);
  const goalsToday = goalProgress_(props, now, s, personal.mailGoals);
  const goals = goalItems_(goalsToday);
  const replies = s.replies ? (readJson_(props, 'REPLIES_REPORT') || {}).items || [] : [];
  const status = buildStatus_(due.concat(tasks, projects, goals, quota, linkedin, replies, ann, personal.items || [], school), now.toISOString(), errors);
  status.applied = { count: appliedToday_(personal.applied, now, s), goal: s.dailyApplications };
  status.done = doneGoals_(goalsToday, status.applied.count, s);
  const tally = readJson_(props, 'APPLIED_TOTAL');
  if (tally) {
    status.applied.total = (tally.before || 0) + (tally.count || 0);
    status.applied.since = tally.since;
  }
  status.streak = streakView_(updateStreak_(props, status, now, s), now, s);
  props.setProperty('STATUS', JSON.stringify(status));
  return status;
}

/* ---------- streak ---------- */

/**
 * A day counts once your whole list is clear at some point that day. Free
 * time does not count, since the real list is checked here, before free time
 * is applied. Missing a day starts the streak over.
 */
function updateStreak_(props, status, now, s) {
  const st = readJson_(props, 'STREAK') || { current: 0, best: 0, lastDay: '' };
  const today = dayKey_(now, s);
  if (status.blocked || st.lastDay === today) return st;
  st.current = st.lastDay === prevDay_(today) ? (st.current || 0) + 1 : 1;
  st.best = Math.max(st.best || 0, st.current);
  st.lastDay = today;
  props.setProperty('STREAK', JSON.stringify(st));
  return st;
}

/** What to show: the streak is still alive if you cleared today or yesterday. */
function streakView_(st, now, s) {
  st = st || { current: 0, best: 0, lastDay: '' };
  const today = dayKey_(now, s);
  const alive = st.lastDay === today || st.lastDay === prevDay_(today);
  return { current: alive ? st.current || 0 : 0, best: st.best || 0, doneToday: st.lastDay === today };
}

/** "2026-03-09" -> "2026-03-08". Works on the date itself, so clock changes can't skip a day. */
function prevDay_(key) {
  const d = new Date(key + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** One "send N more" item until today's goal is met. */
function quotaItems_(applied, now, s) {
  const done = appliedToday_(applied, now, s);
  const left = s.dailyApplications - done;
  if (left <= 0) return [];
  return [{
    source: 'quota',
    kind: 'quota',
    title: 'Send ' + left + ' more application' + (left === 1 ? '' : 's') + ' today',
    detail: done + ' of ' + s.dailyApplications + ' done',
    at: '',
    url: '',
  }];
}

function appliedToday_(applied, now, s) {
  return applied && applied.day === dayKey_(now, s) ? applied.count || 0 : 0;
}

function dayKey_(now, s) {
  return Utilities.formatDate(now, (s || settings_()).timeZone, 'yyyy-MM-dd');
}

/** Counts today's "thanks for applying" emails, one per company and role. */
function countApplications_(now, s) {
  const found = countBetween_(midnight_(now, s), null);
  return { day: dayKey_(now, s), count: found.count, companies: found.companies };
}

function midnight_(now, s) {
  return Date.parse(Utilities.formatDate(now, s.timeZone, "yyyy-MM-dd'T'00:00:00XXX"));
}

/**
 * Keeps a running total of applications since the hub started counting.
 * Today's count only grows, so the highest one seen is kept. When a new day
 * starts, the day that just ended is counted once more in full, so a
 * confirmation that came in after the last check of the night still counts.
 */
function tallyApplications_(props, applied, now, s) {
  const start = midnight_(now, s);
  const t = readJson_(props, 'APPLIED_TOTAL') || startTally_(applied, now, s);
  if (t.day !== applied.day) {
    let last = t.count || 0;
    try {
      if (t.dayStart) last = Math.max(last, countBetween_(t.dayStart, start).count);
    } catch (err) {
      // keep what was counted during the day
    }
    t.before = (t.before || 0) + last;
    t.day = applied.day;
    t.dayStart = start;
    t.count = 0;
  }
  t.count = Math.max(t.count || 0, applied.count || 0);
  props.setProperty('APPLIED_TOTAL', JSON.stringify(t));
  return t;
}

/**
 * Starts the total with the past CONFIG.backfillDays days already counted,
 * one day at a time with the same rules as the daily goal. If Gmail fails,
 * it starts from today instead.
 */
function startTally_(applied, now, s) {
  const start = midnight_(now, s);
  const t = { since: applied.day, before: 0, day: applied.day, dayStart: start, count: 0 };
  try {
    let before = 0;
    let end = start;
    let since = applied.day;
    for (let k = 1; k <= CONFIG.backfillDays; k++) {
      const day = new Date(start - k * 24 * 3600 * 1000 + 12 * 3600 * 1000);
      const dayStart = midnight_(day, s);
      before += countBetween_(dayStart, end).count;
      end = dayStart;
      since = dayKey_(day, s);
    }
    t.before = before;
    t.since = since;
  } catch (err) {
    // start from today
  }
  return t;
}

/** Counts "thanks for applying" emails from startMs up to endMs (or now), one per company and role. */
function countBetween_(startMs, endMs) {
  const q = CONFIG.applicationQuery + ' after:' + Math.floor(startMs / 1000) + (endMs ? ' before:' + Math.floor(endMs / 1000) : '');
  const res = Gmail.Users.Messages.list('me', { q: q, maxResults: 50 });
  const seen = {};
  const companies = [];
  ((res && res.messages) || []).forEach(function (m) {
    const msg = Gmail.Users.Messages.get('me', m.id, { format: 'metadata', metadataHeaders: ['Subject', 'From'] });
    const h = {};
    ((msg.payload && msg.payload.headers) || []).forEach(function (x) { h[x.name.toLowerCase()] = x.value; });
    // The same confirmation sent twice should count once.
    const key = (h.from || '') + '|' + (h.subject || '');
    if (seen[key]) return;
    seen[key] = true;
    companies.push(clip_(h.subject || '(no subject)', 80));
  });
  return { count: companies.length, companies: companies.slice(0, 10) };
}

function readLinkedinReport_(props, now, errors) {
  const report = readJson_(props, 'LINKEDIN_REPORT');
  if (!report) {
    errors.push('linkedin: no report yet (open Chrome with the Clearance extension, signed in to LinkedIn)');
    return [];
  }
  const minutes = Math.round((now.getTime() - Date.parse(report.reportedAt)) / 60000);
  if (minutes > CONFIG.linkedinStaleMinutes) {
    errors.push('linkedin: last report from Chrome was ' + minutes + ' min ago');
  }
  return report.items || [];
}

function readCanvasReport_(props, now, errors) {
  const report = readJson_(props, 'CANVAS_REPORT');
  if (!report) {
    errors.push('canvas: no report yet (open Chrome with the Clearance extension, signed in to Canvas)');
    return [];
  }
  const minutes = Math.round((now.getTime() - Date.parse(report.reportedAt)) / 60000);
  if (minutes > CONFIG.canvasStaleMinutes) {
    errors.push('canvas: last report from Chrome was ' + minutes + ' min ago');
  }
  // Drop work whose due time passed after the report was sent.
  return (report.items || []).filter(function (i) {
    return i.kind !== 'due' || !i.at || Date.parse(i.at) >= now.getTime();
  });
}

function buildStatus_(items, checkedAt, errors) {
  const count = function (kind) {
    return items.filter(function (i) { return i.kind === kind; }).length;
  };
  return {
    blocked: items.length > 0,
    // Only the first 25 are listed, to stay under the 9 KB property limit.
    items: items.slice(0, CONFIG.maxStatusItems),
    total: items.length,
    counts: {
      due: count('due'),
      announcements: count('announcement'),
      email: count('email'),
      quota: count('quota'),
      linkedin: count('linkedin'),
      tasks: count('task'),
      projects: count('project'),
      goals: count('goal'),
      replies: count('reply'),
    },
    checkedAt: checkedAt,
    errors: errors,
  };
}

/* ---------- Canvas ---------- */

/** Active courses as { "course_123": "COGS 14B" }. */
function getCourses_() {
  const list = canvasGet_('/api/v1/courses', [['enrollment_state', 'active'], ['per_page', '100']]);
  const names = {};
  list.forEach(function (c) {
    if (c && c.id) names['course_' + c.id] = prettyCourse_(c.course_code || c.name || '');
  });
  return names;
}

/** Assignments, quizzes and graded discussions due in the next 48 hours that you have not turned in. */
function getDueItems_(now, courses) {
  const end = new Date(now.getTime() + CONFIG.dueWindowHours * 3600 * 1000);
  const items = canvasGet_('/api/v1/planner/items', [
    ['start_date', now.toISOString()],
    ['end_date', end.toISOString()],
    ['per_page', '100'],
  ]);
  return items
    .filter(isOutstanding_)
    .map(function (it) {
      const p = it.plannable || {};
      return {
        source: 'canvas-due',
        kind: 'due',
        title: clip_(p.title || p.name || 'Untitled'),
        course: courses['course_' + it.course_id] || it.context_name || '',
        at: it.plannable_date,
        url: absUrl_(it.html_url),
      };
    })
    .sort(function (a, b) { return Date.parse(a.at) - Date.parse(b.at); });
}

function isOutstanding_(it) {
  if (DUE_TYPES.indexOf(it.plannable_type) < 0) return false;
  if (it.planner_override && it.planner_override.marked_complete) return false;
  const s = it.submissions;
  if (s && (s.submitted || s.excused || s.graded)) return false;
  return true;
}

/** Announcements from the last 14 days that you have not opened. */
function getAnnouncementItems_(now, courses) {
  const codes = Object.keys(courses);
  if (!codes.length) return [];
  const start = new Date(now.getTime() - CONFIG.announcementLookbackDays * 86400 * 1000);
  const params = codes.map(function (c) { return ['context_codes[]', c]; }).concat([
    ['start_date', start.toISOString()],
    ['end_date', now.toISOString()],
    ['active_only', 'true'],
    ['per_page', '100'],
  ]);
  return canvasGet_('/api/v1/announcements', params)
    .filter(function (a) { return a.read_state === 'unread'; })
    .map(function (a) {
      return {
        source: 'canvas-announcements',
        kind: 'announcement',
        title: clip_(a.title || 'Announcement'),
        course: courses[a.context_code] || '',
        at: a.posted_at,
        url: absUrl_(a.html_url),
      };
    });
}

function canvasGet_(path, params) {
  const token = PropertiesService.getScriptProperties().getProperty('CANVAS_TOKEN');
  if (!token) throw new Error('CANVAS_TOKEN is not set in Script properties');
  let url = settings_().canvasUrl + path + '?' + qs_(params);
  let out = [];
  for (let page = 0; url && page < 5; page++) {
    const res = UrlFetchApp.fetch(url, {
      headers: { Authorization: 'Bearer ' + token },
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    if (code === 401) throw new Error('Canvas rejected the token (401). Make a new one.');
    if (code !== 200) throw new Error('Canvas returned ' + code + ' for ' + path);
    out = out.concat(JSON.parse(res.getContentText()));
    url = nextLink_(res.getHeaders());
  }
  return out;
}

function nextLink_(headers) {
  const link = headers.Link || headers.link;
  if (!link) return null;
  const m = /<([^>]+)>;\s*rel="next"/.exec(link);
  return m ? m[1] : null;
}

/* ---------- Google Tasks ---------- */

/**
 * Open tasks due today or earlier, from every list in Google Tasks (the same
 * tasks you see in Gmail, Calendar and the Tasks app). Tasks with no date
 * never block, so a long someday list does not lock you out.
 */
function getTaskItems_(now, s) {
  const today = dayKey_(now, s);
  const lists = [];
  let page;
  do {
    const r = Tasks.Tasklists.list({ maxResults: 100, pageToken: page });
    ((r && r.items) || []).forEach(function (l) { lists.push(l); });
    page = r && r.nextPageToken;
  } while (page);
  const items = [];
  lists.forEach(function (list) {
    let token;
    do {
      const r = Tasks.Tasks.list(list.id, { showCompleted: false, showHidden: false, maxResults: 100, pageToken: token });
      ((r && r.items) || []).forEach(function (t) {
        const item = taskItem_(t, list.title, today);
        if (item) items.push(item);
      });
      token = r && r.nextPageToken;
    } while (token);
  });
  return items
    .sort(function (a, b) { return a.day < b.day ? -1 : a.day > b.day ? 1 : 0; })
    .slice(0, CONFIG.maxTasks);
}

/** One Google Task as a status item, or null if it should not block today. */
function taskItem_(t, listTitle, today) {
  // Google Tasks keeps only the date, written as midnight UTC.
  const day = typeof t.due === 'string' ? t.due.slice(0, 10) : '';
  if (!t.title || t.status === 'completed' || t.deleted || !day || day > today) return null;
  const link = typeof t.webViewLink === 'string' && t.webViewLink.indexOf('https://tasks.google.com/') === 0;
  return {
    source: 'tasks',
    kind: 'task',
    title: clip_(t.title),
    list: clip_(listTitle || '', 60),
    day: day,
    overdue: day < today,
    at: '',
    url: link ? t.webViewLink : 'https://tasks.google.com/',
  };
}

/* ---------- Gmail (same code as the school script) ---------- */

function searchEmail_(account, query) {
  if (!query) return [];
  const res = Gmail.Users.Messages.list('me', { q: query, maxResults: CONFIG.maxEmails });
  const inbox = gmailInboxUrl_();
  const seen = {};
  return ((res && res.messages) || [])
    .filter(function (m) {
      if (seen[m.threadId]) return false;
      seen[m.threadId] = true;
      return true;
    })
    .map(function (m) {
      const msg = Gmail.Users.Messages.get('me', m.id, {
        format: 'metadata',
        metadataHeaders: ['Subject', 'From'],
      });
      const h = {};
      ((msg.payload && msg.payload.headers) || []).forEach(function (x) {
        h[x.name.toLowerCase()] = x.value;
      });
      return {
        source: 'gmail-' + account,
        kind: 'email',
        account: account,
        title: clip_(h.subject || '(no subject)'),
        from: clip_(senderName_(h.from || ''), 60),
        at: new Date(Number(msg.internalDate)).toISOString(),
        url: inbox + m.threadId,
      };
    });
}

/**
 * Conversations in the inbox where someone you have emailed before wrote last.
 * Replying clears one, and so does archiving it when no answer is needed.
 * Opening it does not, because the other person is still waiting. Anyone you
 * have never written to is left out, which keeps out ads and automatic mail.
 */
function getReplyItems_(s) {
  const ignore = ALWAYS_IGNORE.concat(s.ignoreSenders);
  // Mail from your school or work domain has its own check.
  const skip = (s.schoolDomain ? [s.schoolDomain] : []).concat(ignore);
  const q = 'in:inbox newer_than:' + CONFIG.replyLookbackDays + 'd -from:me ' +
    '-category:promotions -category:social -category:updates -category:forums ' +
    skip.map(function (x) { return '-from:' + x; }).join(' ');
  const res = Gmail.Users.Messages.list('me', { q: q, maxResults: 40 });
  const inbox = gmailInboxUrl_();
  const seen = {};
  const wrote = {};
  const items = [];
  ((res && res.messages) || []).forEach(function (m) {
    if (seen[m.threadId] || items.length >= CONFIG.maxReplies) return;
    seen[m.threadId] = true;
    const thread = Gmail.Users.Threads.get('me', m.threadId, { format: 'metadata', metadataHeaders: ['Subject', 'From'] });
    const msgs = (thread.messages || []).filter(function (x) {
      const labels = x.labelIds || [];
      return labels.indexOf('DRAFT') < 0 && labels.indexOf('TRASH') < 0;
    });
    const last = msgs[msgs.length - 1];
    if (!last || hasLabel_(last, 'SENT')) return;
    const h = {};
    ((last.payload && last.payload.headers) || []).forEach(function (x) { h[x.name.toLowerCase()] = x.value; });
    const address = senderAddress_(h.from || '');
    if (!address || skip.some(function (x) { return address.indexOf(x) >= 0; })) return;
    if (!msgs.some(function (x) { return hasLabel_(x, 'SENT'); })) {
      if (!(address in wrote)) {
        const sent = Gmail.Users.Messages.list('me', { q: 'in:sent to:' + address, maxResults: 1 });
        wrote[address] = !!(sent && sent.messages && sent.messages.length);
      }
      if (!wrote[address]) return;
    }
    items.push({
      source: 'gmail-replies',
      kind: 'reply',
      title: clip_(String(h.subject || '').replace(/^(\s*(re|fwd?):\s*)+/i, '') || '(no subject)'),
      from: clip_(senderName_(h.from || ''), 60),
      at: new Date(Number(last.internalDate)).toISOString(),
      url: inbox + m.threadId,
    });
  });
  return items;
}

function hasLabel_(msg, label) {
  return (msg.labelIds || []).indexOf(label) >= 0;
}

/** "Neil <neil@x.com>" -> "neil@x.com". Empty if it is not a plain address. */
function senderAddress_(from) {
  const m = /<([^<>]+)>\s*$/.exec(from);
  const address = (m ? m[1] : from).trim().toLowerCase();
  return /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(address) ? address : '';
}

/** Links open in the right Gmail account even when you are signed in to several. */
function gmailInboxUrl_() {
  let email = '';
  try {
    email = Gmail.Users.getProfile('me').emailAddress || '';
  } catch (err) {
    // fall back to the first signed-in account
  }
  // Gmail stopped accepting the address in the path (/mail/u/you@x.com/), so
  // it goes in authuser. #all also opens mail you have archived since.
  return 'https://mail.google.com/mail/' + (email ? '?authuser=' + encodeURIComponent(email) : 'u/0/') + '#all/';
}

function senderName_(from) {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(from);
  if (m) return m[1] || m[2];
  return from.trim();
}

function readSchoolReport_(props, now, errors) {
  // The school script is optional, so no report is fine. A report that
  // stops coming is not.
  const report = readJson_(props, 'SCHOOL_REPORT');
  if (!report) return [];
  const minutes = Math.round((now.getTime() - Date.parse(report.reportedAt)) / 60000);
  if (minutes > CONFIG.schoolStaleMinutes) {
    errors.push('school inbox: last report was ' + minutes + ' min ago');
  }
  return report.items || [];
}

/* ---------- text for the iPhone Shortcut ---------- */

function toText_(status, now) {
  const n = status.streak ? status.streak.current : 0;
  const streak = n > 0 ? ' Streak: ' + n + (n === 1 ? ' day.' : ' days.') : '';
  if (status.freeAfter) return 'Clear: free time after ' + clockLabel_(status.freeAfter) + '. Go ahead.' + streak;
  if (!status.blocked) return "Clear: you're caught up. Go ahead." + streak;
  const lines = status.items.slice(0, 3).map(function (i) { return describe_(i, now); });
  const more = (status.total || status.items.length) - lines.length;
  return 'Blocked: ' + lines.join('. ') + (more > 0 ? '. Plus ' + more + ' more.' : '.');
}

function describe_(item, now) {
  if (item.kind === 'due') {
    return (item.course ? item.course + ' ' : '') + item.title + ' due in ' + until_(item.at, now);
  }
  if (item.kind === 'announcement') {
    return 'New ' + (item.course ? item.course + ' ' : '') + 'announcement: ' + item.title;
  }
  if (item.kind === 'quota') return item.title + ' (' + item.detail + ')';
  if (item.kind === 'reply') return 'Reply to ' + (item.from || 'someone') + ': ' + item.title;
  if (item.kind === 'linkedin') return 'Reply to ' + (item.from || 'someone') + ' on LinkedIn';
  if (item.kind === 'task') return item.title + (item.overdue ? ' (overdue)' : ' (due today)');
  if (item.kind === 'project' || item.kind === 'goal') return item.title + ' (' + item.detail + ')';
  return 'Email from ' + (item.from || 'someone') + ': ' + item.title;
}

function until_(iso, now) {
  const hours = (Date.parse(iso) - now.getTime()) / 3600000;
  if (hours < 1) return 'under an hour';
  if (hours < 36) return Math.round(hours) + 'h';
  return Math.round(hours / 24) + ' days';
}

/* ---------- helpers ---------- */

function authorized_(key, props) {
  const real = props.getProperty('API_KEY');
  return !!real && typeof key === 'string' && key === real;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function readJson_(props, name) {
  const raw = props.getProperty(name);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    return null;
  }
}

function qs_(params) {
  return params
    .map(function (p) { return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]); })
    .join('&');
}

/** "COGS001_FA26_001" -> "COGS 1". Other names are left alone. */
function prettyCourse_(code) {
  const m = /^([A-Z]{2,5})0*(\d+[A-Z]{0,2})_/.exec(String(code));
  return m ? m[1] + ' ' + m[2] : String(code);
}

function absUrl_(path) {
  const base = settings_().canvasUrl;
  if (!path) return base;
  return path.indexOf('http') === 0 ? path : base + path;
}

/** Keeps saved status under the 9 KB script property limit. */
function clip_(text, max) {
  max = max || 100;
  text = String(text).replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 3) + '...' : text;
}
