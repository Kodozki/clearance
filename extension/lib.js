// Pure helpers shared by the background worker, options page and tests.

// The sites blocked until you set your own list in settings.
export const SITES = ['youtube.com', 'x.com', 'twitter.com', 'instagram.com'];
export const MAX_SITES = 40;
export const RULE_ID = 1;

/** The rule that sends whole pages on your blocked sites to the blocked page. */
export function blockRule(blockedPageUrl, sites = SITES) {
  return {
    id: RULE_ID,
    priority: 1,
    action: {
      type: 'redirect',
      // \0 is the full original URL, kept in the hash so the blocked page
      // can send you back once you are clear.
      redirect: { regexSubstitution: blockedPageUrl + '#\\0' },
    },
    condition: {
      regexFilter: '^https?://.*$',
      // requestDomains also matches every subdomain, like m.youtube.com.
      requestDomains: sites,
      // Only whole pages. YouTube videos embedded in Canvas still play.
      resourceTypes: ['main_frame'],
    },
  };
}

/** "https://www.Reddit.com/r/x" or "reddit.com" -> "reddit.com". null if it is not a site. */
export function siteFromInput(value) {
  let text = String(value || '').trim().toLowerCase();
  if (!text) return null;
  if (!/^[a-z]+:\/\//.test(text)) text = 'https://' + text;
  try {
    const u = new URL(text);
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.replace(/^www\./, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) ? host : null;
  } catch (err) {
    return null;
  }
}

/** Cleans a saved site list. A missing list means the defaults. */
export function cleanSites(list) {
  if (!Array.isArray(list)) return SITES.slice();
  const out = [];
  for (const item of list) {
    const site = siteFromInput(item);
    if (site && !out.includes(site)) out.push(site);
  }
  return out.slice(0, MAX_SITES);
}

/** True when host is one of the sites or a subdomain of one. */
export function hostMatches(host, sites) {
  host = String(host || '').toLowerCase();
  return sites.some((s) => host === s || host.endsWith('.' + s));
}

/* ---------- suggestions from your Chrome history ---------- */

// Sites that are usually a time sink. Found in your history, they are
// suggested first and come checked.
export const DISTRACTING = [
  'reddit.com', 'tiktok.com', 'facebook.com', 'twitch.tv', 'netflix.com', 'hulu.com', 'disneyplus.com',
  'max.com', 'primevideo.com', 'crunchyroll.com', 'pinterest.com', 'tumblr.com', 'snapchat.com', '9gag.com',
  'threads.net', 'bsky.app', 'kick.com', 'espn.com', 'bleacherreport.com', 'nba.com', 'imgur.com',
  'buzzfeed.com', 'roblox.com', 'chess.com', 'poki.com', 'coolmathgames.com', 'vimeo.com', 'dailymotion.com',
  'x.com', 'twitter.com', 'youtube.com', 'instagram.com',
];

// Sites you need for work. Never suggested, however often you visit them.
export const NEVER_SUGGEST = [
  'google.com', 'gmail.com', 'linkedin.com', 'github.com', 'stackoverflow.com', 'wikipedia.org',
  'instructure.com', 'canvas.com', 'microsoft.com', 'office.com', 'live.com', 'apple.com', 'icloud.com',
  'notion.so', 'notion.com', 'zoom.us', 'slack.com', 'claude.ai', 'anthropic.com', 'chatgpt.com', 'openai.com',
  'overleaf.com', 'handshake.com', 'joinhandshake.com', 'indeed.com', 'glassdoor.com', 'greenhouse.io',
  'lever.co', 'myworkdayjobs.com', 'workday.com', 'grammarly.com', 'quizlet.com', 'chegg.com', 'figma.com',
  'localhost',
];

const SECOND_LEVEL = ['co', 'com', 'ac', 'gov', 'edu', 'org', 'net'];

/** "m.old.reddit.com" -> "reddit.com", "bbc.co.uk" stays "bbc.co.uk". */
export function baseDomain(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const keep = parts[parts.length - 1].length === 2 && SECOND_LEVEL.includes(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

/**
 * Turns chrome.history items into site suggestions, most likely first.
 * skip holds sites you need, like your Canvas address and school domain.
 */
export function rankHistory(items, sites, skip = [], limit = 12) {
  const visits = {};
  for (const it of items || []) {
    let host;
    try {
      const u = new URL(it.url);
      if (!/^https?:$/.test(u.protocol)) continue;
      host = u.hostname;
    } catch (err) {
      continue;
    }
    if (/^\d+(\.\d+){3}$/.test(host) || !host.includes('.')) continue;
    const domain = baseDomain(host);
    visits[domain] = (visits[domain] || 0) + Math.max(1, Number(it.visitCount) || 1);
  }
  const never = NEVER_SUGGEST.concat(skip.filter(Boolean).map(baseDomain));
  return Object.entries(visits)
    .filter(([d, n]) => n >= 3 && !hostMatches(d, sites) && !hostMatches(d, never) && !/\.(edu|gov)$/.test(d))
    .map(([domain, n]) => ({ domain, visits: n, suggested: DISTRACTING.includes(domain) }))
    .sort((a, b) => (b.suggested - a.suggested) || (b.visits - a.visits))
    .slice(0, limit);
}

/** The permission patterns Chrome needs before it can redirect a site. */
export function siteOrigins(sites) {
  return sites.flatMap((s) => ['https://*.' + s + '/*', 'http://*.' + s + '/*']);
}

export function hubRequestUrl(hubUrl, apiKey, refresh) {
  const url = new URL(hubUrl);
  url.searchParams.set('key', apiKey);
  if (refresh) url.searchParams.set('refresh', '1');
  return url.toString();
}

// A clean copy of the hub that anyone can copy into their own Google account.
export const HUB_TEMPLATE_URL = 'https://script.google.com/home/projects/1vOgfU6xbN9faIVsYYN3GObdhghNIJMsii05JB7voyj1zpv2x7ij1ZQi8';

export function isValidHubUrl(value) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(value || '').trim());
}

/* ---------- settings (same rules as the hub's cleanSettings_) ---------- */

export const DEFAULT_SETTINGS = {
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
  workSites: [], // more sites that count as work
  notWorkSites: [], // sites that never count as work
  goals: [], // up to 8 daily goals, like { type: 'leetcode', user: 'you', count: 3 }
};

// Versions before 0.5 were built for UCSD with these choices baked in, so an
// update keeps them until the settings page is saved.
export const LEGACY_SETTINGS = {
  canvasUrl: 'https://canvas.ucsd.edu',
  schoolDomain: 'ucsd.edu',
  ignoreSenders: ['mail.ucsd.edu', 'innovation@ucsd.edu', 'adminrec@ucsd.edu', 'gbraswell@ucsd.edu'],
  dailyApplications: 3,
  linkedin: true,
  freeAfter: '22:00',
};

/** "canvas.school.edu" or "https://canvas.school.edu/courses" -> "https://canvas.school.edu". */
export function canvasOrigin(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) text = 'https://' + text;
  try {
    const u = new URL(text);
    if (u.protocol !== 'https:' || !/\.[a-z]{2,}$/i.test(u.hostname)) return null;
    return 'https://' + u.hostname.toLowerCase();
  } catch (err) {
    return null;
  }
}

export function cleanSettings(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const out = structuredClone(DEFAULT_SETTINGS);
  const url = String(raw.canvasUrl || '').trim().replace(/\/+$/, '');
  if (/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(url)) out.canvasUrl = url.toLowerCase();
  const domain = String(raw.schoolDomain || '').trim().replace(/^@/, '').toLowerCase();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) out.schoolDomain = domain;
  if (Array.isArray(raw.ignoreSenders)) {
    out.ignoreSenders = raw.ignoreSenders
      .map((x) => String(x).trim().toLowerCase())
      .filter((x) => /^[a-z0-9.@+_-]{2,80}$/.test(x))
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
  out.projects = cleanProjects(raw.projects);
  if (/^[A-Za-z0-9-]{1,39}$/.test(String(raw.githubUser || ''))) out.githubUser = raw.githubUser;
  const w = Number(raw.workMinutes);
  if (Number.isInteger(w) && w >= 0 && w <= 720) out.workMinutes = w;
  out.workSites = cleanHosts(raw.workSites || []);
  out.notWorkSites = cleanHosts(raw.notWorkSites || []);
  out.goals = cleanGoals(raw.goals);
  return out;
}

/** "22:00" -> "10 PM", "21:30" -> "9:30 PM". */
export function clockLabel(hhmm) {
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3);
  return ((h % 12) || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? ' AM' : ' PM');
}

/* ---------- the once-a-day break ---------- */

export const DEFAULT_BREAK_MINUTES = 30;

/** Minutes a break lasts, from 5 to 120. 0 turns breaks off. */
export function cleanBreakMinutes(value) {
  const n = value === undefined || value === null || value === '' ? DEFAULT_BREAK_MINUTES : Number(value);
  return n === 0 || (Number.isInteger(n) && n >= 5 && n <= 120) ? n : DEFAULT_BREAK_MINUTES;
}

/**
 * Where today's break stands, from what is in storage. breakTime is
 * { day, until }: the day it was used and when it ends. You can only start one
 * while something is blocked, so it is never spent when it would do nothing.
 */
export function breakInfo(state, now = Date.now()) {
  const minutes = cleanBreakMinutes(state.breakMinutes);
  const taken = state.breakTime || {};
  const on = !!taken.until && taken.until > now;
  const used = taken.day === dayIn(new Date(now), cleanSettings(state.settings).timeZone);
  const blocked = !!state.configured && !!(state.status && state.status.blocked);
  return {
    minutes, on, used,
    until: on ? taken.until : 0,
    left: on ? Math.ceil((taken.until - now) / 60000) : 0,
    available: minutes > 0 && blocked && !on && !used,
  };
}

/* ---------- Canvas (read through your normal Canvas login) ---------- */

export const DUE_WINDOW_HOURS = 48;
export const ANNOUNCEMENT_DAYS = 14;
// Unread announcements do not block. The hub ignores them too.
export const COUNT_ANNOUNCEMENTS = false;
const DUE_TYPES = ['assignment', 'quiz', 'discussion_topic', 'sub_assignment'];

/** "COGS001_FA26_001" -> "COGS 1". Other names are left alone. */
export function prettyCourse(code) {
  const m = /^([A-Z]{2,5})0*(\d+[A-Z]{0,2})_/.exec(String(code || ''));
  return m ? m[1] + ' ' + m[2] : String(code || '');
}

/** True for work you still need to turn in. */
export function isOutstanding(it) {
  if (!DUE_TYPES.includes(it.plannable_type)) return false;
  if (it.planner_override && it.planner_override.marked_complete) return false;
  const s = it.submissions;
  if (s && (s.submitted || s.excused || s.graded)) return false;
  return true;
}

function absCanvas(base, path) {
  if (!path) return base;
  return path.startsWith('http') ? path : base + path;
}

/** Turns Canvas API answers into the items the hub expects. */
export function canvasItems(courses, planner, announcements, base) {
  const names = {};
  for (const c of courses || []) if (c && c.id) names['course_' + c.id] = prettyCourse(c.course_code || c.name);
  const due = (planner || [])
    .filter(isOutstanding)
    .map((it) => ({
      kind: 'due',
      title: (it.plannable && (it.plannable.title || it.plannable.name)) || 'Untitled',
      course: names['course_' + it.course_id] || prettyCourse(it.context_name),
      at: it.plannable_date,
      url: absCanvas(base, it.html_url),
    }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const ann = (announcements || [])
    .filter((a) => a.read_state === 'unread')
    .map((a) => ({
      kind: 'announcement',
      title: a.title || 'Announcement',
      course: names[a.context_code] || '',
      at: a.posted_at,
      url: absCanvas(base, a.html_url),
    }));
  return due.concat(ann);
}

/** The three Canvas API paths to read, for a given time. */
export function canvasPaths(now, courseIds) {
  const end = new Date(now.getTime() + DUE_WINDOW_HOURS * 3600 * 1000);
  const start = new Date(now.getTime() - ANNOUNCEMENT_DAYS * 86400 * 1000);
  const q = (pairs) => pairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  return {
    courses: '/api/v1/courses?' + q([['enrollment_state', 'active'], ['per_page', '100']]),
    planner: '/api/v1/planner/items?' + q([['start_date', now.toISOString()], ['end_date', end.toISOString()], ['per_page', '100']]),
    announcements: courseIds && courseIds.length
      ? '/api/v1/announcements?' + q(courseIds.map((id) => ['context_codes[]', 'course_' + id]).concat([
          ['start_date', start.toISOString()], ['end_date', now.toISOString()], ['active_only', 'true'], ['per_page', '100'],
        ]))
      : null,
  };
}

/* ---------- LinkedIn ---------- */

export const LINKEDIN_BASE = 'https://www.linkedin.com';
// LinkedIn's own web app uses this query to list conversations. If LinkedIn
// changes it, the check reports an error instead of blocking.
export const LINKEDIN_CONVERSATIONS_QUERY = 'messengerConversations.05bbed349f58585b3270fc478e2fc81c';
export const LINKEDIN_REPLY_DAYS = 7;
const SKIP_CATEGORIES = ['SPONSORED', 'SPAM', 'ARCHIVE', 'SECONDARY_INBOX'];

/** "urn:li:fs_miniProfile:ABC" from /voyager/api/me -> "urn:li:fsd_profile:ABC". */
export function profileUrn(me) {
  const mini = me && me.data && me.data['*miniProfile'];
  const m = /^urn:li:fs_miniProfile:(.+)$/.exec(mini || '');
  return m ? 'urn:li:fsd_profile:' + m[1] : null;
}

export function linkedinConversationsPath(meUrn) {
  return '/voyager/api/voyagerMessagingGraphQL/graphql?queryId=' + LINKEDIN_CONVERSATIONS_QUERY +
    '&variables=(mailboxUrn:' + encodeURIComponent(meUrn) + ')';
}

/** Pulls the conversation list out of LinkedIn's reply, or null if it changed shape. */
export function conversationList(body) {
  const data = body && body.data;
  if (!data || typeof data !== 'object') return null;
  const root = Object.values(data).find((v) => v && Array.isArray(v.elements));
  return root ? root.elements : null;
}

/**
 * Ads sent as messages. LinkedIn files them in your inbox like real InMail,
 * so they are found by the ad fields they carry (campaign, advertiser label).
 * Real recruiter InMail has none of these and still counts.
 */
export function isSponsored(c) {
  if ((c.categories || []).includes('SPONSORED')) return true;
  let text = '';
  try {
    text = JSON.stringify(c);
  } catch (err) {
    return false;
  }
  return /"sponsored(Account|Campaign|Creative)Urn"\s*:\s*"urn:li:sponsored/.test(text) ||
    /"advertiserLabel"\s*:\s*"Sponsored"/.test(text);
}

/** True when you reacted to the message, which ends the conversation like a reply. */
export function youReacted(message) {
  return ((message && message.reactionSummaries) || []).some((r) => r && r.viewerReacted === true);
}

/**
 * Conversations from the last week where the other person spoke last and you
 * have not reacted to their message. Ads never count.
 */
export function linkedinItems(meUrn, conversations, now = new Date(), days = LINKEDIN_REPLY_DAYS) {
  const since = now.getTime() - days * 86400000;
  return (conversations || [])
    .filter((c) => {
      const cats = c.categories || [];
      if (!cats.includes('INBOX') || cats.some((x) => SKIP_CATEGORIES.includes(x)) || isSponsored(c)) return false;
      if (!(c.lastActivityAt >= since)) return false;
      const last = c.messages && c.messages.elements && c.messages.elements[0];
      const sender = last && last.sender && last.sender.hostIdentityUrn;
      return !!sender && sender !== meUrn && !youReacted(last);
    })
    .map((c) => {
      const others = (c.conversationParticipants || [])
        .filter((p) => p.hostIdentityUrn !== meUrn)
        .map((p) => {
          const m = p.participantType && p.participantType.member;
          return m ? [m.firstName && m.firstName.text, m.lastName && m.lastName.text].filter(Boolean).join(' ') : '';
        })
        .filter(Boolean);
      const who = others.join(', ') || 'Someone';
      const url = typeof c.conversationUrl === 'string' && c.conversationUrl.startsWith(LINKEDIN_BASE + '/') ? c.conversationUrl : LINKEDIN_BASE + '/messaging/';
      return { kind: 'linkedin', title: who + ' is waiting for your reply', from: who, at: new Date(c.lastActivityAt).toISOString(), url };
    })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/* ---------- projects (time in Chrome, or edits in Figma, Google Docs, GitHub) ---------- */

export const MAX_PROJECTS = 5;
const GDOC_KINDS = 'document|spreadsheets|presentation|forms';

/**
 * What a project link points to, or null if it is not a web link.
 *   type: 'figma' | 'gdoc' | 'github' | 'web'
 *   key:  a stable id, the same one the hub works out
 *   label: what Settings shows next to the link
 *   canEdit: true when Clearance can see whether you changed it today
 */
export function parseProject(url) {
  let text = String(url || '').trim();
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) text = 'https://' + text;
  let u;
  try {
    u = new URL(text);
  } catch (err) {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !/\.[a-z]{2,}$/i.test(u.hostname)) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname;
  let m;
  if (host === 'figma.com' && (m = /^\/(?:design|file|board|proto|slides)\/([A-Za-z0-9]{10,})/.exec(path))) {
    return { type: 'figma', key: 'figma:' + m[1], id: m[1], label: 'Figma file', canEdit: true };
  }
  if (host === 'docs.google.com' && (m = new RegExp('^/(' + GDOC_KINDS + ')/d/([A-Za-z0-9_-]{20,})').exec(path))) {
    const label = { document: 'Google Doc', spreadsheets: 'Google Sheet', presentation: 'Google Slides', forms: 'Google Form' }[m[1]];
    return { type: 'gdoc', key: 'gdoc:' + m[2], id: m[2], label, canEdit: true };
  }
  if (host === 'github.com' && (m = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)/.exec(path))) {
    const repo = (m[1] + '/' + m[2].replace(/\.git$/, '')).toLowerCase();
    return { type: 'github', key: 'github:' + repo, id: repo, label: 'GitHub repo', canEdit: true };
  }
  const prefix = (path.replace(/\/+$/, '') || '').toLowerCase();
  return { type: 'web', key: 'web:' + host + prefix, id: host + prefix, host, prefix, label: 'Website, time only', canEdit: false };
}

/** True when a tab's address is part of the project. */
export function tabMatchesProject(tabUrl, project) {
  const p = parseProject(project.url);
  if (!p) return false;
  let u;
  try {
    u = new URL(tabUrl);
  } catch (err) {
    return false;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname;
  if (p.type === 'figma') return host === 'figma.com' && path.includes('/' + p.id);
  if (p.type === 'gdoc') return host === 'docs.google.com' && path.includes('/d/' + p.id);
  if (p.type === 'github') {
    const low = path.toLowerCase();
    return (host === 'github.com' || host === 'github.dev') && (low === '/' + p.id || low.startsWith('/' + p.id + '/'));
  }
  if (host !== p.host && !host.endsWith('.' + p.host)) return false;
  const low = path.toLowerCase();
  return !p.prefix || low === p.prefix || low.startsWith(p.prefix + '/');
}

/** Origins Chrome must allow so Clearance can see the project's tabs. */
export function projectOrigins(project) {
  const p = parseProject(project.url);
  if (!p) return [];
  if (p.type === 'figma') return ['https://www.figma.com/*', 'https://figma.com/*'];
  if (p.type === 'gdoc') return ['https://docs.google.com/*'];
  if (p.type === 'github') return ['https://github.com/*'];
  return ['https://' + p.host + '/*', 'https://*.' + p.host + '/*'];
}

/** Keeps up to 5 valid projects: { name, url, goal: 'edit' | 'time', minutes }. */
export function cleanProjects(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const p = parseProject(r.url);
    if (!p || seen.has(p.key)) continue;
    seen.add(p.key);
    const goal = r.goal === 'edit' && p.canEdit ? 'edit' : 'time';
    const minutes = Number(r.minutes);
    out.push({
      name: String(r.name || '').trim().slice(0, 40) || (p.type === 'github' ? p.id.split('/')[1] : p.type === 'web' ? p.host : p.label),
      url: String(r.url).trim().slice(0, 300),
      goal,
      minutes: Number.isInteger(minutes) && minutes >= 5 && minutes <= 600 ? minutes : 30,
    });
    if (out.length >= MAX_PROJECTS) break;
  }
  return out;
}

/* ---------- daily goals (3 LeetCode problems, 50 Anki cards, 30 min on a site) ---------- */

export const MAX_GOALS = 8;

/**
 * What a daily goal can count. Same types and limits as GOAL_TYPES in the hub.
 *   user:   needs a username on that site
 *   origin: what Chrome must allow so the extension can read the count
 * Goals without an origin are counted by the hub (email) or by the timer (time).
 */
export const GOAL_TYPES = {
  leetcode: { label: 'LeetCode problems solved', unit: 'problems a day', user: true, min: 1, max: 20, start: 3, origin: 'https://leetcode.com/*' },
  codeforces: { label: 'Codeforces problems solved', unit: 'problems a day', user: true, min: 1, max: 20, start: 2, origin: 'https://codeforces.com/*' },
  hackerrank: { label: 'HackerRank challenges solved', unit: 'challenges a day', user: true, min: 1, max: 20, start: 2, origin: 'https://www.hackerrank.com/*' },
  codewars: { label: 'Codewars kata solved', unit: 'kata a day', user: true, min: 1, max: 20, start: 2, origin: 'https://www.codewars.com/*' },
  atcoder: { label: 'AtCoder problems solved', unit: 'problems a day', user: true, min: 1, max: 20, start: 2, origin: 'https://kenkoooo.com/*' },
  gitlab: { label: 'GitLab pushes', unit: 'pushes a day', user: true, min: 1, max: 20, start: 1, origin: 'https://gitlab.com/*' },
  github: { label: 'GitHub pushes', unit: 'pushes a day', user: true, min: 1, max: 20, start: 1, origin: 'https://api.github.com/*' },
  anki: { label: 'Anki cards reviewed', unit: 'cards a day', min: 1, max: 2000, start: 50, origin: 'http://127.0.0.1/*' },
  duolingo: { label: 'Duolingo lesson', unit: 'a day', user: true, min: 1, max: 1, start: 1, origin: 'https://www.duolingo.com/*' },
  finish: { label: 'Finish something on a site', unit: 'times a day', min: 1, max: 50, start: 1 },
  time: { label: 'Time on a site', unit: 'minutes a day', min: 5, max: 600, start: 30 },
  sentmail: { label: 'New emails you send', unit: 'emails a day', min: 1, max: 20, start: 2 },
  gotmail: { label: 'Emails you get with a phrase', unit: 'emails a day', min: 1, max: 20, start: 1 },
};

/** "https://leetcode.com/u/you/" or "@you" -> "you". Empty if it is not a username. */
export function goalUser(value) {
  const text = String(value || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop().replace(/^@/, '');
  return /^[A-Za-z0-9._-]{1,40}$/.test(text) ? text : '';
}

/** The id a goal's count is saved under. The hub works out the same one. */
export function goalKey(goal) {
  if (goal.type === 'time') return parseProject(goal.url).key;
  if (goal.type === 'gotmail') return 'gotmail:' + goal.phrase.toLowerCase();
  if (goal.type === 'finish') return 'finish:' + parseProject(goal.url).key.slice(0, 100) + ':' + goal.phrase.toLowerCase();
  return goal.type + (goal.user ? ':' + goal.user.toLowerCase() : '');
}

/** Keeps up to 8 valid goals, one per thing counted. */
export function cleanGoals(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    const type = r && Object.hasOwn(GOAL_TYPES, r.type) ? GOAL_TYPES[r.type] : null;
    if (!type) continue;
    const goal = { type: r.type };
    if (type.user) {
      goal.user = goalUser(r.user);
      if (!goal.user) continue;
    }
    if (r.type === 'time' || r.type === 'finish') {
      const p = parseProject(r.url);
      if (!p) continue;
      goal.url = String(r.url).trim().slice(0, 300);
      goal.name = String(r.name || '').trim().slice(0, 40) || p.host || p.label;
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
    const key = goalKey(goal);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(goal);
    if (out.length >= MAX_GOALS) break;
  }
  return out;
}

/** Time goals in the same shape as projects, so the same timer counts them. Skips ones a project already times. */
export function timeGoals(settings) {
  const timed = new Set((settings.projects || []).filter((p) => p.goal === 'time').map((p) => parseProject(p.url).key));
  return (settings.goals || [])
    .filter((g) => g.type === 'time' && !timed.has(goalKey(g)))
    .map((g) => ({ name: g.name, url: g.url, goal: 'time', minutes: g.count }));
}

/** Different problems solved today, from LeetCode's list of recent accepted answers. */
export function leetcodeSolved(list, day, timeZone) {
  return new Set((list || []).filter((x) => x && dayIn(new Date(Number(x.timestamp) * 1000), timeZone) === day).map((x) => x.titleSlug)).size;
}

/** Different problems solved today, from a Codeforces submission list. */
export function codeforcesSolved(list, day, timeZone) {
  return new Set((list || [])
    .filter((x) => x && x.verdict === 'OK' && x.problem && dayIn(new Date(x.creationTimeSeconds * 1000), timeZone) === day)
    .map((x) => (x.problem.contestId || x.problem.problemsetName) + ':' + x.problem.index)).size;
}

/** Different challenges solved today, from HackerRank's recent list. */
export function hackerrankSolved(list, day, timeZone) {
  return new Set((list || []).filter((x) => x && dayIn(new Date(x.created_at), timeZone) === day).map((x) => x.con_slug + '/' + x.ch_slug)).size;
}

/** Kata solved today, from Codewars' list of completed ones, newest first. */
export function codewarsSolved(list, day, timeZone) {
  return new Set((list || []).filter((x) => x && dayIn(new Date(x.completedAt), timeZone) === day).map((x) => x.id)).size;
}

/** Different problems accepted today, from an AtCoder submission list. */
export function atcoderSolved(list, day, timeZone) {
  return new Set((list || []).filter((x) => x && x.result === 'AC' && dayIn(new Date(x.epoch_second * 1000), timeZone) === day).map((x) => x.problem_id)).size;
}

/** Pushes today, from a GitLab user's events. Deleting a branch is listed as a push too, and does not count. */
export function gitlabPushes(events, day, timeZone) {
  return (events || []).filter((e) => e && e.push_data && e.push_data.action !== 'removed' && dayIn(new Date(e.created_at), timeZone) === day).length;
}

/* ---------- "finish something" goals: the words a site shows when you are done ---------- */

const AGAIN_MS = 3 * 60000;

/** The finish goals that watch this address, as the page script needs them. */
export function finishGoalsFor(url, settings) {
  return (settings.goals || [])
    .filter((g) => g.type === 'finish' && tabMatchesProject(url, g))
    .map((g) => ({ key: goalKey(g), phrase: g.phrase }));
}

/**
 * Whether seeing the words should count. A page not counted yet today does.
 * The same address counts again only if it was not just reopened and a few
 * minutes went by, since many sites reuse one "all done" address.
 */
export function finishCounts(seen, key, msg, now = Date.now()) {
  const last = (seen || []).filter((s) => s.key === key && s.url === msg.url).pop();
  if (!last) return true;
  return !msg.reopened && now - last.at >= AGAIN_MS;
}

const DONE_WORDS = /\b(complete|completed|finished|submitted|submission|success|successful|successfully|congrats|congratulations|passed|accepted|well done|great (job|work)|nice work|good job|all done|you did it|results?|your score|thank you|thanks for|mastered|correct)\b/i;

/**
 * Short lines from a page that look like a "you finished" message, best
 * first. lines is [{ text, heading }] in page order; selected is any text you
 * highlighted, which always comes first.
 */
export function finishPhrases(lines, selected, limit = 5) {
  const clean = (t) => String(t || '').replace(/["\\\s]+/g, ' ').trim();
  const best = new Map();
  (lines || []).forEach((line, i) => {
    const text = clean(line && line.text);
    if (text.length < 4 || text.length > 60) return;
    // A score like "8/10" changes every time, so it would only match once.
    const score = (DONE_WORDS.test(text) ? 10 : 0) + (line.heading ? 3 : 0) - (/\d/.test(text) ? 6 : 0) - i / 1000;
    const key = text.toLowerCase();
    if (score > 0 && (!best.has(key) || best.get(key).score < score)) best.set(key, { text, score });
  });
  const picked = clean(selected).slice(0, 80);
  const rest = [...best.values()].sort((a, b) => b.score - a.score).map((x) => x.text);
  return (picked.length >= 3 ? [picked] : []).concat(rest.filter((t) => t.toLowerCase() !== picked.toLowerCase())).slice(0, limit);
}

/** Pushes today, from a GitHub user's events. A first push to a new branch is listed as creating it. */
export function githubPushes(events, day, timeZone) {
  return (events || []).filter((e) => e && (e.type === 'PushEvent' || (e.type === 'CreateEvent' && e.payload && e.payload.ref_type === 'branch'))
    && dayIn(new Date(e.created_at), timeZone) === day).length;
}

/** 1 if a Duolingo user's streak already includes today. */
export function duolingoDone(user, day) {
  const streak = user && user.streakData && user.streakData.currentStreak;
  return streak && streak.endDate === day ? 1 : 0;
}

/** Cards reviewed on a day, from Anki's [["2026-12-23", 40], ...] list. */
export function ankiReviewed(days, day) {
  const row = (days || []).find((d) => d && d[0] === day);
  return row ? Number(row[1]) || 0 : 0;
}

/** "2026-12-19" for a date in a time zone. */
export function dayIn(date, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch (err) {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  }
}

/**
 * Adds one minute to every project the tab belongs to. Starts a fresh day
 * when the date changed. Returns the new progress, which looks like
 * { day, minutes: { key: n }, edited: { key: true } }.
 */
export function addProjectMinute(progress, projects, tabUrl, day) {
  const next = progress && progress.day === day
    ? { ...progress, minutes: { ...progress.minutes }, edited: { ...progress.edited } }
    : { day, minutes: {}, edited: {} };
  for (const project of projects) {
    if (project.goal !== 'time' || !tabMatchesProject(tabUrl, project)) continue;
    const key = parseProject(project.url).key;
    next.minutes[key] = (next.minutes[key] || 0) + 1;
  }
  return next;
}

/** True if a Figma version list has one by you from today. */
export function figmaEditedToday(versions, myId, day, timeZone) {
  return (versions || []).some((v) => v && v.user && String(v.user.id) === String(myId) && v.created_at && dayIn(new Date(v.created_at), timeZone) === day);
}

const GITHUB_WORK = ['push', 'force_push', 'branch_creation', 'pr_merge', 'merge_queue_merge'];

/** True if a GitHub repo activity list has a push by you from today. */
export function githubWorkedToday(activity, login, day, timeZone) {
  const me = String(login || '').toLowerCase();
  return (activity || []).some((a) => a && a.actor && String(a.actor.login).toLowerCase() === me
    && GITHUB_WORK.includes(a.activity_type) && a.timestamp && dayIn(new Date(a.timestamp), timeZone) === day);
}

/* ---------- work time (any work site counts, no list to keep up) ---------- */

// Sites that count as work for almost everyone. A subdomain counts too, so
// figma.com also covers www.figma.com. Anything on your blocked list never
// counts, and you can add or remove sites in settings.
export const WORK_SITES = [
  // Google and Microsoft work apps
  'docs.google.com', 'drive.google.com', 'calendar.google.com', 'mail.google.com', 'meet.google.com',
  'classroom.google.com', 'keep.google.com', 'scholar.google.com', 'colab.research.google.com', 'sites.google.com',
  'tasks.google.com', 'script.google.com', 'cloud.google.com', 'console.cloud.google.com', 'analytics.google.com', 'ads.google.com',
  'office.com', 'office365.com', 'sharepoint.com', 'outlook.com', 'outlook.live.com', 'onedrive.live.com', 'teams.microsoft.com',
  'onenote.com', 'learn.microsoft.com', 'azure.microsoft.com', 'portal.azure.com', 'icloud.com',
  // design
  'figma.com', 'canva.com', 'miro.com', 'mural.co', 'framer.com', 'webflow.com', 'sketch.com', 'adobe.com', 'behance.net',
  'dribbble.com', 'invisionapp.com', 'zeplin.io', 'whimsical.com', 'excalidraw.com', 'lucid.app', 'lucidchart.com', 'spline.design',
  'pitch.com', 'gamma.app', 'tldraw.com', 'penpot.app',
  // writing, notes and docs
  'notion.so', 'notion.site', 'coda.io', 'quip.com', 'dropbox.com', 'paper.dropbox.com', 'box.com', 'evernote.com', 'obsidian.md',
  'roamresearch.com', 'craft.do', 'overleaf.com', 'grammarly.com', 'hemingwayapp.com', 'scrivener.com', 'zotero.org',
  'mendeley.com', 'airtable.com', 'smartsheet.com', 'quizlet.com', 'ankiweb.net',
  // code
  'github.com', 'github.dev', 'gitlab.com', 'bitbucket.org', 'stackoverflow.com', 'stackexchange.com', 'replit.com', 'codesandbox.io',
  'codepen.io', 'vercel.com', 'netlify.com', 'heroku.com', 'render.com', 'railway.app', 'supabase.com', 'firebase.google.com',
  'aws.amazon.com', 'console.aws.amazon.com', 'developer.mozilla.org', 'npmjs.com', 'pypi.org', 'readthedocs.io', 'kaggle.com',
  'huggingface.co', 'leetcode.com', 'hackerrank.com', 'codecademy.com', 'w3schools.com', 'geeksforgeeks.org', 'jupyter.org',
  'docs.python.org', 'developer.apple.com', 'developer.android.com', 'expo.dev', 'docker.com', 'postman.com', 'sentry.io',
  'datadoghq.com', 'cloudflare.com', 'digitalocean.com',
  // project management and team chat
  'atlassian.net', 'atlassian.com', 'trello.com', 'asana.com', 'linear.app', 'monday.com', 'clickup.com', 'basecamp.com',
  'height.app', 'shortcut.com', 'jira.com', 'confluence.com', 'productboard.com', 'aha.io', 'slack.com', 'app.slack.com',
  'zoom.us', 'loom.com', 'calendly.com', 'webex.com', 'gather.town', 'discord.com',
  // AI assistants and research
  'chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com', 'perplexity.ai', 'copilot.microsoft.com', 'wolframalpha.com',
  'desmos.com', 'symbolab.com', 'chegg.com', 'jstor.org', 'arxiv.org', 'pubmed.ncbi.nlm.nih.gov', 'ncbi.nlm.nih.gov',
  'researchgate.net', 'sciencedirect.com', 'springer.com', 'nature.com', 'ieee.org', 'acm.org', 'ssrn.com', 'semanticscholar.org',
  // learning
  'coursera.org', 'edx.org', 'udemy.com', 'khanacademy.org', 'brilliant.org', 'duolingo.com', 'instructure.com', 'canvas.net',
  'blackboard.com', 'gradescope.com', 'piazza.com', 'edstem.org', 'campuswire.com', 'mcgraw-hill.com', 'pearson.com',
  'webassign.net', 'perusall.com', 'turnitin.com', 'moodle.org', 'brightspace.com', 'd2l.com', 'schoology.com',
  // business tools and job search
  'hubspot.com', 'salesforce.com', 'force.com', 'zendesk.com', 'intercom.com', 'stripe.com', 'quickbooks.intuit.com', 'xero.com',
  'shopify.com', 'mailchimp.com', 'docusign.com', 'typeform.com', 'surveymonkey.com', 'qualtrics.com', 'tableau.com',
  'looker.com', 'mixpanel.com', 'amplitude.com', 'hotjar.com', 'semrush.com', 'wordpress.com', 'squarespace.com', 'wix.com',
];

// Where job applications are hosted. Thousands of companies share these.
const JOB_SITES = [
  'greenhouse.io', 'lever.co', 'ashbyhq.com', 'myworkdayjobs.com', 'myworkdaysite.com', 'workday.com', 'smartrecruiters.com',
  'icims.com', 'jibeapply.com', 'jobvite.com', 'taleo.net', 'avature.net', 'eightfold.ai', 'phenompeople.com', 'gr8people.com',
  'ultipro.com', 'ukg.com', 'dayforcehcm.com', 'paylocity.com', 'paycomonline.net', 'bamboohr.com', 'workable.com', 'breezy.hr',
  'rippling.com', 'recruitee.com', 'teamtailor.com', 'successfactors.com', 'successfactors.eu', 'brassring.com', 'applytojob.com',
  'adp.com', 'handshake.com', 'joinhandshake.com', 'wellfound.com', 'indeed.com', 'glassdoor.com', 'ziprecruiter.com',
  'simplify.jobs', 'hiring.cafe', 'workatastartup.com', 'apmseason.com', 'levels.fyi', 'lifeattiktok.com', 'higher.gs.com',
  'yello.co', 'salesforce-sites.com',
];

/**
 * A job posting or application. Many companies host their own, so besides the
 * list it knows addresses like careers.united.com, optimumcareers.com and
 * tesla.com/careers. A forum like reddit.com/r/jobs is not one.
 */
export function isJobUrl(url) {
  const host = hostOf(url);
  if (!host) return false;
  if (hostIn(host, JOB_SITES)) return true;
  const path = new URL(url).pathname.toLowerCase();
  if (hostIn(host, ['oraclecloud.com'])) return path.includes('/candidateexperience/');
  const labels = host.split('.');
  if (labels.slice(0, -1).some((l) => /careers?$/.test(l))) return true;
  if (labels.slice(0, -2).some((l) => /jobs?$|^jobdetails$/.test(l))) return true;
  return /^(\/([a-z]{2}([-_][a-z]{2})?|about|about-us|company|corporate|global))*\/(careers?|jobs?)(\/|$)/.test(path);
}

// Sites that keep the same address after you submit, so only the words on the
// page tell. These are whole sentences that do not show before submitting.
const SUBMITTED_WORDS = [
  { site: 'ashbyhq.com', words: 'your application was successfully submitted' },
  { site: 'workable.com', words: 'your application has been submitted successfully' },
  { site: 'linkedin.com', words: 'your application was sent' },
];

/** What Clearance needs to be allowed to read to check those. LinkedIn already is. */
export const SUBMITTED_ORIGINS = ['https://*.ashbyhq.com/*', 'https://*.workable.com/*'];

/** The words that would show this application went through, or null if its address or title has to tell. */
export function submittedWords(url) {
  const host = isJobUrl(url) && hostOf(url);
  const rule = host && SUBMITTED_WORDS.find((r) => hostIn(host, [r.site]));
  return rule ? rule.words : null;
}

/**
 * Whether an application tab is one you already sent, going by its address
 * and title. Only sites known to change one of those after submitting count.
 */
export function isSubmittedUrl(url, title = '') {
  if (!isJobUrl(url)) return false;
  const host = hostOf(url);
  const path = new URL(url).pathname.toLowerCase().replace(/\/$/, '');
  if (hostIn(host, ['myworkdayjobs.com', 'myworkdaysite.com'])) return path.endsWith('/jobtasks/completed/application');
  if (hostIn(host, ['greenhouse.io'])) return /\/jobs\/\d+\/confirmation$/.test(path);
  if (hostIn(host, ['taleo.net'])) return title.trim().toLowerCase() === 'thank you';
  return path.endsWith('/apply/success');
}

export const MAX_WORK_SITE_EDITS = 50;

function hostOf(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch (err) {
    return null;
  }
}

function hostIn(host, list) {
  return (list || []).some((d) => host === d || host.endsWith('.' + d));
}

/**
 * Where the settings windows go: one list of names per column. Unknown and
 * repeated names are dropped, and a window the saved layout does not know
 * about (new in an update, say) goes to the end of its usual column.
 */
export function cleanLayout(raw, usual) {
  const left = new Set(usual.flat());
  const out = usual.map((_, i) => (Array.isArray(raw) && Array.isArray(raw[i]) ? raw[i] : []).filter((name) => left.delete(name)));
  usual.forEach((names, i) => names.forEach((name) => { if (left.has(name)) out[i].push(name); }));
  return out;
}

/** "Mytool.com/app, https://intranet.co/x" -> ["mytool.com", "intranet.co"]. */
export function cleanHosts(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[,\s]+/);
  const out = [];
  for (const item of list) {
    const site = siteFromInput(String(item));
    if (site && !out.includes(site)) out.push(site);
    if (out.length >= MAX_WORK_SITE_EDITS) break;
  }
  return out;
}

/**
 * Whether a page counts toward work time. In order: your blocked sites and
 * "never work" list say no, your "also work" list, your projects, Canvas, your
 * school or work email domain, any .edu site and job applications say yes,
 * then the built-in list decides. Anything else does not count.
 */
export function isWorkUrl(url, settings, blockedSites) {
  const host = hostOf(url);
  if (!host) return false;
  if (hostIn(host, settings.notWorkSites) || hostIn(host, blockedSites)) return false;
  if (hostIn(host, settings.workSites)) return true;
  if ((settings.projects || []).concat(timeGoals(settings)).some((p) => tabMatchesProject(url, p))) return true;
  const canvas = settings.canvasUrl && hostOf(settings.canvasUrl);
  if (canvas && hostIn(host, [canvas])) return true;
  if (settings.schoolDomain && hostIn(host, [settings.schoolDomain])) return true;
  if (/\.edu$/.test(host) || isJobUrl(url)) return true;
  return hostIn(host, WORK_SITES);
}

/** The site name work time is filed under, like "docs.google.com". */
export function workHost(url) {
  return hostOf(url);
}

/** Adds one minute of work time, keeping a per-site count so settings can show what counted. */
export function addWorkMinute(progress, url, day) {
  const host = workHost(url);
  const same = progress && progress.day === day;
  const next = same ? { ...progress, workHosts: { ...(progress.workHosts || {}) } } : { day, minutes: {}, edited: {}, workHosts: {} };
  next.work = (same && progress.work ? progress.work : 0) + 1;
  if (host && (host in next.workHosts || Object.keys(next.workHosts).length < 40)) next.workHosts[host] = (next.workHosts[host] || 0) + 1;
  return next;
}

/* ---------- project suggestions from history ---------- */

const TITLE_ENDINGS = /\s+[-–—|]\s+(Figma|Google Docs|Google Sheets|Google Slides|Google Forms|Google Drive)\s*$/i;

/** A short name from a page title, like "Squad – Figma" -> "Squad". */
function projectName(p, title) {
  let t = String(title || '').trim();
  if (p.type === 'github') return p.id.split('/')[1];
  t = t.replace(TITLE_ENDINGS, '').trim();
  return t.slice(0, 40) || p.label;
}

/** A clean link to the file or repo, without page positions or extra paths. */
function projectLink(url, p) {
  const u = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url);
  if (p.type === 'github') return 'https://github.com/' + u.pathname.split('/').slice(1, 3).join('/');
  if (p.type === 'gdoc') return 'https://docs.google.com' + u.pathname.split('/').slice(0, 4).join('/') + '/edit';
  return 'https://www.figma.com' + u.pathname.split('/').slice(0, 3).join('/');
}

/**
 * Figma files, Google Docs and GitHub repos you opened most in your history,
 * skipping ones you already track. Each comes with a name from its page
 * title and a suggested goal.
 */
export function suggestProjects(items, existing, opts = {}, limit = 6) {
  const have = new Set((existing || []).map((p) => (parseProject(p.url) || {}).key));
  const found = new Map();
  for (const item of items || []) {
    const p = parseProject(item.url);
    if (!p || p.type === 'web' || have.has(p.key)) continue;
    if (p.type === 'github' && /^(orgs|settings|notifications|marketplace|explore|topics|sponsors|features|login|pulls|issues|new|codespaces)$/i.test(p.id.split('/')[0])) continue;
    const visits = item.visitCount || 1;
    const f = found.get(p.key) || { visits: 0, best: 0, title: '', url: item.url, p };
    f.visits += visits;
    if (visits >= f.best && item.title) {
      f.best = visits;
      f.title = item.title;
      f.url = item.url;
    }
    found.set(p.key, f);
  }
  return [...found.values()]
    .filter((f) => f.visits >= 2)
    .sort((a, b) => b.visits - a.visits)
    .slice(0, limit)
    .map((f) => {
      const editReady = f.p.type === 'gdoc' || (f.p.type === 'figma' && opts.figmaToken) || (f.p.type === 'github' && opts.githubUser);
      return { name: projectName(f.p, f.title), url: projectLink(f.url, f.p), goal: editReady ? 'edit' : 'time', minutes: 30, label: f.p.label, visits: f.visits };
    });
}
