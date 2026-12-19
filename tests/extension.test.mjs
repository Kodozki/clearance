// Tests the Chrome extension's block rule and polling with a fake chrome API.
import test from 'node:test';
import assert from 'node:assert';
import { blockRule, hubRequestUrl, isValidHubUrl, SITES } from '../extension/lib.js';

const PAGE = 'chrome-extension://abc/blocked.html';

function redirectFor(url) {
  const rule = blockRule(PAGE);
  const re = new RegExp(rule.condition.regexFilter, rule.condition.isUrlFilterCaseSensitive ? '' : 'i');
  if (!re.test(url)) return null;
  // Chrome's \0 is the whole match, like $& in JS.
  return url.replace(re, rule.action.redirect.regexSubstitution.replace('\\0', () => '$&'));
}

test('block rule catches YouTube, X and Instagram pages', () => {
  for (const url of [
    'https://www.youtube.com/',
    'https://youtube.com/watch?v=abc&t=10',
    'https://m.youtube.com/shorts/xyz',
    'https://x.com/home',
    'https://twitter.com/someone/status/1',
    'https://mobile.twitter.com',
    'https://www.instagram.com/',
    'https://instagram.com/reels/abc/',
    'https://WWW.YOUTUBE.COM/feed',
  ]) {
    assert.strictEqual(redirectFor(url), PAGE + '#' + url, url);
  }
});

test('block rule leaves other sites alone', () => {
  for (const url of [
    'https://canvas.ucsd.edu/courses/1',
    'https://fox.com/',
    'https://box.com/x.com',
    'https://notyoutube.com/',
    'https://notinstagram.com/',
    'https://instagram.com.evil.example/',
    'https://youtube.com.evil.example/',
    'https://mail.google.com/mail/u/1/',
  ]) {
    assert.strictEqual(redirectFor(url), null, url);
  }
});

test('only whole pages are blocked so Canvas video embeds still play', () => {
  const rule = blockRule(PAGE);
  assert.deepStrictEqual(rule.condition.resourceTypes, ['main_frame']);
  assert.deepStrictEqual(rule.condition.requestDomains, SITES);
});

test('hub URL helpers', () => {
  assert.ok(isValidHubUrl('https://script.google.com/macros/s/AKfycbx-123_abc/exec'));
  assert.ok(!isValidHubUrl('https://script.google.com/macros/s/AKfy/dev'));
  assert.ok(!isValidHubUrl('https://evil.example/macros/s/a/exec'));
  assert.ok(!isValidHubUrl(''));
  const u = new URL(hubRequestUrl('https://script.google.com/macros/s/a/exec', 'k&y', true));
  assert.strictEqual(u.searchParams.get('key'), 'k&y');
  assert.strictEqual(u.searchParams.get('refresh'), '1');
  assert.strictEqual(new URL(hubRequestUrl('https://script.google.com/macros/s/a/exec', 'k', false)).searchParams.get('refresh'), null);
});

function fakeChrome(store) {
  const rules = new Map();
  const badge = { text: '' };
  return {
    rules,
    badge,
    runtime: { getURL: (p) => 'chrome-extension://abc/' + p },
    permissions: { allowed: true, async contains() { return this.allowed; } },
    storage: {
      local: {
        get: async (keys) => {
          if (keys === null) return { ...store };
          return Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]));
        },
        set: async (obj) => Object.assign(store, obj),
        remove: async (k) => { delete store[k]; },
      },
    },
    declarativeNetRequest: {
      updateDynamicRules: async ({ removeRuleIds, addRules }) => {
        removeRuleIds.forEach((id) => rules.delete(id));
        addRules.forEach((r) => rules.set(r.id, r));
      },
    },
    alarms: { created: [], create(name, o) { this.created.push({ name, ...o }); } },
    action: {
      setBadgeBackgroundColor: async () => {},
      setBadgeText: async ({ text }) => { badge.text = text; },
    },
  };
}

test('poll turns the block on and off, and going offline keeps the last state', async () => {
  const store = { hubUrl: 'https://script.google.com/macros/s/a/exec', apiKey: 'secret' };
  globalThis.chrome = fakeChrome(store);
  let reply = { blocked: true, items: [{ kind: 'due' }, { kind: 'email' }] };
  let requested = null;
  globalThis.fetch = async (url) => {
    requested = url;
    if (reply instanceof Error) throw reply;
    return { json: async () => reply };
  };
  const { poll } = await import('../extension/background.js?' + Date.now());

  await poll(true);
  assert.ok(chrome.rules.has(1), 'blocked');
  assert.strictEqual(chrome.badge.text, '2');
  assert.ok(requested.includes('key=secret') && requested.includes('refresh=1'));

  reply = new Error('Failed to fetch');
  const s = await poll(false);
  assert.ok(chrome.rules.has(1), 'still blocked while offline');
  assert.strictEqual(s.lastError, 'Failed to fetch');

  reply = { error: 'unauthorized' };
  assert.strictEqual((await poll()).lastError, 'The hub rejected the API key.');
  assert.ok(chrome.rules.has(1));

  reply = { blocked: false, items: [] };
  const s2 = await poll();
  assert.ok(!chrome.rules.has(1), 'unblocked once clear');
  assert.strictEqual(chrome.badge.text, '');
  assert.strictEqual(s2.lastError, null);
});

test('poll does nothing harmful before setup', async () => {
  globalThis.chrome = fakeChrome({});
  globalThis.fetch = async () => { throw new Error('should not fetch'); };
  const { poll } = await import('../extension/background.js?setup' + Date.now());
  const s = await poll();
  assert.strictEqual(s.configured, false);
  assert.strictEqual(chrome.rules.size, 0);
});

test('test block turns on for a minute even before setup, then turns off', async () => {
  const store = {};
  globalThis.chrome = fakeChrome(store);
  globalThis.fetch = async () => { throw new Error('should not fetch'); };
  const { startTest, endTest, poll } = await import('../extension/background.js?test' + Date.now());

  await startTest();
  assert.ok(chrome.rules.has(1), 'blocked during the test');
  assert.ok(chrome.alarms.created.some((a) => a.name === 'test-end' && a.when > Date.now()));

  await poll();
  assert.ok(chrome.rules.has(1), 'a poll during the test does not unblock');

  await endTest();
  assert.ok(!chrome.rules.has(1), 'unblocked after the test');
  assert.strictEqual(store.testUntil, undefined);
});

import { canvasItems, canvasPaths, prettyCourse, isOutstanding } from '../extension/lib.js';

test('Canvas answers become hub items', () => {
  const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
  const items = canvasItems(
    [{ id: 1, course_code: 'COGS108_FA26_001' }, { id: 2, course_code: 'SIO015_FA26_001' }],
    [
      { plannable_type: 'assignment', course_id: 1, plannable: { title: 'Project check-in' }, plannable_date: soon(30), html_url: '/courses/1/assignments/3', submissions: { submitted: false } },
      { plannable_type: 'quiz', course_id: 2, plannable: { title: 'Quiz 9' }, plannable_date: soon(2), html_url: '/courses/2/quizzes/9', submissions: { submitted: false } },
      { plannable_type: 'assignment', course_id: 2, plannable: { title: 'Done already' }, plannable_date: soon(5), html_url: '/x', submissions: { submitted: true } },
      { plannable_type: 'calendar_event', course_id: 2, plannable: { title: 'Lecture' }, plannable_date: soon(1), html_url: '/y' },
    ],
    [
      { title: 'New slides', context_code: 'course_1', read_state: 'unread', posted_at: soon(-3), html_url: '/courses/1/discussion_topics/4' },
      { title: 'Seen it', context_code: 'course_2', read_state: 'read', posted_at: soon(-3), html_url: '/z' },
    ],
    'https://canvas.ucsd.edu',
  );
  assert.deepStrictEqual(items.map((i) => [i.kind, i.course, i.title]), [
    ['due', 'SIO 15', 'Quiz 9'],
    ['due', 'COGS 108', 'Project check-in'],
    ['announcement', 'COGS 108', 'New slides'],
  ]);
  assert.strictEqual(items[0].url, 'https://canvas.ucsd.edu/courses/2/quizzes/9');
  assert.strictEqual(prettyCourse('COGS001_FA26_001'), 'COGS 1');
  assert.ok(!isOutstanding({ plannable_type: 'quiz', planner_override: { marked_complete: true } }));
});

test('Canvas paths ask for the next 48 hours and every course', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const p = canvasPaths(now, [5, 7]);
  assert.ok(p.planner.includes('start_date=2026-12-18T12%3A00%3A00.000Z') && p.planner.includes('end_date=2026-12-20T12%3A00%3A00.000Z'));
  assert.ok(p.announcements.includes('context_codes%5B%5D=course_5') && p.announcements.includes('context_codes%5B%5D=course_7'));
  assert.strictEqual(canvasPaths(now, []).announcements, null);
});

test('poll reads Canvas with the login cookie, reports it, and shows sign-in problems', async () => {
  const store = { hubUrl: 'https://script.google.com/macros/s/a/exec', apiKey: 'secret', settings: { canvasUrl: 'https://canvas.ucsd.edu' } };
  globalThis.chrome = fakeChrome(store);
  const calls = [];
  let signedIn = true;
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.startsWith('https://canvas.ucsd.edu')) {
      if (!signedIn) return { status: 200, ok: true, url: 'https://a5.ucsd.edu/login', text: async () => '<html>' };
      const body = url.includes('/courses?') ? [{ id: 1, course_code: 'COGS001_FA26_001' }]
        : url.includes('/planner/') ? [{ plannable_type: 'assignment', course_id: 1, plannable: { title: 'HW' }, plannable_date: new Date(Date.now() + 3600000).toISOString(), html_url: '/a', submissions: { submitted: false } }]
        : [];
      return { status: 200, ok: true, url, text: async () => 'while(1);' + JSON.stringify(body) };
    }
    if (opts.method === 'POST') return { json: async () => ({ ok: true, received: 1 }) };
    return { json: async () => ({ blocked: true, items: [{ kind: 'due' }] }) };
  };
  const { poll } = await import('../extension/background.js?canvas' + Date.now());

  const s = await poll();
  const canvasCalls = calls.filter((c) => c.url.startsWith('https://canvas.ucsd.edu'));
  assert.strictEqual(canvasCalls.length, 2, 'courses and planner only; announcements are not checked');
  assert.ok(canvasCalls.every((c) => c.opts.credentials === 'include'));
  const posts = calls.filter((c) => c.opts.method === 'POST').map((c) => JSON.parse(c.opts.body));
  assert.deepStrictEqual(posts.map((b) => b.source), ['settings', 'canvas'], 'settings go first so the hub checks the right things');
  assert.strictEqual(posts[0].settings.canvasUrl, 'https://canvas.ucsd.edu');
  const sent = posts[1];
  assert.strictEqual(sent.key, 'secret');
  assert.deepStrictEqual(sent.items.map((i) => [i.course, i.title]), [['COGS 1', 'HW']]);
  assert.strictEqual(s.canvasError, null);
  assert.ok(chrome.rules.has(1));

  signedIn = false;
  calls.length = 0;
  const s2 = await poll();
  assert.match(s2.canvasError, /Sign in to Canvas/);
  assert.ok(!calls.some((c) => c.opts.method === 'POST'), 'nothing sent when signed out, and unchanged settings are not resent');
  assert.ok(chrome.rules.has(1), 'hub status still applied');

  chrome.permissions.allowed = false;
  calls.length = 0;
  const s3 = await poll();
  assert.match(s3.canvasError, /click Save to let it read Canvas/);
  assert.ok(!calls.some((c) => c.url.startsWith('https://canvas')), 'no Canvas calls without permission');
});

test('poll skips Canvas and LinkedIn when they are turned off', async () => {
  const store = { hubUrl: 'https://script.google.com/macros/s/a/exec', apiKey: 'secret' };
  globalThis.chrome = fakeChrome(store);
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (opts.method === 'POST') return { json: async () => ({ ok: true }) };
    return { json: async () => ({ blocked: false, items: [] }) };
  };
  const { poll } = await import('../extension/background.js?off' + Date.now());
  const s = await poll();
  assert.ok(calls.every((c) => c.url.startsWith('https://script.google.com')), 'only the hub is contacted');
  assert.strictEqual(s.canvasError, null);
  assert.strictEqual(s.linkedinError, null);
  assert.strictEqual(chrome.rules.size, 0);
});

test('settings are cleaned the same way the hub does it', async () => {
  const { cleanSettings, canvasOrigin, DEFAULT_SETTINGS } = await import('../extension/lib.js');
  assert.strictEqual(canvasOrigin('canvas.example.edu'), 'https://canvas.example.edu');
  assert.strictEqual(canvasOrigin('https://Canvas.Example.edu/courses/1'), 'https://canvas.example.edu');
  assert.strictEqual(canvasOrigin(''), '');
  assert.strictEqual(canvasOrigin('http://canvas.example.edu'), null);
  assert.strictEqual(canvasOrigin('not a url'), null);
  assert.deepStrictEqual(cleanSettings(null), DEFAULT_SETTINGS);
  assert.deepStrictEqual(cleanSettings({ canvasUrl: 'javascript:x', schoolDomain: '@Example.EDU', ignoreSenders: ['a@b.edu', 'no spaces!'], dailyApplications: 3, linkedin: true, freeAfter: '9pm' }),
    { canvasUrl: '', schoolDomain: 'example.edu', ignoreSenders: ['a@b.edu'], dailyApplications: 3, linkedin: true, timeZone: 'America/Los_Angeles', freeAfter: '' });
  assert.strictEqual(cleanSettings({ freeAfter: '22:00' }).freeAfter, '22:00');
});

test('LinkedIn: only recent inbox conversations where they spoke last', async () => {
  const { linkedinItems, profileUrn, conversationList, linkedinConversationsPath } = await import('../extension/lib.js');
  const me = profileUrn({ data: { '*miniProfile': 'urn:li:fs_miniProfile:ME1' } });
  assert.strictEqual(me, 'urn:li:fsd_profile:ME1');
  assert.strictEqual(profileUrn({ data: {} }), null);
  assert.ok(linkedinConversationsPath(me).includes('mailboxUrn:urn%3Ali%3Afsd_profile%3AME1'));
  const now = new Date('2026-12-18T23:00:00Z');
  const conv = (name, from, daysAgo, cats = ['INBOX', 'PRIMARY_INBOX']) => ({
    categories: cats,
    lastActivityAt: now.getTime() - daysAgo * 86400000,
    conversationUrl: 'https://www.linkedin.com/messaging/thread/' + name + '/',
    messages: { elements: [{ sender: { hostIdentityUrn: from } }] },
    conversationParticipants: [
      { hostIdentityUrn: me },
      { hostIdentityUrn: 'urn:li:fsd_profile:' + name, participantType: { member: { firstName: { text: name }, lastName: { text: 'Test' } } } },
    ],
  });
  const them = (n) => 'urn:li:fsd_profile:' + n;
  const list = conversationList({ data: { _type: 'x', abc: { elements: [
    conv('Dana', them('Dana'), 0.1),
    conv('Sam', me, 0.2),
    conv('Alex', them('Alex'), 4),
    conv('Old', them('Old'), 9),
    conv('Ad', them('Ad'), 1, ['INBOX', 'SPONSORED']),
    conv('Gone', them('Gone'), 1, ['ARCHIVE']),
  ] } } });
  const items = linkedinItems(me, list, now);
  assert.deepStrictEqual(items.map((i) => i.from), ['Alex Test', 'Dana Test'], 'oldest waiting first');
  assert.strictEqual(items[1].title, 'Dana Test is waiting for your reply');
  assert.strictEqual(items[1].url, 'https://www.linkedin.com/messaging/thread/Dana/');
  assert.strictEqual(conversationList({ data: { nope: 1 } }), null);
});

test('poll reports LinkedIn with the login cookie and shows LinkedIn problems', async () => {
  const store = { hubUrl: 'https://script.google.com/macros/s/a/exec', apiKey: 'secret', settings: { linkedin: true } };
  globalThis.chrome = fakeChrome(store);
  let session = 'ajax:123';
  chrome.cookies = { get: async ({ name }) => (name === 'JSESSIONID' && session ? { value: '"' + session + '"' } : null) };
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.startsWith('https://canvas.ucsd.edu')) return { status: 200, ok: true, url, text: async () => '[]' };
    if (url.startsWith('https://www.linkedin.com/voyager/api/me')) return { status: 200, ok: true, url, json: async () => ({ data: { '*miniProfile': 'urn:li:fs_miniProfile:ME1' } }) };
    if (url.startsWith('https://www.linkedin.com/')) return { status: 200, ok: true, url, json: async () => ({ data: { x: { elements: [{
      categories: ['INBOX'], lastActivityAt: Date.now() - 1000, conversationUrl: 'https://www.linkedin.com/messaging/thread/1/',
      messages: { elements: [{ sender: { hostIdentityUrn: 'urn:li:fsd_profile:P2' } }] },
      conversationParticipants: [{ hostIdentityUrn: 'urn:li:fsd_profile:P2', participantType: { member: { firstName: { text: 'Pat' } } } }],
    }] } } }) };
    if (opts.method === 'POST') return { json: async () => ({ ok: true }) };
    return { json: async () => ({ blocked: true, items: [{ kind: 'linkedin' }] }) };
  };
  const { poll } = await import('../extension/background.js?li' + Date.now());
  const s = await poll();
  assert.strictEqual(s.linkedinError, null);
  const li = calls.filter((c) => c.url.startsWith('https://www.linkedin.com'));
  assert.ok(li.every((c) => c.opts.credentials === 'include' && c.opts.headers['csrf-token'] === 'ajax:123'), 'quotes stripped from the CSRF token');
  const sent = calls.filter((c) => c.opts.method === 'POST').map((c) => JSON.parse(c.opts.body)).find((b) => b.source === 'linkedin');
  assert.deepStrictEqual(sent.items.map((i) => i.from), ['Pat']);

  session = null;
  const s2 = await poll();
  assert.match(s2.linkedinError, /Sign in to LinkedIn/);
});
