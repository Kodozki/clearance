// Shared rendering for the popup and the blocked page.

import { SUBMITTED_ORIGINS } from './lib.js';

const HAS_CHROME = !!(globalThis.chrome && chrome.storage && chrome.storage.local);

/** Sample data so the pages can be previewed outside Chrome (?demo=blocked or ?demo=clear). */
function demoState() {
  const mode = new URLSearchParams(location.search).get('demo') || 'blocked';
  const now = Date.now();
  const iso = (h) => new Date(now + h * 3600000).toISOString();
  const items =
    mode === 'clear' || mode === 'test'
      ? []
      : [
          { kind: 'due', title: 'Rank every pigeon on Library Walk', course: 'BIRD 101', at: iso(3), url: '#' },
          { kind: 'due', title: 'Essay: Is a hot dog a sandwich?', course: 'SNAX 12', at: iso(20), url: '#' },
          { kind: 'task', title: 'Send the weekly report', list: 'Work', day: '', overdue: true, at: '', url: '#' },
          { kind: 'project', title: 'Work on Squad', detail: '25 of 60 min', goal: 'time', at: '', url: '#' },
          { kind: 'goal', title: 'Solve 2 more LeetCode problems', detail: '1 of 3 done', goal: 'leetcode', at: '', url: 'https://leetcode.com/problemset/' },
          { kind: 'quota', title: 'Send 2 more applications today', detail: '1 of 3 done', at: '', url: '' },
          { kind: 'linkedin', title: 'A pigeon is waiting for your reply', from: 'Pigeon (not real)', at: iso(-3), url: '#' },
          { kind: 'reply', title: 'Can you teach my goldfish algebra?', from: 'Goldfish owner (not real)', at: iso(-5), url: '#' },
          { kind: 'announcement', title: 'Class is now held on a trampoline', course: 'BOUNCE 9', at: iso(-2), url: '#' },
          { kind: 'email', account: 'school', title: 'Your cat has been accepted to college', from: 'Admissions (not real)', at: iso(-1), url: '#' },
        ];
  return {
    configured: true,
    breakTime: mode === 'break' ? { day: '', until: now + 24 * 60000 } : undefined,
    testUntil: mode === 'test' ? now + 60000 : undefined,
    status: { blocked: items.length > 0, items, applied: { count: 1, goal: 3, total: 27, since: '2026-12-01' }, done: [{ name: 'Duolingo', done: 1, count: 1, unit: '' }, { name: 'Khan Academy', done: 32, count: 30, unit: 'min' }], streak: { current: mode === 'clear' ? 5 : 4, best: 9, doneToday: mode === 'clear' }, checkedAt: new Date(now - 4 * 60000).toISOString(), errors: [] },
    lastOkAt: now - 4 * 60000,
    lastError: null,
  };
}

export async function getState() {
  if (!HAS_CHROME) return demoState();
  return chrome.storage.local.get(null);
}

export async function refreshState() {
  if (!HAS_CHROME) {
    await new Promise((r) => setTimeout(r, 400));
    return demoState();
  }
  return chrome.runtime.sendMessage({ type: 'refresh' });
}

export async function startTestBlock() {
  if (!HAS_CHROME) return demoState();
  return chrome.runtime.sendMessage({ type: 'test-block' });
}

export async function startBreak() {
  if (!HAS_CHROME) return demoState();
  return chrome.runtime.sendMessage({ type: 'start-break' });
}

export async function endBreak() {
  if (!HAS_CHROME) return demoState();
  return chrome.runtime.sendMessage({ type: 'end-break' });
}

/**
 * type is 'hide-work', 'show-work', 'close-work', 'close-sent' or 'reopen-work'. Chrome asks
 * once to let Clearance see tab addresses. Returns { count } or { error }.
 */
export async function moveWorkTabs(type) {
  if (!HAS_CHROME) return { count: 0 };
  const need = { permissions: ['tabs'], origins: type === 'close-sent' ? SUBMITTED_ORIGINS : [] };
  if (!(await chrome.permissions.contains(need))) {
    // The background worker carries on once you say yes.
    chrome.storage.local.set({ workTabsAsked: { type, at: Date.now() } });
    const granted = await chrome.permissions.request(need);
    return granted ? { asked: true } : { error: 'Chrome needs your OK before Clearance can see which tabs are for work.' };
  }
  return chrome.runtime.sendMessage({ type });
}

/** A time like "1:32 PM". */
export function timeLabel(ms) {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function isTesting(state) {
  return !!state.testUntil && state.testUntil > Date.now();
}

export function onStateChange(fn) {
  if (HAS_CHROME) chrome.storage.onChanged.addListener((c, area) => area === 'local' && fn());
}

export function openOptions() {
  if (HAS_CHROME) chrome.runtime.openOptionsPage();
}

/** The streak as a short label and a sentence, or null before the hub has sent one. */
export function streakText(streak) {
  if (!streak) return null;
  const n = streak.current || 0;
  const best = streak.best > n ? ' Best: ' + streak.best + '.' : '';
  if (!n) return { label: 'No streak', note: "Clear today's list to start one." + best };
  const label = n + '-day streak';
  if (streak.doneToday) return { label, note: 'Today counts.' + best };
  return { label, note: "Clear today's list to make it " + (n + 1) + '.' + best };
}

/** The running application total, like { label: '27 applications', note: 'sent since Dec 1.' }, or null. */
export function appliedText(applied) {
  if (!applied || typeof applied.total !== 'number' || !applied.since) return null;
  const n = applied.total;
  const since = new Date(applied.since + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return { label: n + (n === 1 ? ' application' : ' applications'), note: 'sent since ' + since + '.' };
}

/** Fills the application total line. Empty when the daily goal is off. */
export function renderApplied(node, applied) {
  const t = appliedText(applied);
  node.replaceChildren();
  if (!t) return;
  node.append(el('span', 'label', t.label), document.createTextNode(' ' + t.note));
}

/** Lists the daily goals you already met today. Empty when there are none. */
export function renderDone(node, done) {
  node.replaceChildren();
  if (!Array.isArray(done) || !done.length) return;
  node.append(el('span', 'label', 'Done today'));
  done.forEach((g) => {
    const row = el('div', 'done-row');
    row.append(el('span', '', '\u2713 ' + g.name), el('span', 'done-count', g.done + ' of ' + g.count + (g.unit ? ' ' + g.unit : '')));
    node.append(row);
  });
}

/** Fills a streak line: label in caps, then the sentence. Empty when there is nothing to show. */
export function renderStreak(node, streak) {
  const t = streakText(streak);
  node.replaceChildren();
  if (!t) return;
  node.append(el('span', 'label', t.label), document.createTextNode(' ' + t.note));
}

export function ago(ms) {
  if (!ms) return 'never';
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.round(min / 60);
  return h + (h === 1 ? ' hour ago' : ' hours ago');
}

export function dueLabel(iso) {
  const hours = (Date.parse(iso) - Date.now()) / 3600000;
  if (hours < 0) return 'Overdue';
  if (hours < 1) return 'Due in under an hour';
  if (hours < 36) return 'Due in ' + Math.round(hours) + 'h';
  return 'Due in ' + Math.round(hours / 24) + ' days';
}

function tagFor(item) {
  if (item.kind === 'due') {
    const urgent = (Date.parse(item.at) - Date.now()) / 3600000 < 12;
    return { text: dueLabel(item.at), cls: urgent ? 'tag urgent' : 'tag due' };
  }
  if (item.kind === 'announcement') return { text: 'Unread announcement', cls: 'tag ann' };
  if (item.kind === 'quota') return { text: item.detail || 'Applications', cls: 'tag due' };
  if (item.kind === 'reply') return { text: 'Needs a reply', cls: 'tag mail' };
  if (item.kind === 'linkedin') return { text: 'LinkedIn', cls: 'tag mail' };
  if (item.kind === 'task') return { text: item.overdue ? 'Overdue task' : 'Due today', cls: item.overdue ? 'tag urgent' : 'tag due' };
  if (item.kind === 'project') return { text: item.detail || 'Project', cls: 'tag due' };
  if (item.kind === 'goal') return { text: item.detail || 'Daily goal', cls: 'tag due' };
  return { text: item.account === 'school' ? 'School email' : 'Email', cls: 'tag mail' };
}

const GOAL_ACTIONS = {
  leetcode: 'Open LeetCode',
  codeforces: 'Open Codeforces',
  hackerrank: 'Open HackerRank',
  codewars: 'Open Codewars',
  atcoder: 'Open AtCoder',
  gitlab: 'Open GitLab',
  finish: 'Open it. It counts when the page says you are done',
  github: 'Open GitHub',
  duolingo: 'Open Duolingo',
  anki: 'Review them in Anki, and keep Anki open',
  time: 'Open it. Time counts while it is the tab in front',
  sentmail: 'New conversations you start in Gmail count, not replies',
  gotmail: 'Counted from your Gmail',
};

function actionFor(item) {
  if (item.kind === 'due') return 'Submit it or mark it done in Canvas';
  if (item.kind === 'announcement') return 'Open it in Canvas';
  if (item.kind === 'quota') return 'Counted from "thanks for applying" emails';
  if (item.kind === 'reply') return 'Reply, or archive it if it needs no answer';
  if (item.kind === 'linkedin') return 'Reply, react or archive it on LinkedIn';
  if (item.kind === 'task') return 'Check it off in Google Tasks';
  if (item.kind === 'project' && item.goal === 'work') return 'Time on work sites counts, like Google Docs, Figma, GitHub or Canvas';
  if (item.kind === 'project') return item.goal === 'edit' ? 'Open it and make a change' : 'Open it. Time counts while it is the tab in front';
  if (item.kind === 'goal') return GOAL_ACTIONS[item.goal] || 'Finish it to clear this';
  return 'Read it in Gmail';
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/** One row per item. Built with textContent so titles can never inject HTML. */
export function renderItems(list, items, limit) {
  list.replaceChildren();
  items.slice(0, limit || items.length).forEach((item) => {
    const li = el('li', 'item');
    const top = el('div', 'item-top');
    const tag = tagFor(item);
    top.append(el('span', tag.cls, tag.text));
    const meta = item.kind === 'email' || item.kind === 'reply' ? item.from : item.kind === 'task' ? item.list : item.course;
    if (meta) top.append(el('span', 'meta', meta));
    li.append(top);
    li.append(el('div', 'title', item.title));
    const safe = typeof item.url === 'string' && /^https:\/\//.test(item.url);
    if (safe) {
      const a = el('a', 'open', actionFor(item));
      a.href = item.url;
      a.target = '_blank';
      a.rel = 'noopener';
      li.append(a);
    } else {
      li.append(el('div', 'hint', actionFor(item)));
    }
    list.append(li);
  });
  const extra = items.length - (limit || items.length);
  if (extra > 0) list.append(el('li', 'more', '+ ' + extra + ' more'));
}
