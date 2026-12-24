// Tests the Chrome extension's block rule and polling with a fake chrome API.
import test from 'node:test';
import assert from 'node:assert';
import {
  blockRule, hubRequestUrl, isValidHubUrl, SITES, cleanSites, siteFromInput, hostMatches, baseDomain, rankHistory, siteOrigins,
} from '../extension/lib.js';

const PAGE = 'chrome-extension://abc/blocked.html';

// Acts like Chrome: requestDomains matches the host or any subdomain of it,
// and the regex is case-insensitive unless the rule says otherwise.
function redirectFor(url, sites) {
  const rule = blockRule(PAGE, sites);
  const host = new URL(url).hostname;
  if (!rule.condition.requestDomains.some((d) => host === d || host.endsWith('.' + d))) return null;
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

test('block rule uses your own site list', () => {
  const sites = ['reddit.com', 'tiktok.com'];
  assert.strictEqual(redirectFor('https://old.reddit.com/r/all', sites), PAGE + '#https://old.reddit.com/r/all');
  assert.strictEqual(redirectFor('https://www.tiktok.com/@a', sites), PAGE + '#https://www.tiktok.com/@a');
  assert.strictEqual(redirectFor('https://www.youtube.com/', sites), null);
  assert.strictEqual(redirectFor('https://notreddit.com/', sites), null);
});

test('site list cleaning', () => {
  assert.deepStrictEqual(cleanSites(undefined), SITES);
  assert.deepStrictEqual(cleanSites([]), []);
  assert.deepStrictEqual(cleanSites(['https://www.Reddit.com/r/x', 'reddit.com', 'not a site', 'twitch.tv', 'javascript:alert(1)']), ['reddit.com', 'twitch.tv']);
  assert.strictEqual(cleanSites(Array.from({ length: 60 }, (_, i) => 's' + i + '.com')).length, 40);
  assert.strictEqual(siteFromInput('m.youtube.com/watch?v=1'), 'm.youtube.com');
  assert.strictEqual(siteFromInput('localhost'), null);
  assert.strictEqual(siteFromInput('ftp://files.example.com'), null);
  assert.ok(hostMatches('m.youtube.com', ['youtube.com']));
  assert.ok(!hostMatches('notyoutube.com', ['youtube.com']));
  assert.deepStrictEqual(siteOrigins(['a.com']), ['https://*.a.com/*', 'http://*.a.com/*']);
});

test('history suggestions put time sinks first and skip work sites', () => {
  assert.strictEqual(baseDomain('m.old.reddit.com'), 'reddit.com');
  assert.strictEqual(baseDomain('www.bbc.co.uk'), 'bbc.co.uk');
  const items = [
    { url: 'https://www.reddit.com/r/nba', visitCount: 5 },
    { url: 'https://old.reddit.com/', visitCount: 4 },
    { url: 'https://www.tiktok.com/', visitCount: 3 },
    { url: 'https://cooking.example.com/', visitCount: 40 },
    { url: 'https://mail.google.com/mail/u/0/', visitCount: 200 },
    { url: 'https://canvas.ucsd.edu/courses/1', visitCount: 90 },
    { url: 'https://tritonlink.ucsd.edu/', visitCount: 30 },
    { url: 'https://www.youtube.com/watch?v=1', visitCount: 70 },
    { url: 'https://www.linkedin.com/feed/', visitCount: 50 },
    { url: 'https://rare.example.org/', visitCount: 1 },
    { url: 'http://192.168.1.1/', visitCount: 20 },
    { url: 'chrome://settings', visitCount: 20 },
    { url: 'not a url', visitCount: 20 },
  ];
  const found = rankHistory(items, SITES, ['canvas.ucsd.edu', 'ucsd.edu']);
  assert.deepStrictEqual(found, [
    { domain: 'reddit.com', visits: 9, suggested: true },
    { domain: 'tiktok.com', visits: 3, suggested: true },
    { domain: 'example.com', visits: 40, suggested: false },
  ]);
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

test('the block follows your saved site list and updates when you edit it', async () => {
  const store = { status: { blocked: true, items: [{ kind: 'due' }] }, sites: ['reddit.com'] };
  globalThis.chrome = fakeChrome(store);
  const { applyBlock, reapply } = await import('../extension/background.js?sites' + Date.now());
  await applyBlock(true, 1);
  assert.deepStrictEqual(chrome.rules.get(1).condition.requestDomains, ['reddit.com']);
  store.sites = ['reddit.com', 'twitch.tv'];
  await reapply();
  assert.deepStrictEqual(chrome.rules.get(1).condition.requestDomains, ['reddit.com', 'twitch.tv']);
  store.sites = [];
  await reapply();
  assert.ok(!chrome.rules.has(1), 'an empty list blocks nothing');
  delete store.sites;
  await reapply();
  assert.deepStrictEqual(chrome.rules.get(1).condition.requestDomains, SITES, 'no saved list means the defaults');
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
  assert.deepStrictEqual(cleanSettings({ canvasUrl: 'javascript:x', schoolDomain: '@Example.EDU', ignoreSenders: ['a@b.edu', 'no spaces!'], dailyApplications: 3, linkedin: true, tasks: true, replies: true, freeAfter: '9pm' }),
    { canvasUrl: '', schoolDomain: 'example.edu', ignoreSenders: ['a@b.edu'], dailyApplications: 3, linkedin: true, tasks: true, replies: true, timeZone: 'America/Los_Angeles', freeAfter: '', freeUntil: '06:00', projects: [], githubUser: '', workMinutes: 0, workSites: [], notWorkSites: [], goals: [] });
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
    // A real ad, shaped like the one LinkedIn sent: plain inbox InMail with ad fields inside.
    Object.assign(conv('Promo', them('Promo'), 1, ['INBOX', 'PRIMARY_INBOX', 'INMAIL']), {
      messages: { elements: [{ sender: { hostIdentityUrn: them('Promo') }, renderContent: [{ sponsoredMessage: {
        advertiserLabel: 'Sponsored', sponsoredCampaignUrn: 'urn:li:sponsoredCampaign:1', sponsoredAccountUrn: 'urn:li:sponsoredAccount:2',
      } }] }] },
    }),
    // You reacted to their last message, which counts as answering.
    Object.assign(conv('Liked', them('Liked'), 1), {
      messages: { elements: [{ sender: { hostIdentityUrn: them('Liked') }, reactionSummaries: [{ emoji: '❤️', count: 1, viewerReacted: true }] }] },
    }),
    // Only they reacted, so you still owe a reply.
    Object.assign(conv('TheyLiked', them('TheyLiked'), 3), {
      messages: { elements: [{ sender: { hostIdentityUrn: them('TheyLiked') }, reactionSummaries: [{ emoji: '👍', count: 1, viewerReacted: false }] }] },
    }),
    // A recruiter's InMail is real and still counts.
    conv('Recruiter', them('Recruiter'), 2, ['INBOX', 'PRIMARY_INBOX', 'INMAIL']),
  ] } } });
  const items = linkedinItems(me, list, now);
  assert.deepStrictEqual(items.map((i) => i.from), ['Alex Test', 'TheyLiked Test', 'Recruiter Test', 'Dana Test'], 'oldest waiting first; ads and ones you reacted to skipped');
  assert.strictEqual(items[3].title, 'Dana Test is waiting for your reply');
  assert.strictEqual(items[3].url, 'https://www.linkedin.com/messaging/thread/Dana/');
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

test('projects: links, tab matching and minute counting', async () => {
  const { parseProject, tabMatchesProject, addProjectMinute, cleanProjects, dayIn } = await import('../extension/lib.js');
  assert.strictEqual(parseProject('https://www.figma.com/design/AbCdEfGhIjKlMn/Squad').label, 'Figma file');
  assert.strictEqual(parseProject('docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit').label, 'Google Slides');
  assert.strictEqual(parseProject('https://github.com/Kodozki/clearance/tree/main').id, 'kodozki/clearance');
  assert.strictEqual(parseProject('notion.so/team/reading').canEdit, false);
  assert.strictEqual(parseProject('javascript:alert(1)'), null);
  assert.strictEqual(parseProject(''), null);

  const figma = { url: 'https://www.figma.com/design/AbCdEfGhIjKlMn/Squad' };
  assert.ok(tabMatchesProject('https://www.figma.com/design/AbCdEfGhIjKlMn/Squad?node-id=4-5', figma));
  assert.ok(!tabMatchesProject('https://www.figma.com/design/Other1234567/Other', figma));
  const notion = { url: 'notion.so/team/reading' };
  assert.ok(tabMatchesProject('https://www.notion.so/team/reading/chapter-2', notion));
  assert.ok(!tabMatchesProject('https://www.notion.so/team/reading-list', notion), 'a longer word is a different page');
  assert.ok(!tabMatchesProject('https://notnotion.so/team/reading', notion));
  assert.ok(tabMatchesProject('https://github.com/kodozki/clearance/pull/3', { url: 'github.com/Kodozki/clearance' }));
  assert.ok(tabMatchesProject('https://app.mural.co/t/board', { url: 'mural.co' }), 'a subdomain counts');

  const projects = cleanProjects([{ name: 'Reading', url: 'notion.so/team/reading', goal: 'time', minutes: 30 }, { name: 'Squad', url: figma.url, goal: 'edit' }]);
  let p = addProjectMinute(null, projects, 'https://www.notion.so/team/reading', '2026-12-19');
  p = addProjectMinute(p, projects, 'https://www.notion.so/team/reading/x', '2026-12-19');
  p = addProjectMinute(p, projects, 'https://www.figma.com/design/AbCdEfGhIjKlMn/Squad', '2026-12-19');
  assert.deepStrictEqual(p.minutes, { 'web:notion.so/team/reading': 2 }, 'edit-goal projects do not count time');
  p = addProjectMinute(p, projects, 'https://www.notion.so/team/reading', '2026-12-20');
  assert.deepStrictEqual(p, { day: '2026-12-20', minutes: { 'web:notion.so/team/reading': 1 }, edited: {} }, 'a new day starts over');
  assert.strictEqual(dayIn(new Date('2026-12-20T05:00:00Z'), 'America/Los_Angeles'), '2026-12-19');
});

test('projects: Figma versions and GitHub pushes count only when they are yours and from today', async () => {
  const { figmaEditedToday, githubWorkedToday } = await import('../extension/lib.js');
  const tz = 'America/Los_Angeles';
  const versions = [
    { created_at: '2026-12-19T20:00:00Z', user: { id: 'someone-else' } },
    { created_at: '2026-12-18T20:00:00Z', user: { id: '42' } },
  ];
  assert.strictEqual(figmaEditedToday(versions, '42', '2026-12-19', tz), false);
  versions.unshift({ created_at: '2026-12-19T21:00:00Z', user: { id: 42 } });
  assert.strictEqual(figmaEditedToday(versions, '42', '2026-12-19', tz), true);

  const activity = [
    { timestamp: '2026-12-19T20:00:00Z', activity_type: 'push', actor: { login: 'someone' } },
    { timestamp: '2026-12-19T20:00:00Z', activity_type: 'branch_deletion', actor: { login: 'Kodozki' } },
    { timestamp: '2026-12-19T06:00:00Z', activity_type: 'push', actor: { login: 'Kodozki' } },
  ];
  assert.strictEqual(githubWorkedToday(activity, 'kodozki', '2026-12-19', tz), false, 'the push at 10 PM the night before is yesterday');
  activity.push({ timestamp: '2026-12-19T22:00:00Z', activity_type: 'push', actor: { login: 'Kodozki' } });
  assert.strictEqual(githubWorkedToday(activity, 'kodozki', '2026-12-19', tz), true);
});

test('projects in the background: a minute counts only when Chrome is in front, you are active, and the tab is the project', async () => {
  const settings = {
    timeZone: 'America/Los_Angeles',
    projects: [{ name: 'Reading', url: 'notion.so/team/reading', goal: 'time', minutes: 5 }],
  };
  const store = { settings };
  globalThis.chrome = fakeChrome(store);
  let idle = 'active';
  let win = { id: 1, focused: true };
  let tabUrl = 'https://www.notion.so/team/reading';
  chrome.idle = { queryState: async () => idle };
  chrome.windows = { getLastFocused: async () => win };
  chrome.tabs = { query: async () => [{ url: tabUrl }] };
  const posts = [];
  globalThis.fetch = async (url, o) => {
    if (o && o.method === 'POST') posts.push(JSON.parse(o.body));
    return { json: async () => ({ ok: true, blocked: false, items: [] }) };
  };
  store.hubUrl = 'https://script.google.com/macros/s/a/exec';
  store.apiKey = 'secret';
  const { trackMinute } = await import('../extension/background.js?projects' + Date.now());
  const now = new Date();
  const today = (await import('../extension/lib.js')).dayIn(now, 'America/Los_Angeles');

  await trackMinute(now);
  assert.deepStrictEqual(store.projectProgress, { day: today, minutes: { 'web:notion.so/team/reading': 1 }, edited: {} });
  idle = 'idle';
  await trackMinute(now);
  idle = 'active';
  win = { id: 1, focused: false };
  await trackMinute(now);
  win = { id: 1, focused: true };
  tabUrl = 'https://www.youtube.com/';
  await trackMinute(now);
  assert.strictEqual(store.projectProgress.minutes['web:notion.so/team/reading'], 1, 'idle, another app, or another site do not count');

  tabUrl = 'https://www.notion.so/team/reading';
  store.projectProgress.minutes['web:notion.so/team/reading'] = 4;
  await trackMinute(now);
  for (let i = 0; i < 50 && !posts.some((b) => b.source === 'projects'); i++) await new Promise((r) => setTimeout(r, 10));
  const report = posts.find((b) => b.source === 'projects');
  assert.ok(report, 'reaching the goal sends a report right away');
  assert.deepStrictEqual(report.minutes, { 'web:notion.so/team/reading': 5 });
  assert.strictEqual(report.day, today);
});

test('projects in the background: Figma and GitHub edits are checked with your token and username, and stay counted', async () => {
  const settings = {
    timeZone: 'America/Los_Angeles',
    githubUser: 'Kodozki',
    projects: [
      { name: 'Squad', url: 'https://www.figma.com/design/AbCdEfGhIjKlMn/Squad', goal: 'edit', minutes: 30 },
      { name: 'Clearance', url: 'https://github.com/Kodozki/clearance', goal: 'edit', minutes: 30 },
    ],
  };
  const store = { settings, figmaToken: 'figd_test' };
  globalThis.chrome = fakeChrome(store);
  const calls = [];
  const posts = [];
  const today = new Date().toISOString();
  globalThis.fetch = async (url, o = {}) => {
    calls.push({ url, headers: o.headers || {} });
    if (o.method === 'POST') { posts.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ ok: true }) }; }
    if (url.endsWith('/v1/me')) return { ok: true, status: 200, json: async () => ({ id: '42' }) };
    if (url.includes('/versions')) return { ok: true, status: 200, json: async () => ({ versions: [{ created_at: today, user: { id: '42' } }] }) };
    if (url.includes('api.github.com')) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, json: async () => ({ blocked: false, items: [] }) };
  };
  const { reportProjects } = await import('../extension/background.js?edits' + Date.now());
  const cleaned = (await import('../extension/lib.js')).cleanSettings(settings);
  await assert.rejects(reportProjects('https://script.google.com/macros/s/a/exec', 'secret', cleaned), /GitHub could not find/);
  const figmaCall = calls.find((c) => c.url.includes('/files/AbCdEfGhIjKlMn/versions'));
  assert.strictEqual(figmaCall.headers['X-Figma-Token'], 'figd_test', 'the token goes in a header, never the address');
  assert.ok(!calls.some((c) => c.url.includes('figd_test')));
  const ghCall = calls.find((c) => c.url.includes('api.github.com'));
  assert.match(ghCall.url, /\/repos\/kodozki\/clearance\/activity\?time_period=day.*actor=Kodozki/);
  assert.deepStrictEqual(posts[0].edited, { 'figma:AbCdEfGhIjKlMn': true }, 'the report still goes out when one check fails');

  calls.length = 0;
  await reportProjects('https://script.google.com/macros/s/a/exec', 'secret', cleaned).catch(() => {});
  assert.ok(!calls.some((c) => c.url.includes('figma')), 'an edit already counted today is not checked again');
});

test('work time: knows work sites without a list, and your edits win', async () => {
  const { isWorkUrl, cleanSettings, cleanHosts, addWorkMinute } = await import('../extension/lib.js');
  const s = cleanSettings({ canvasUrl: 'https://canvas.ucsd.edu', schoolDomain: 'ucsd.edu', projects: [{ url: 'myportfolio.dev/edit', goal: 'time', minutes: 30 }] });
  const blocked = ['youtube.com', 'reddit.com'];
  const work = (u, settings = s) => isWorkUrl(u, settings, blocked);
  for (const u of ['https://docs.google.com/document/d/abc/edit', 'https://www.figma.com/design/x', 'https://github.com/a/b', 'https://www.notion.so/page',
    'https://canvas.ucsd.edu/courses/1', 'https://tritonlink.ucsd.edu', 'https://www.mit.edu', 'https://kodozki.atlassian.net/browse/X-1', 'https://myportfolio.dev/edit/home', 'https://claude.ai/new']) {
    assert.ok(work(u), u);
  }
  for (const u of ['https://www.youtube.com/watch?v=1', 'https://www.reddit.com/r/learnpython', 'https://www.google.com/search?q=x', 'https://www.espn.com',
    'https://myportfolio.dev/', 'chrome://extensions', 'not a url', 'https://notfigma.com']) {
    assert.ok(!work(u), u);
  }
  const edited = cleanSettings({ ...s, workSites: 'intranet.acme.co, https://www.Tool.io/app', notWorkSites: ['mail.google.com'] });
  assert.deepStrictEqual(edited.workSites, ['intranet.acme.co', 'tool.io']);
  assert.ok(work('https://intranet.acme.co/wiki', edited));
  assert.ok(work('https://app.tool.io/', edited), 'a subdomain counts');
  assert.ok(!work('https://mail.google.com/mail/u/0', edited), 'your "never work" list wins over the built-in list');
  assert.ok(!isWorkUrl('https://github.com/a/b', cleanSettings({}), ['github.com']), 'a blocked site never counts');
  assert.deepStrictEqual(cleanHosts('a.com, a.com, bad, https://b.org/x'), ['a.com', 'b.org']);

  let p = addWorkMinute(null, 'https://docs.google.com/document/d/x', '2026-12-19');
  p = addWorkMinute(p, 'https://www.figma.com/design/y', '2026-12-19');
  p = addWorkMinute(p, 'https://docs.google.com/spreadsheets/d/z', '2026-12-19');
  assert.strictEqual(p.work, 3);
  assert.deepStrictEqual(p.workHosts, { 'docs.google.com': 2, 'figma.com': 1 });
  assert.strictEqual(addWorkMinute(p, 'https://github.com', '2026-12-20').work, 1, 'a new day starts over');
});

test('project suggestions come from the files and repos you open most', async () => {
  const { suggestProjects } = await import('../extension/lib.js');
  const history = [
    { url: 'https://www.figma.com/design/AbCdEfGhIjKlMn/Squad?node-id=1-2', title: 'Squad – Figma', visitCount: 30 },
    { url: 'https://www.figma.com/design/AbCdEfGhIjKlMn/Squad?node-id=9-9', title: 'Squad – Figma', visitCount: 12 },
    { url: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?tab=t.0', title: 'COGS 108 Final Report - Google Docs', visitCount: 9 },
    { url: 'https://github.com/Kodozki/clearance/pulls', title: 'Pull requests · Kodozki/clearance', visitCount: 20 },
    { url: 'https://github.com/settings/profile', title: 'Your profile', visitCount: 50 },
    { url: 'https://github.com/notifications', title: 'Notifications', visitCount: 50 },
    { url: 'https://docs.google.com/spreadsheets/d/1ZzZzZzZzZzZzZzZzZzZzZzZz/edit', title: 'Budget - Google Sheets', visitCount: 1 },
    { url: 'https://www.youtube.com/', title: 'YouTube', visitCount: 400 },
  ];
  const found = suggestProjects(history, [{ url: 'https://github.com/kodozki/clearance' }], { githubUser: '' });
  assert.deepStrictEqual(found.map((f) => [f.name, f.url, f.goal]), [
    ['Squad', 'https://www.figma.com/design/AbCdEfGhIjKlMn', 'time'],
    ['COGS 108 Final Report', 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit', 'edit'],
  ], 'already tracked, one-visit and GitHub account pages are left out; Figma without a token suggests time');
  const withToken = suggestProjects(history, [], { figmaToken: 'x', githubUser: 'Kodozki' });
  assert.deepStrictEqual(withToken.map((f) => [f.name, f.goal]), [['Squad', 'edit'], ['clearance', 'edit'], ['COGS 108 Final Report', 'edit']]);
});

test('work time in the background counts work sites and reports the total', async () => {
  const store = { settings: { timeZone: 'America/Los_Angeles', workMinutes: 60 }, sites: ['youtube.com'], hubUrl: 'https://script.google.com/macros/s/a/exec', apiKey: 'secret' };
  globalThis.chrome = fakeChrome(store);
  let tabUrl = 'https://docs.google.com/document/d/x/edit';
  chrome.idle = { queryState: async () => 'active' };
  chrome.windows = { getLastFocused: async () => ({ id: 1, focused: true }) };
  chrome.tabs = { query: async () => [{ url: tabUrl }] };
  const posts = [];
  globalThis.fetch = async (url, o) => {
    if (o && o.method === 'POST') posts.push(JSON.parse(o.body));
    return { json: async () => ({ ok: true, blocked: false, items: [] }) };
  };
  const { trackMinute, reportProjects } = await import('../extension/background.js?work' + Date.now());
  const now = new Date();
  const today = (await import('../extension/lib.js')).dayIn(now, 'America/Los_Angeles');
  await trackMinute(now);
  tabUrl = 'https://www.youtube.com/watch?v=1';
  await trackMinute(now);
  assert.strictEqual(store.projectProgress.work, 1);
  store.projectProgress.work = 59;
  tabUrl = 'https://github.com/a/b';
  await trackMinute(now);
  for (let i = 0; i < 50 && !posts.some((b) => b.source === 'projects'); i++) await new Promise((r) => setTimeout(r, 10));
  const report = posts.find((b) => b.source === 'projects');
  assert.ok(report, 'reaching the work goal reports right away');
  assert.strictEqual(report.work, 60);
  const { cleanSettings } = await import('../extension/lib.js');
  posts.length = 0;
  await reportProjects(store.hubUrl, 'secret', cleanSettings(store.settings), now);
  assert.strictEqual(posts[0].work, 60);
});

test('tabs that skip the network (like X loading from its offline copy) are still sent to the blocked page', async () => {
  const store = { configured: true, status: { blocked: true, items: [{ kind: 'quota' }] } };
  globalThis.chrome = fakeChrome(store);
  const updates = [];
  chrome.tabs = { update: async (id, o) => updates.push([id, o.url]) };
  const { checkTab, shouldBlockTab } = await import('../extension/background.js?tabs' + Date.now());
  await checkTab(7, 'https://x.com/home');
  assert.deepStrictEqual(updates, [[7, 'chrome-extension://abc/blocked.html#https://x.com/home']]);
  assert.strictEqual(await shouldBlockTab('https://mobile.twitter.com/x'), true, 'subdomains count');
  assert.strictEqual(await shouldBlockTab('https://notx.com/'), false);
  assert.strictEqual(await shouldBlockTab('https://docs.google.com/'), false);
  assert.strictEqual(await shouldBlockTab('chrome-extension://abc/blocked.html#https://x.com/'), false, 'the blocked page itself is left alone');
  store.sites = ['reddit.com'];
  assert.strictEqual(await shouldBlockTab('https://x.com/home'), false, 'follows your own site list');
  assert.strictEqual(await shouldBlockTab('https://old.reddit.com/r/nba'), true);
  store.status = { blocked: false, items: [] };
  assert.strictEqual(await shouldBlockTab('https://old.reddit.com/r/nba'), false, 'clear means nothing is redirected');
  store.testUntil = Date.now() + 60000;
  assert.strictEqual(await shouldBlockTab('https://old.reddit.com/r/nba'), true, 'the 1 minute test blocks too');
});

test('reloading a tab already on a blocked site is checked, but leaving one is not', async () => {
  globalThis.chrome = fakeChrome({});
  const { updatedAddress } = await import('../extension/background.js?reload' + Date.now());
  const x = { url: 'https://x.com/home' };
  assert.strictEqual(updatedAddress({ url: 'https://x.com/explore', status: 'loading' }, x), 'https://x.com/explore');
  assert.strictEqual(updatedAddress({ status: 'complete' }, x), 'https://x.com/home', 'a reload sends no address of its own');
  assert.strictEqual(updatedAddress({ status: 'loading' }, x), null, 'could still be the page being left');
  assert.strictEqual(updatedAddress({ title: 'X' }, x), null);
  assert.strictEqual(updatedAddress({ status: 'complete' }, {}), null, 'a site Clearance cannot see');
});

test('the break opens blocked sites once a day, then closes them again with any tabs left open', async () => {
  const store = { configured: true, breakMinutes: 30, status: { blocked: true, items: [{ kind: 'quota' }, { kind: 'email' }] } };
  globalThis.chrome = fakeChrome(store);
  const moved = [];
  chrome.tabs = {
    query: async () => [{ id: 1, url: 'https://www.youtube.com/watch?v=a' }, { id: 2, url: 'https://docs.google.com/' }, { id: 3 }],
    update: async (id, o) => moved.push([id, o.url]),
  };
  const { startBreak, endBreak, breakTick, reapply, shouldBlockTab } = await import('../extension/background.js?break' + Date.now());
  const { breakInfo } = await import('../extension/lib.js');
  const start = Date.now();
  await reapply();
  assert.ok(chrome.rules.has(1), 'blocked before the break');

  await startBreak(start);
  assert.strictEqual(store.breakTime.until, start + 30 * 60000);
  assert.ok(!chrome.rules.has(1), 'open during the break');
  assert.strictEqual(chrome.badge.text, '30m');
  assert.strictEqual(await shouldBlockTab('https://x.com/home'), false);
  assert.ok(chrome.alarms.created.some((a) => a.name === 'break-end' && a.when === start + 30 * 60000));
  await startBreak(start + 60000);
  assert.strictEqual(store.breakTime.until, start + 30 * 60000, 'a second click does not make it longer');
  await breakTick(start + 60000);
  assert.deepStrictEqual(moved, [], 'nothing closes early');

  await breakTick(start + 30 * 60000);
  assert.ok(chrome.rules.has(1), 'blocked again');
  assert.strictEqual(chrome.badge.text, '2');
  assert.deepStrictEqual(moved, [[1, 'chrome-extension://abc/blocked.html#https://www.youtube.com/watch?v=a']]);

  // Same day: used. A later day: there is a new one.
  store.breakTime.day = breakInfo(store, start).used ? store.breakTime.day : 'wrong';
  assert.strictEqual(breakInfo(store, start).available, false);
  await startBreak(start);
  assert.strictEqual(store.breakTime.until, 0, 'only one a day');
  assert.strictEqual(breakInfo(store, start + 24 * 3600000).available, true);
  await endBreak(start);
  assert.strictEqual(moved.length, 1, 'ending when there is no break does nothing');
});

test('a break is not spent when nothing is blocked, and 0 minutes turns breaks off', async () => {
  const { breakInfo, cleanBreakMinutes } = await import('../extension/lib.js');
  const blocked = { configured: true, status: { blocked: true } };
  assert.strictEqual(breakInfo(blocked).available, true);
  assert.strictEqual(breakInfo(blocked).minutes, 30);
  assert.strictEqual(breakInfo({ configured: true, status: { blocked: false } }).available, false);
  assert.strictEqual(breakInfo({ status: { blocked: true } }).available, false);
  assert.strictEqual(breakInfo({ ...blocked, breakMinutes: 0 }).available, false);
  assert.strictEqual(cleanBreakMinutes(45), 45);
  assert.strictEqual(cleanBreakMinutes(500), 30);
});

test('an update never sends old settings over the hub\'s, and the hub\'s newer ones are picked up', async () => {
  const { cleanSettings } = await import('../extension/lib.js');
  const { syncSettings } = await import('../extension/background.js?sync' + Date.now());
  const hub = 'https://script.google.com/macros/s/a/exec';
  const old = cleanSettings({ dailyApplications: 3 });
  delete old.replies; // saved before that setting existed
  const store = { hubUrl: hub, apiKey: 'k', settings: old, settingsSynced: JSON.stringify({ hubUrl: hub, settings: old }) };
  globalThis.chrome = fakeChrome(store);
  let hubSettings = cleanSettings({ dailyApplications: 0, freeAfter: '22:00', replies: true });
  const posts = [];
  let during = () => {};
  globalThis.fetch = async (url, o) => {
    if (o && o.method === 'POST') { posts.push(JSON.parse(o.body).settings); return { json: async () => ({ ok: true }) }; }
    during();
    return { json: async () => ({ settings: hubSettings }) };
  };
  assert.strictEqual((await syncSettings(hub, 'k', cleanSettings(store.settings), false)).dailyApplications, 3);
  assert.strictEqual(posts.length, 0, 'a new setting alone sends nothing');
  const used = await syncSettings(hub, 'k', cleanSettings(store.settings), true);
  assert.strictEqual(posts.length, 0);
  assert.strictEqual(used.freeAfter, '22:00');
  assert.strictEqual(store.settings.dailyApplications, 0, 'the settings page shows it too');

  // Saving the settings page still sends yours.
  store.settings = cleanSettings({ ...store.settings, freeAfter: '21:00' });
  await syncSettings(hub, 'k', store.settings, true);
  assert.strictEqual(posts.length, 1);
  assert.strictEqual(posts[0].freeAfter, '21:00');

  // Saving while the hub is answering keeps what you saved.
  during = () => { store.settings = cleanSettings({ ...store.settings, freeAfter: '20:00' }); };
  hubSettings = cleanSettings({ freeAfter: '23:00' });
  await syncSettings(hub, 'k', store.settings, true);
  assert.strictEqual(store.settings.freeAfter, '20:00');
});

const GOAL_SAMPLES = [
  { type: 'leetcode', user: 'me_1', count: 3, extra: 'x' },
  { type: 'leetcode', user: 'ME_1', count: 5 }, // same goal again
  { type: 'codeforces', user: 'no spaces!', count: 2 },
  { type: 'github', user: 'me', count: 99 },
  { type: 'anki', count: 80 },
  { type: 'duolingo', user: 'me', count: 4 },
  { type: 'time', name: '', url: 'https://www.khanacademy.org/', count: 20 },
  { type: 'time', url: 'nope', count: 20 },
  { type: 'gotmail', name: 'Sales', phrase: ' order  "confirmed" ', count: 2 },
  { type: 'gotmail', phrase: 'a', count: 2 },
  { type: 'constructor', count: 1 },
  { type: 'sentmail', count: 2 },
  { type: 'finish', name: 'Quizlet', url: 'https://quizlet.com', phrase: 'Quiz  Complete', count: 2 },
  { type: 'finish', url: 'https://quizlet.com', count: 2 },
  null,
];

test('daily goals are cleaned the same way in the extension and the hub', async () => {
  const { cleanGoals, goalKey, goalUser, GOAL_TYPES } = await import('../extension/lib.js');
  const goals = cleanGoals(GOAL_SAMPLES);
  assert.deepStrictEqual(goals, [
    { type: 'leetcode', user: 'me_1', count: 3 },
    { type: 'github', user: 'me', count: 1 },
    { type: 'anki', count: 80 },
    { type: 'duolingo', user: 'me', count: 1 },
    { type: 'time', url: 'https://www.khanacademy.org/', name: 'khanacademy.org', count: 20 },
    { type: 'gotmail', phrase: 'order confirmed', name: 'Sales', count: 2 },
    { type: 'sentmail', count: 2 },
    { type: 'finish', url: 'https://quizlet.com', name: 'Quizlet', phrase: 'Quiz Complete', count: 2 },
  ]);
  assert.strictEqual(goalUser('https://leetcode.com/u/me_1/'), 'me_1');
  assert.strictEqual(goalUser('@me'), 'me');

  const vm = await import('node:vm');
  const fs = await import('node:fs');
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(new URL('../backend/hub/Code.gs', import.meta.url), 'utf8'), ctx);
  const inHub = (code) => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', ctx));
  assert.deepStrictEqual(inHub('cleanGoals_(' + JSON.stringify(GOAL_SAMPLES) + ')'), goals);
  assert.deepStrictEqual(inHub('cleanGoals_(' + JSON.stringify(goals) + ').map(goalKey_)'), goals.map(goalKey));
  const limits = (types) => Object.fromEntries(Object.entries(types).map(([k, t]) => [k, [!!t.user, t.min, t.max, t.start]]));
  assert.deepStrictEqual(limits(inHub('GOAL_TYPES')), limits(GOAL_TYPES));
});

test('goal counts only include today', async () => {
  const { leetcodeSolved, codeforcesSolved, githubPushes, duolingoDone, ankiReviewed } = await import('../extension/lib.js');
  const tz = 'America/Los_Angeles';
  const day = '2026-12-23';
  const at = (iso) => Date.parse(iso) / 1000;
  const today = at('2026-12-23T20:00:00Z');
  const lastNight = at('2026-12-23T07:00:00Z'); // 11 PM on the 22nd in California
  assert.strictEqual(leetcodeSolved([
    { titleSlug: 'two-sum', timestamp: String(today) }, { titleSlug: 'two-sum', timestamp: String(today - 60) },
    { titleSlug: 'lru-cache', timestamp: String(today) }, { titleSlug: '3sum', timestamp: String(lastNight) }], day, tz), 2);
  assert.strictEqual(codeforcesSolved([
    { verdict: 'OK', creationTimeSeconds: today, problem: { contestId: 1, index: 'A' } },
    { verdict: 'WRONG_ANSWER', creationTimeSeconds: today, problem: { contestId: 1, index: 'B' } },
    { verdict: 'OK', creationTimeSeconds: lastNight, problem: { contestId: 1, index: 'C' } }], day, tz), 1);
  assert.strictEqual(githubPushes([
    { type: 'PushEvent', created_at: '2026-12-23T20:00:00Z' }, { type: 'WatchEvent', created_at: '2026-12-23T20:00:00Z' },
    { type: 'CreateEvent', payload: { ref_type: 'branch' }, created_at: '2026-12-23T21:00:00Z' },
    { type: 'PushEvent', created_at: '2026-12-23T07:00:00Z' }], day, tz), 2);
  assert.strictEqual(duolingoDone({ streakData: { currentStreak: { endDate: day } } }, day), 1);
  assert.strictEqual(duolingoDone({ streakData: { currentStreak: { endDate: '2026-12-22' } } }, day), 0);
  assert.strictEqual(duolingoDone({ streakData: { currentStreak: null } }, day), 0);
  assert.strictEqual(ankiReviewed([['2026-12-23', 40], ['2026-12-22', 90]], day), 40);
  assert.strictEqual(ankiReviewed([['2026-12-22', 90]], day), 0);
});

test('the extension sends goal counts, keeps the best one, and explains problems', async () => {
  const { cleanSettings } = await import('../extension/lib.js');
  const { reportProjects } = await import('../extension/background.js?goals' + Date.now());
  const now = new Date();
  const secs = Math.floor(now.getTime() / 1000);
  const settings = cleanSettings({ goals: [{ type: 'leetcode', user: 'me', count: 2 }, { type: 'duolingo', user: 'ghost', count: 1 }, { type: 'anki', count: 50 }, { type: 'sentmail', count: 1 }] });
  const store = {};
  globalThis.chrome = fakeChrome(store);
  let solved = [{ titleSlug: 'two-sum', timestamp: String(secs) }];
  let leetcodeUser = { username: 'me' };
  let asked = [];
  let sent = null;
  globalThis.fetch = async (url, o) => {
    if (url === 'https://hub/exec') { sent = JSON.parse(o.body); return { json: async () => ({ ok: true }) }; }
    asked.push(new URL(url).hostname);
    if (url.startsWith('https://leetcode.com')) return { json: async () => ({ data: { matchedUser: leetcodeUser, recentAcSubmissionList: solved } }) };
    if (url.startsWith('https://www.duolingo.com')) return { json: async () => ({ users: [] }) };
    throw new TypeError('Failed to fetch');
  };
  const run = () => reportProjects('https://hub/exec', 'k', settings, now);
  await assert.rejects(run(), /Duolingo could not find the user ghost.*Open Anki/);
  assert.strictEqual(sent.counts['leetcode:me'], 1, 'one bad goal does not stop the others');
  assert.ok(!('sentmail' in sent.counts), 'the hub counts email itself');

  solved = [];
  await run().catch(() => {});
  assert.strictEqual(sent.counts['leetcode:me'], 1, 'a count never goes down during the day');
  solved = ['a', 'b'].map((titleSlug) => ({ titleSlug, timestamp: String(secs) }));
  await run().catch(() => {});
  assert.strictEqual(sent.counts['leetcode:me'], 2);
  asked = [];
  await run().catch(() => {});
  assert.ok(!asked.includes('leetcode.com'), 'a goal that is met is not checked again');

  store.projectProgress = undefined;
  leetcodeUser = null;
  await assert.rejects(run(), /LeetCode could not find the user me/);
  chrome.permissions.allowed = false;
  await assert.rejects(run(), /click Save to let it check your daily goals/);
});

test('a time goal is timed like a project, and only once if both track the same site', async () => {
  const { cleanSettings, timeGoals, isWorkUrl } = await import('../extension/lib.js');
  const goals = [{ type: 'time', name: 'Khan', url: 'khanacademy.org', count: 20 }];
  assert.deepStrictEqual(timeGoals(cleanSettings({ goals })), [{ name: 'Khan', url: 'khanacademy.org', goal: 'time', minutes: 20 }]);
  assert.deepStrictEqual(timeGoals(cleanSettings({ goals, projects: [{ name: 'K', url: 'https://khanacademy.org', goal: 'time', minutes: 60 }] })), []);
  assert.ok(isWorkUrl('https://www.khanacademy.org/math', cleanSettings({ goals }), []));
});

test('HackerRank, Codewars, AtCoder and GitLab counts only include today', async () => {
  const { hackerrankSolved, codewarsSolved, atcoderSolved, gitlabPushes } = await import('../extension/lib.js');
  const tz = 'America/Los_Angeles';
  const day = '2026-12-23';
  const now = '2026-12-23T20:00:00Z';
  const lastNight = '2026-12-23T07:00:00Z';
  assert.strictEqual(hackerrankSolved([{ con_slug: 'master', ch_slug: 'a', created_at: now }, { con_slug: 'master', ch_slug: 'b', created_at: lastNight }], day, tz), 1);
  assert.strictEqual(codewarsSolved([{ id: '1', completedAt: now }, { id: '2', completedAt: now }, { id: '3', completedAt: lastNight }], day, tz), 2);
  const s = (iso) => Date.parse(iso) / 1000;
  assert.strictEqual(atcoderSolved([{ problem_id: 'a', result: 'AC', epoch_second: s(now) }, { problem_id: 'a', result: 'AC', epoch_second: s(now) }, { problem_id: 'b', result: 'WA', epoch_second: s(now) }], day, tz), 1);
  assert.strictEqual(gitlabPushes([{ created_at: now, push_data: { action: 'pushed' } }, { created_at: now, push_data: { action: 'removed' } }, { created_at: now, action_name: 'opened' }], day, tz), 1);
});

test('finished pages: a page counts once, reloads never do, and one shared address can count again later', async () => {
  const { cleanSettings, goalKey } = await import('../extension/lib.js');
  const { countFinish } = await import('../extension/background.js?finish' + Date.now());
  const settings = cleanSettings({ goals: [{ type: 'finish', name: 'Quizlet', url: 'quizlet.com', phrase: 'Quiz complete', count: 3 }] });
  const key = goalKey(settings.goals[0]);
  const store = { settings };
  globalThis.chrome = fakeChrome(store);
  const t = Date.parse('2026-12-23T20:00:00Z');
  const see = (url, min, reopened) => countFinish({ key, url, reopened: !!reopened }, new Date(t + min * 60000));
  assert.strictEqual(await see('https://quizlet.com/1/done', 0), true);
  assert.strictEqual(await see('https://quizlet.com/1/done', 1), false, 'too soon');
  assert.strictEqual(await see('https://quizlet.com/1/done', 9, true), false, 'a reload');
  assert.strictEqual(await see('https://quizlet.com/1/done', 9), true);
  assert.strictEqual(await see('https://evil.com/quizlet.com', 9), false, 'other sites never count');
  assert.strictEqual(await countFinish({ key: 'finish:web:x.com:hi', url: 'https://quizlet.com/' }, new Date(t)), false, 'not one of your goals');
  assert.deepStrictEqual(await Promise.all([see('https://quizlet.com/2', 10), see('https://quizlet.com/3', 10)]), [true, true], 'two at once both count');
  assert.strictEqual(store.projectProgress.counts[key], 4);
  await see('https://quizlet.com/2', 60 * 24);
  assert.strictEqual(store.projectProgress.counts[key], 1, 'starts over the next day');
});

test('finished pages: a count that lands while sites are being checked is kept', async () => {
  const { cleanSettings, goalKey } = await import('../extension/lib.js');
  const { countFinish, reportProjects } = await import('../extension/background.js?finish2' + Date.now());
  const settings = cleanSettings({ goals: [{ type: 'finish', url: 'quizlet.com', phrase: 'Quiz complete', count: 3 }, { type: 'codewars', user: 'me', count: 1 }] });
  const key = goalKey(settings.goals[0]);
  const store = { settings };
  globalThis.chrome = fakeChrome(store);
  let sent;
  globalThis.fetch = async (url, o) => {
    if (url === 'https://hub/exec') { sent = JSON.parse(o.body); return { json: async () => ({ ok: true }) }; }
    await countFinish({ key, url: 'https://quizlet.com/1' });
    return { json: async () => ({ data: [] }) };
  };
  await reportProjects('https://hub/exec', 'k', settings);
  assert.strictEqual(sent.counts[key], 1);
  assert.strictEqual(store.projectProgress.finished.length, 1);
});

test('finished pages: the script is only on sites you picked and allowed', async () => {
  const { watchFinishPages } = await import('../extension/background.js?finish3' + Date.now());
  const store = { settings: { goals: [{ type: 'finish', url: 'quizlet.com', phrase: 'Quiz complete', count: 1 }, { type: 'time', url: 'khanacademy.org', count: 30 }] } };
  globalThis.chrome = fakeChrome(store);
  let registered = [];
  const injected = [];
  chrome.scripting = {
    getRegisteredContentScripts: async () => registered,
    unregisterContentScripts: async () => { registered = []; },
    registerContentScripts: async (list) => { registered = list; },
    executeScript: async (o) => injected.push(o.target.tabId),
  };
  chrome.tabs = { query: async () => [{ id: 7 }] };
  await watchFinishPages();
  assert.deepStrictEqual(registered[0].matches, ['https://quizlet.com/*', 'https://*.quizlet.com/*']);
  assert.deepStrictEqual(injected, [7]);
  chrome.permissions.allowed = false;
  await watchFinishPages();
  assert.deepStrictEqual(registered, []);
  chrome.permissions.allowed = true;
  store.settings = {};
  await watchFinishPages();
  assert.deepStrictEqual(registered, []);
});

test('suggests the line that means you finished', async () => {
  const { finishPhrases } = await import('../extension/lib.js');
  const lines = [{ text: 'Quizlet', heading: true }, { text: 'Biology 101', heading: true }, { text: 'Your score 8/10' }, { text: 'Quiz complete!', heading: true }, { text: 'quiz complete!' }, { text: 'Home' }];
  assert.strictEqual(finishPhrases(lines, '')[0], 'Quiz complete!');
  assert.strictEqual(finishPhrases(lines, '').filter((t) => /quiz complete/i.test(t)).length, 1);
  assert.strictEqual(finishPhrases(lines, ' Great  "work" ')[0], 'Great work');
  assert.deepStrictEqual(finishPhrases([], ''), []);
});

test('an older hub that drops a goal is reported and does not erase it', async () => {
  const { cleanSettings } = await import('../extension/lib.js');
  const { syncSettings } = await import('../extension/background.js?oldhub' + Date.now());
  const settings = cleanSettings({ goals: [{ type: 'finish', url: 'quizlet.com', phrase: 'Quiz complete', count: 1 }] });
  const store = { settings };
  globalThis.chrome = fakeChrome(store);
  globalThis.fetch = async () => ({ json: async () => ({ ok: true, settings: { goals: [] } }) });
  await assert.rejects(syncSettings('https://hub/exec', 'k', settings, true), /hub is older/);
  assert.strictEqual(store.settingsSynced, undefined);
  assert.strictEqual(store.settings.goals.length, 1);
});

/** A tiny Chrome with windows and tabs, for the work tab buttons. */
function fakeTabs(store, layout) {
  const c = fakeChrome(store);
  let next = 100;
  const windows = new Map(Object.entries(layout).map(([id, urls]) => [Number(id), urls.map((url) => ({ id: next++, url, groupId: -1, pinned: false }))]));
  const find = (id) => [...windows.entries()].find(([, tabs]) => tabs.some((t) => t.id === id));
  const take = (id) => {
    const [w, tabs] = find(id);
    const [tab] = tabs.splice(tabs.findIndex((t) => t.id === id), 1);
    if (!tabs.length) windows.delete(w);
    return tab;
  };
  const view = ([id, tabs]) => ({ id, incognito: false, focused: id === 1, tabs: tabs.map((t, index) => ({ ...t, index, windowId: id })) });
  c.states = {};
  c.layout = () => Object.fromEntries([...windows].map(([id, tabs]) => [id, tabs.map((t) => t.url)]));
  c.windows = {
    getAll: async () => [...windows].map(view),
    create: async () => { const id = next++; windows.set(id, [{ id: next++, url: 'chrome://newtab/', groupId: -1 }]); return view([id, windows.get(id)]); },
    update: async (id, o) => { c.states[id] = o.state; },
  };
  c.tabs = {
    create: async ({ windowId = 1, url = 'chrome://newtab/' }) => { const t = { id: next++, url, groupId: -1 }; windows.get(windowId).push(t); return t; },
    get: async (id) => find(id)[1].find((t) => t.id === id),
    move: async (id, { windowId, index }) => { const t = take(id); const to = windows.get(windowId); to.splice(index < 0 ? to.length : index, 0, t); },
    remove: async (ids) => { [].concat(ids).forEach(take); },
    update: async () => {},
  };
  return c;
}

const WORK_LAYOUT = { 1: ['https://docs.google.com/a', 'https://www.youtube.com/', 'https://github.com/x'], 2: ['https://www.figma.com/a'] };

test('hiding work tabs moves them to a minimized window, and showing puts them back in order', async () => {
  const { hideWorkTabs, showWorkTabs } = await import('../extension/background.js?hide' + Date.now());
  const store = {};
  globalThis.chrome = fakeTabs(store, WORK_LAYOUT);
  assert.strictEqual(await hideWorkTabs(), 3);
  const home = store.hiddenTabs.windowId;
  assert.deepStrictEqual(chrome.layout()[home], ['https://docs.google.com/a', 'https://github.com/x', 'https://www.figma.com/a']);
  assert.deepStrictEqual(chrome.layout()[1], ['https://www.youtube.com/'], 'other tabs stay');
  assert.deepStrictEqual(chrome.layout()[2], ['chrome://newtab/'], 'a window that was all work stays open');
  assert.strictEqual(chrome.states[home], 'minimized');
  assert.strictEqual(await hideWorkTabs(), 0, 'already hidden');
  assert.strictEqual(await showWorkTabs(), 3);
  assert.deepStrictEqual(chrome.layout(), WORK_LAYOUT);
  assert.strictEqual(store.hiddenTabs, undefined);
});

test('closing work tabs keeps their addresses so they can be reopened', async () => {
  const { closeWorkTabs, reopenWorkTabs } = await import('../extension/background.js?close' + Date.now());
  const store = { settings: { notWorkSites: ['github.com'] } };
  globalThis.chrome = fakeTabs(store, WORK_LAYOUT);
  assert.strictEqual(await closeWorkTabs(), 2);
  assert.deepStrictEqual(chrome.layout(), { 1: ['https://www.youtube.com/', 'https://github.com/x'] }, 'your "never work" list is respected');
  assert.strictEqual(await closeWorkTabs(), 0);
  assert.strictEqual(store.closedTabs.tabs.length, 2, 'pressing it again with nothing to close keeps the list');
  assert.strictEqual(await reopenWorkTabs(), 2);
  assert.deepStrictEqual(chrome.layout()[1].slice(2), ['https://docs.google.com/a', 'https://www.figma.com/a']);

  globalThis.chrome = fakeTabs({}, { 1: ['https://docs.google.com/a'] });
  await closeWorkTabs();
  assert.strictEqual(Object.keys(chrome.layout()).length, 1, 'Chrome keeps a window');
});

test('job postings and applications count as work, on any company site', async () => {
  const { isJobUrl, isWorkUrl, cleanSettings } = await import('../extension/lib.js');
  for (const u of [
    'https://job-boards.greenhouse.io/acme/jobs/123/confirmation', 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/x',
    'https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/26011143',
    'https://careers.united.com/us/en/job/WHQ1', 'https://apply.careers.microsoft.com/careers/job/1', 'https://www.optimumcareers.com/job/x',
    'https://corningjobs.corning.com/job/x', 'https://www.tesla.com/careers/search/job/1', 'https://www.google.com/about/careers/applications/',
    'https://isnetworld.com/en/about/careers/jobs', 'https://www.linkedin.com/jobs/view/1',
  ]) assert.ok(isJobUrl(u), u);
  for (const u of [
    'https://www.reddit.com/r/jobs/', 'https://www.reddit.com/r/careers/', 'https://www.google.com/search?q=careers', 'https://en.wikipedia.org/wiki/Steve_Jobs',
    'https://www.linkedin.com/feed/', 'https://www.youtube.com/watch?v=careers', 'https://cloud.oraclecloud.com/', 'https://stevejobsarchive.com/', 'chrome://newtab/',
  ]) assert.ok(!isJobUrl(u), u);
  assert.ok(isWorkUrl('https://careers.united.com/x', cleanSettings({}), []));
  assert.ok(!isWorkUrl('https://careers.united.com/x', cleanSettings({ notWorkSites: ['united.com'] }), []), 'your "never work" list wins');
});

test('only applications that clearly went through count as submitted', async () => {
  const { isSubmittedUrl, submittedWords } = await import('../extension/lib.js');
  const yes = [
    ['https://tmobile.wd1.myworkdayjobs.com/en-US/External/jobTasks/completed/application'], ['https://job-boards.greenhouse.io/acme/jobs/123/confirmation?gh_src=x'],
    ['https://jobs.dayforcehcm.com/acme/CANDIDATEPORTAL/jobs/9/apply/success'], ['https://careers.micron.com/careers/apply/success'],
    ['https://tas-acme.taleo.net/careersection/careersection/candidateacquisition/flow.jsf', 'Thank You'],
  ];
  const no = [
    ['https://pnc.wd5.myworkdayjobs.com/en-US/External/job/Pittsburgh/Intern_R1/apply/applyManually', 'Create Account'], ['https://job-boards.greenhouse.io/acme/jobs/123'],
    ['https://jobs.dayforcehcm.com/acme/CANDIDATEPORTAL/jobs/9/apply'], ['https://tas-acme.taleo.net/careersection/careersection/candidateacquisition/flow.jsf', 'Review and Submit'],
    ['https://careers.ibm.com/careers/JobApplicationSummary?jobId=1'], ['https://jobs.ashbyhq.com/acme/1/application', 'Thank You'], ['https://example.com/apply/success'],
  ];
  for (const [u, t] of yes) assert.ok(isSubmittedUrl(u, t), u);
  for (const [u, t] of no) assert.ok(!isSubmittedUrl(u, t), u);
  assert.ok(submittedWords('https://www.linkedin.com/jobs/view/1'));
  assert.strictEqual(submittedWords('https://www.linkedin.com/feed/'), null, 'a post with those words is not an application');
});

test('closing submitted applications leaves unfinished and unreadable ones open', async () => {
  const { closeSubmittedTabs, reopenWorkTabs } = await import('../extension/background.js?sent' + Date.now());
  const store = {};
  const ashby = (n) => 'https://jobs.ashbyhq.com/acme/' + n + '/application';
  const sent = 'https://job-boards.greenhouse.io/acme/jobs/1/confirmation';
  globalThis.chrome = fakeTabs(store, { 1: [sent, ashby(1), ashby(2), ashby(3), 'https://docs.google.com/a', 'https://pnc.wd5.myworkdayjobs.com/x/job/1/apply'] });
  const all = await chrome.windows.getAll();
  chrome.scripting = {
    executeScript: async ({ target }) => {
      const url = all[0].tabs.find((t) => t.id === target.tabId).url;
      if (url === ashby(3)) throw new Error('Cannot access contents of the page');
      return [{ result: url === ashby(1) }];
    },
  };
  assert.deepStrictEqual(await closeSubmittedTabs(), { count: 2, left: 3 });
  assert.deepStrictEqual(chrome.layout()[1], [ashby(2), ashby(3), 'https://docs.google.com/a', 'https://pnc.wd5.myworkdayjobs.com/x/job/1/apply']);
  assert.deepStrictEqual(await closeSubmittedTabs(), { count: 0, left: 3 });
  assert.strictEqual(await reopenWorkTabs(), 2, 'nothing new closed, so the last list is still there');
});

test('every LinkedIn tab is hidden or closed, unless you blocked it or said it is never work', async () => {
  const { closeWorkTabs } = await import('../extension/background.js?linkedin' + Date.now());
  const { isWorkUrl, cleanSettings } = await import('../extension/lib.js');
  const layout = { 1: ['https://www.linkedin.com/in/someone', 'https://www.linkedin.com/messaging/', 'https://www.youtube.com/'] };
  globalThis.chrome = fakeTabs({}, layout);
  assert.strictEqual(await closeWorkTabs(), 2);
  globalThis.chrome = fakeTabs({ settings: { notWorkSites: ['linkedin.com'] } }, layout);
  assert.strictEqual(await closeWorkTabs(), 0);
  globalThis.chrome = fakeTabs({ sites: ['linkedin.com'] }, layout);
  assert.strictEqual(await closeWorkTabs(), 0);
  assert.ok(!isWorkUrl('https://www.linkedin.com/feed/', cleanSettings({}), []), 'the feed is not work time');
});

import { cleanLayout } from '../extension/lib.js';

test('A saved settings layout never loses or repeats a window', () => {
  const usual = [['a', 'b'], ['c'], ['d']];
  assert.deepStrictEqual(cleanLayout(undefined, usual), usual);
  assert.deepStrictEqual(cleanLayout('junk', usual), usual);
  assert.deepStrictEqual(cleanLayout([['c', 'a'], [], ['d', 'b']], usual), [['c', 'a'], [], ['d', 'b']]);
  assert.deepStrictEqual(cleanLayout([['a', 'a', 'gone'], ['a', null], 7], usual), [['a', 'b'], ['c'], ['d']]);
  assert.deepStrictEqual(cleanLayout([['d']], usual), [['d', 'a', 'b'], ['c'], []]);
});
