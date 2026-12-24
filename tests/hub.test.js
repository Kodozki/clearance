// Runs the Apps Script hub and school code in Node with fake Google services.
// node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HOUR = 3600 * 1000;

function makeEnv(opts) {
  opts = opts || {};
  // One student's settings, as the extension's settings page would save them.
  const settings = Object.assign({
    canvasUrl: 'https://canvas.ucsd.edu',
    schoolDomain: 'ucsd.edu',
    ignoreSenders: ['mail.ucsd.edu', 'adminrec@ucsd.edu'],
    // Most tests are about Canvas and mail, so the quota starts out off
    // unless a test asks for it.
    dailyApplications: opts.quota ? 3 : 0,
    linkedin: true,
  }, opts.settings || {});
  const store = Object.assign({ CANVAS_TOKEN: 'tok', API_KEY: 'secret', SETTINGS: JSON.stringify(settings) }, opts.props || {});
  const fetches = [];
  const now = Date.now();
  const iso = (ms) => new Date(now + ms).toISOString();

  const canvas = opts.canvas || {
    courses: [
      { id: 1, course_code: 'COGS014B_FA26_001', name: 'Intro Stats' },
      { id: 2, course_code: 'SIO015_FA26_001', name: 'Natural Disasters' },
    ],
    planner: [
      // still to do, due in 20h
      { plannable_type: 'assignment', course_id: 1, plannable: { title: 'HW 6' }, plannable_date: iso(20 * HOUR), html_url: '/courses/1/assignments/6', submissions: { submitted: false } },
      // already submitted
      { plannable_type: 'assignment', course_id: 1, plannable: { title: 'HW 5' }, plannable_date: iso(5 * HOUR), html_url: '/x', submissions: { submitted: true } },
      // marked done in the planner
      { plannable_type: 'quiz', course_id: 2, plannable: { title: 'Quiz 3' }, plannable_date: iso(30 * HOUR), html_url: '/y', planner_override: { marked_complete: true }, submissions: { submitted: false } },
      // not a due item type
      { plannable_type: 'calendar_event', course_id: 2, plannable: { title: 'Lecture' }, plannable_date: iso(2 * HOUR), html_url: '/z' },
      // due sooner, so it should sort first
      { plannable_type: 'quiz', course_id: 2, plannable: { title: 'Reading Quiz' }, plannable_date: iso(3 * HOUR), html_url: '/courses/2/quizzes/1', submissions: { submitted: false } },
    ],
    announcements: [
      { title: 'Midterm room change', context_code: 'course_2', read_state: 'unread', posted_at: iso(-HOUR), html_url: '/courses/2/discussion_topics/9' },
      { title: 'Old news', context_code: 'course_1', read_state: 'read', posted_at: iso(-HOUR), html_url: '/w' },
    ],
  };

  const gmail = opts.gmail || [
    { id: 'm1', threadId: 't1', subject: 'Office hours moved', from: '"Prof Lai" <lai@ucsd.edu>' },
    { id: 'm2', threadId: 't1', subject: 'Re: Office hours moved', from: 'lai@ucsd.edu' },
  ];

  const triggers = [];
  const applied = opts.applied || [];
  const queries = [];
  const mailQueries = [];

  function response(code, body, headers) {
    return {
      getResponseCode: () => code,
      getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)),
      getHeaders: () => headers || {},
    };
  }

  const ctx = {
    console,
    Logger: { log: () => {} },
    Utilities: {
      getUuid: () => '1111-2222-3333',
      // Pacific time, standard offset, which is all the tests need.
      formatDate: (d, tz, fmt) => {
        const p = new Date(d.getTime() - 8 * HOUR).toISOString();
        if (fmt === 'yyyy-MM-dd') return p.slice(0, 10);
        if (fmt === 'HH:mm') return p.slice(11, 16);
        return p.slice(0, 10) + 'T00:00:00-08:00';
      },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in store ? store[k] : null),
        setProperty: (k, v) => {
          if (v.length > 9000) throw new Error('property too big: ' + k + ' ' + v.length);
          store[k] = v;
        },
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: (m) => ({ create: () => triggers.push({ getHandlerFunction: () => fn, minutes: m }) }) }) }),
    },
    ContentService: {
      MimeType: { JSON: 'json', TEXT: 'text' },
      createTextOutput: (text) => ({ text, mime: null, setMimeType(m) { this.mime = m; return this; } }),
    },
    UrlFetchApp: {
      fetch: (url, o) => {
        fetches.push({ url, o });
        if (opts.fetch) return opts.fetch(url, o, response);
        if (opts.canvasDown && url.includes('instructure') === false && url.includes('canvas')) return response(500, 'down');
        if (url.includes('/api/v1/courses')) return response(200, canvas.courses);
        if (url.includes('/api/v1/planner/items')) return response(200, canvas.planner);
        if (url.includes('/api/v1/announcements')) return response(200, canvas.announcements);
        return response(404, 'nope');
      },
    },
    Drive: {
      Files: {
        get: (id, o) => {
          if (opts.driveError) throw new Error(opts.driveError);
          if (!/lastModifyingUser\(me\)/.test(o.fields)) throw new Error('asks for who changed it');
          const f = (opts.drive || {})[id];
          if (!f) throw new Error('File not found: ' + id);
          return f;
        },
      },
    },
    Tasks: {
      Tasklists: {
        list: () => {
          if (opts.tasksError) throw new Error(opts.tasksError);
          return { items: (opts.tasks || []).map((l) => ({ id: l.id, title: l.title })) };
        },
      },
      Tasks: {
        list: (id, o) => {
          if (o.showCompleted !== false) throw new Error('should hide completed tasks');
          return { items: (opts.tasks || []).find((l) => l.id === id).items };
        },
      },
    },
    Gmail: {
      Users: {
        getProfile: () => ({ emailAddress: 'me@example.com' }),
        Threads: {
          get: (user, id) => {
            if (opts.threadsError) throw new Error(opts.threadsError);
            return { messages: opts.threads[id].map((m) => ({
              labelIds: m.labels, internalDate: String(now),
              payload: { headers: [{ name: 'Subject', value: m.subject }, { name: 'From', value: m.from }] },
            })) };
          },
        },
        Messages: {
          list: (user, o) => {
            if (opts.goalMail && /^in:sent -to:me|order confirmed/.test(o.q)) {
              if (opts.goalMail.error) throw new Error(opts.goalMail.error);
              queries.push(o.q);
              return { messages: /^in:sent/.test(o.q) ? opts.goalMail.sent : opts.goalMail.got };
            }
            if (/^in:sent to:/.test(o.q)) return (opts.wroteTo || []).includes(o.q.slice(11)) ? { messages: [{ id: 's', threadId: 's' }] } : {};
            if (/-from:me /.test(o.q)) {
              queries.push(o.q);
              return { messages: Object.keys(opts.threads || {}).map((id) => ({ id: id + '-m', threadId: id })) };
            }
            if (!/thanks for applying/.test(o.q)) mailQueries.push(o.q);
            const src = o && /thanks for applying/.test(o.q) ? applied : gmail;
            if (src === applied) queries.push(o.q);
            // Past days (searches with a "before:") only see opts.appliedPast.
            if (src === applied && / before:/.test(o.q)) return { messages: (opts.appliedPast || []).map((m) => ({ id: m.id, threadId: m.threadId })) };
            return { messages: src.map((m) => ({ id: m.id, threadId: m.threadId })) };
          },
          get: (user, id) => {
            const m = gmail.concat(applied, opts.appliedPast || []).find((x) => x.id === id);
            return { internalDate: String(now), payload: { headers: [{ name: 'Subject', value: m.subject }, { name: 'From', value: m.from }] } };
          },
        },
      },
    },
  };
  vm.createContext(ctx);
  const file = opts.file || 'backend/hub/Code.gs';
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  // LinkedIn starts out answered unless a test asks otherwise.
  if (!opts.noLinkedin && !('LINKEDIN_REPORT' in store)) store.LINKEDIN_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  return { ctx, store, fetches, run, now, queries, mailQueries, triggers };
}

test('refresh blocks on outstanding Canvas work, unread announcements and UCSD mail', () => {
  const env = makeEnv();
  env.run('CONFIG.countAnnouncements = true');
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, true);
  const due = s.items.filter((i) => i.kind === 'due');
  assert.deepStrictEqual(due.map((i) => i.title), ['Reading Quiz', 'HW 6'], 'submitted, marked-done and non-due items are skipped, soonest first');
  assert.strictEqual(due[1].course, 'COGS 14B');
  assert.strictEqual(due[1].url, 'https://canvas.ucsd.edu/courses/1/assignments/6');
  const ann = s.items.filter((i) => i.kind === 'announcement');
  assert.deepStrictEqual(ann.map((i) => i.title), ['Midterm room change']);
  const mail = s.items.filter((i) => i.kind === 'email');
  assert.strictEqual(mail.length, 1, 'two messages in one thread count once');
  assert.strictEqual(mail[0].from, 'Prof Lai');
  assert.strictEqual(mail[0].url, 'https://mail.google.com/mail/?authuser=me%40example.com#all/t1', 'opens in the right Gmail account');
  assert.deepStrictEqual(s.counts, { due: 2, announcements: 1, email: 1, quota: 0, linkedin: 0, tasks: 0, projects: 0, replies: 0, goals: 0 });
  // the Canvas token goes in a header, never the URL
  for (const f of env.fetches) {
    assert.ok(!f.url.includes('tok'), 'token not in URL');
    assert.strictEqual(f.o.headers.Authorization, 'Bearer tok');
  }
  const ann_url = env.fetches.find((f) => f.url.includes('announcements')).url;
  assert.ok(ann_url.includes('context_codes%5B%5D=course_1') && ann_url.includes('context_codes%5B%5D=course_2'));
});

test('clear when everything is done', () => {
  const env = makeEnv({ canvas: { courses: [{ id: 1, course_code: 'X' }], planner: [], announcements: [] }, gmail: [] });
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, false);
  assert.deepStrictEqual(s.errors, []);
  const out = env.run('doGet({ parameter: { key: "secret", format: "text" } })');
  assert.match(out.text, /^Clear:/);
});

test('a Canvas outage keeps the last known Canvas items instead of unblocking', () => {
  const env = makeEnv();
  env.run('refresh()');
  const env2 = makeEnv({ fetch: (url, o, r) => r(503, 'down'), props: { CANVAS_REPORT: env.store.CANVAS_REPORT, PERSONAL_REPORT: env.store.PERSONAL_REPORT } });
  const s = env2.run('refresh()');
  assert.strictEqual(s.items.filter((i) => i.kind === 'due').length, 2);
  assert.ok(s.errors.some((e) => e.startsWith('canvas-due: Canvas returned 503')));
  assert.strictEqual(s.blocked, true);
});

test('a bad Canvas token gives a clear error', () => {
  const env = makeEnv({ fetch: (url, o, r) => r(401, 'no'), gmail: [] });
  const s = env.run('refresh()');
  assert.ok(s.errors.some((e) => e.includes('Make a new one')));
});

test('Canvas pagination follows the next link', () => {
  let calls = 0;
  const env = makeEnv({
    gmail: [],
    fetch: (url, o, r) => {
      if (url.includes('/courses')) {
        calls++;
        if (url.includes('page=2')) return r(200, [{ id: 2, course_code: 'B' }]);
        return r(200, [{ id: 1, course_code: 'A' }], { Link: '<https://canvas.ucsd.edu/api/v1/courses?page=1>; rel="current",<https://canvas.ucsd.edu/api/v1/courses?page=2>; rel="next"' });
      }
      return r(200, []);
    },
  });
  const names = env.run('getCourses_()');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(names)), { course_1: 'A', course_2: 'B' });
  assert.strictEqual(calls, 2);
});

test('doGet rejects a missing or wrong key', () => {
  const env = makeEnv();
  for (const p of ['{}', '{ key: "nope" }', '{ key: "" }']) {
    const out = env.run('doGet({ parameter: ' + p + ' })');
    assert.deepStrictEqual(JSON.parse(out.text), { error: 'unauthorized' });
  }
  const env2 = makeEnv({ props: { API_KEY: null } });
  delete env2.store.API_KEY;
  const out = env2.run('doGet({ parameter: { key: "null" } })');
  assert.deepStrictEqual(JSON.parse(out.text), { error: 'unauthorized' }, 'no key set means nobody gets in');
});

test('doGet serves cached status and only refreshes when asked', () => {
  const env = makeEnv();
  const first = JSON.parse(env.run('doGet({ parameter: { key: "secret" } })').text);
  assert.strictEqual(first.blocked, true);
  const n = env.fetches.length;
  env.run('doGet({ parameter: { key: "secret" } })');
  assert.strictEqual(env.fetches.length, n, 'no new Canvas calls without refresh=1');
  env.run('doGet({ parameter: { key: "secret", refresh: "1" } })');
  assert.strictEqual(env.fetches.length, n, 'refresh=1 within a minute is ignored');
  const st = JSON.parse(env.store.PERSONAL_REPORT);
  st.checkedAt = new Date(Date.now() - 5 * 60000).toISOString();
  env.store.PERSONAL_REPORT = JSON.stringify(st);
  env.run('doGet({ parameter: { key: "secret", refresh: "1" } })');
  assert.ok(env.fetches.length > n, 'refresh=1 after a minute re-checks');
});

test('text format reads well for the iPhone notification', () => {
  const env = makeEnv();
  env.run('CONFIG.countAnnouncements = true');
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  const out = env.run('doGet({ parameter: { key: "secret", format: "text" } })');
  assert.strictEqual(out.mime, 'text');
  assert.match(out.text, /^Blocked: SIO 15 Reading Quiz due in 3h\. COGS 14B HW 6 due in 20h\. New SIO 15 announcement: Midterm room change\. Plus 1 more\.$/);
});

test('school report via doPost is checked, cleaned and merged right away', () => {
  const env = makeEnv({ canvas: { courses: [], planner: [], announcements: [] }, gmail: [] });
  env.run('refresh()');
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, false);
  assert.ok(!JSON.parse(env.store.STATUS).errors.some((e) => e.startsWith('school inbox')), 'the school script is optional');

  const bad = env.run('doPost({ postData: { contents: JSON.stringify({ key: "wrong", items: [{ title: "x" }] }) } })');
  assert.deepStrictEqual(JSON.parse(bad.text), { error: 'unauthorized' });
  const junk = env.run('doPost({ postData: { contents: "not json" } })');
  assert.deepStrictEqual(JSON.parse(junk.text), { error: 'bad json' });

  const body = { key: 'secret', items: [{ title: 'TA: section moved', from: 'TA Kim', at: 'now', url: 'javascript:alert(1)' }] };
  const ok = env.run('doPost({ postData: { contents: ' + JSON.stringify(JSON.stringify(body)) + ' } })');
  assert.deepStrictEqual(JSON.parse(ok.text), { ok: true, received: 1 });
  const s = JSON.parse(env.store.STATUS);
  assert.strictEqual(s.blocked, true);
  assert.strictEqual(s.items[0].source, 'gmail-school');
  assert.strictEqual(s.items[0].url, '', 'non-Gmail links are dropped');
  assert.ok(!s.errors.some((e) => e.startsWith('school inbox')));

  // links from an older school script are turned into ones Gmail opens
  const oldLink = { key: 'secret', items: [{ title: 'Hi', url: 'https://mail.google.com/mail/u/me@school.edu/#inbox/1a2b' }] };
  env.run('doPost({ postData: { contents: ' + JSON.stringify(JSON.stringify(oldLink)) + ' } })');
  assert.strictEqual(JSON.parse(env.store.STATUS).items[0].url, 'https://mail.google.com/mail/?authuser=me%40school.edu#all/1a2b');

  // reading the email clears it on the next report
  const empty = { key: 'secret', items: [] };
  env.run('doPost({ postData: { contents: ' + JSON.stringify(JSON.stringify(empty)) + ' } })');
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, false);
});

test('stale school report is flagged', () => {
  const env = makeEnv({ canvas: { courses: [], planner: [], announcements: [] }, gmail: [] });
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date(Date.now() - 3 * HOUR).toISOString() });
  const s = env.run('refresh()');
  assert.ok(s.errors.some((e) => /school inbox: last report was 180 min ago/.test(e)));
});

test('status stays under the 9 KB property limit with long titles', () => {
  const long = 'x'.repeat(5000);
  const planner = Array.from({ length: 30 }, (_, i) => ({ plannable_type: 'assignment', course_id: 1, plannable: { title: long + i }, plannable_date: new Date(Date.now() + HOUR).toISOString(), html_url: '/a' }));
  const env = makeEnv({ canvas: { courses: [{ id: 1, course_code: 'C' }], planner, announcements: [] }, gmail: [] });
  // the fake setProperty throws past 9000 chars, so passing means it fit
  assert.doesNotThrow(() => env.run('refresh()'));
});

test('setup makes an API key and a timer', () => {
  const env = makeEnv({ props: {} });
  delete env.store.API_KEY;
  env.run('setup()');
  assert.strictEqual(env.store.API_KEY, '111122223333');
});

test('school script reports to the hub and fails loudly if the hub refuses', () => {
  const posted = [];
  const env = makeEnv({
    file: 'backend/school/Code.gs',
    props: { HUB_URL: 'https://script.google.com/macros/s/abc/exec', API_KEY: 'secret' },
    fetch: (url, o, r) => {
      posted.push({ url, o });
      if (url.includes('settings=1')) return r(200, { settings: { schoolDomain: 'ucsd.edu', ignoreSenders: ['adminrec@ucsd.edu'] } });
      return r(200, { ok: true, received: 1 });
    },
  });
  const reply = env.run('report()');
  assert.strictEqual(reply.ok, true);
  assert.strictEqual(posted[0].url, 'https://script.google.com/macros/s/abc/exec?settings=1&key=secret', 'asks the hub for settings first');
  assert.match(env.mailQueries[0], /from:ucsd\.edu .*-from:adminrec@ucsd\.edu$/, 'searches with the hub settings');
  assert.strictEqual(posted[1].o.method, 'post');
  const sent = JSON.parse(posted[1].o.payload);
  assert.strictEqual(sent.key, 'secret');
  assert.strictEqual(sent.items[0].url, 'https://mail.google.com/mail/?authuser=me%40example.com#all/t1');

  const env2 = makeEnv({
    file: 'backend/school/Code.gs',
    props: { HUB_URL: 'https://x/exec', API_KEY: 'k' },
    fetch: (url, o, r) => r(200, url.includes('settings=1') ? { settings: {} } : { error: 'unauthorized' }),
  });
  assert.throws(() => env2.run('report()'), /Hub did not accept/);

  const env3 = makeEnv({
    file: 'backend/school/Code.gs',
    props: { HUB_URL: 'https://x/exec', API_KEY: 'k' },
    fetch: (url, o, r) => r(200, { error: 'unauthorized' }),
  });
  assert.throws(() => env3.run('report()'), /Could not read settings/);
});

function post(env, body) {
  return JSON.parse(env.run('doPost({ postData: { contents: ' + JSON.stringify(JSON.stringify(body)) + ' } })').text);
}

test('without a Canvas token, Canvas comes from the Chrome extension report', () => {
  const env = makeEnv({ props: { CANVAS_TOKEN: undefined }, gmail: [] });
  env.run('CONFIG.countAnnouncements = true');
  delete env.store.CANVAS_TOKEN;
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  let s = env.run('refresh()');
  assert.strictEqual(env.fetches.length, 0, 'hub never calls Canvas itself');
  assert.ok(s.errors.some((e) => e.startsWith('canvas: no report yet')));

  const soon = new Date(Date.now() + 5 * HOUR).toISOString();
  const past = new Date(Date.now() - HOUR).toISOString();
  const reply = post(env, {
    key: 'secret',
    source: 'canvas',
    items: [
      { kind: 'due', title: 'HW 7', course: 'COGS 108', at: soon, url: 'https://canvas.ucsd.edu/courses/1/assignments/7' },
      { kind: 'due', title: 'Old', course: 'X', at: past, url: 'https://canvas.ucsd.edu/a' },
      { kind: 'announcement', title: 'Room change', course: 'SIO 15', at: past, url: 'https://evil.example/' },
      { kind: 'email', title: 'should be ignored' },
    ],
  });
  assert.deepStrictEqual(reply, { ok: true, received: 3 });
  s = JSON.parse(env.store.STATUS);
  assert.strictEqual(s.blocked, true);
  assert.deepStrictEqual(s.items.map((i) => i.title), ['HW 7', 'Room change'], 'past-due work dropped');
  assert.strictEqual(s.items[1].url, '', 'non-Canvas links dropped');
  assert.deepStrictEqual(s.errors, []);

  // submitting the work clears it on the next report
  post(env, { key: 'secret', source: 'canvas', items: [] });
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, false);
});

test('a Canvas report from Chrome is ignored when the hub has its own token', () => {
  const env = makeEnv();
  assert.strictEqual(post(env, { key: 'secret', source: 'canvas', items: [{ kind: 'due', title: 'x' }] }).ignored, 'hub checks Canvas itself');
  assert.strictEqual(env.store.CANVAS_REPORT, undefined);
});

test('a stale Canvas report is flagged but still counts', () => {
  const env = makeEnv({ gmail: [] });
  env.run('CONFIG.countAnnouncements = true');
  delete env.store.CANVAS_TOKEN;
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  env.store.CANVAS_REPORT = JSON.stringify({
    items: [{ source: 'canvas-announcements', kind: 'announcement', title: 'A', at: '' }],
    reportedAt: new Date(Date.now() - 5 * HOUR).toISOString(),
  });
  const s = env.run('refresh()');
  assert.strictEqual(s.blocked, true);
  assert.ok(s.errors.some((e) => e === 'canvas: last report from Chrome was 300 min ago'));
});

test('long lists are trimmed but the count and text stay right', () => {
  const env = makeEnv({ gmail: [] });
  delete env.store.CANVAS_TOKEN;
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  const at = new Date(Date.now() + 2 * HOUR).toISOString();
  const items = Array.from({ length: 25 }, (_, i) => ({ kind: 'due', title: 'T' + i, course: 'C', at, url: '' }));
  post(env, { key: 'secret', source: 'canvas', items });
  post(env, { key: 'secret', items: Array.from({ length: 15 }, (_, i) => ({ title: 'E' + i, from: 'TA' })) });
  const s = JSON.parse(env.store.STATUS);
  assert.strictEqual(s.items.length, 25);
  assert.strictEqual(s.total, 40);
  const out = env.run('doGet({ parameter: { key: "secret", format: "text" } })');
  assert.match(out.text, /Plus 37 more\.$/);
});

test('course codes are shortened', () => {
  const env = makeEnv();
  assert.strictEqual(env.run('prettyCourse_("COGS001_FA26_001")'), 'COGS 1');
  assert.strictEqual(env.run('prettyCourse_("COGS014B_FA26_001")'), 'COGS 14B');
  assert.strictEqual(env.run('prettyCourse_("SIO015_FA26_001")'), 'SIO 15');
  assert.strictEqual(env.run('prettyCourse_("SHAPE Student Training - UCSD")'), 'SHAPE Student Training - UCSD');
});

test('mass-mail senders are filtered out of the Gmail search in both scripts', () => {
  const s = '({ schoolDomain: "ucsd.edu", ignoreSenders: ["mail.ucsd.edu", "adminrec@ucsd.edu"] })';
  for (const file of ['backend/hub/Code.gs', 'backend/school/Code.gs']) {
    const env = makeEnv({ file, props: { HUB_URL: 'x', API_KEY: 'k' } });
    assert.strictEqual(
      env.run('emailQuery_(' + s + ')'),
      'is:unread in:inbox newer_than:3d from:ucsd.edu -category:promotions -category:social ' +
        '-from:noreply -from:no-reply -from:donotreply -from:do-not-reply -from:mail.ucsd.edu -from:adminrec@ucsd.edu',
      file,
    );
  }
  const hub = makeEnv();
  assert.strictEqual(hub.run('emailQuery_({ schoolDomain: "", ignoreSenders: [] })'), null, 'no school domain, no school mail check in the hub');
});

test('by default unread announcements do not block, but due work does', () => {
  const env = makeEnv({ gmail: [] });
  delete env.store.CANVAS_TOKEN;
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  post(env, { key: 'secret', source: 'canvas', items: [{ kind: 'announcement', title: 'Final grades are in!', course: 'COGS 109', at: '', url: '' }] });
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, false);
  const at = new Date(Date.now() + 2 * HOUR).toISOString();
  post(env, { key: 'secret', source: 'canvas', items: [{ kind: 'due', title: 'HW', course: 'C', at, url: '' }] });
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, true);

  // with a token, the hub does not even ask Canvas for announcements
  const env2 = makeEnv({ gmail: [] });
  env2.run('refresh()');
  assert.ok(!env2.fetches.some((f) => f.url.includes('/announcements')));
});

test('blocks until 3 applications are confirmed today, counting a repeated email once', () => {
  const thanks = (id, from, subject) => ({ id, threadId: id, from, subject });
  const env = makeEnv({ quota: true, gmail: [], props: { CANVAS_TOKEN: undefined }, applied: [
    thanks('a1', 'careers@cloudco.example', 'We received your application'),
    thanks('a2', 'jobs@acme-robotics.example', 'Thank you for your application with Acme Robotics!'),
    thanks('a3', 'jobs@acme-robotics.example', 'Thank you for your application with Acme Robotics!'),
  ] });
  let s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, true);
  const today = env.run('dayKey_(new Date(Date.now() - 7 * 24 * 3600 * 1000))');
  assert.deepStrictEqual(s.applied, { count: 2, goal: 3, total: 2, since: today }, 'nothing in the past week, so the total is today only');
  const q = s.items.find((i) => i.kind === 'quota');
  assert.strictEqual(q.title, 'Send 1 more application today');
  assert.strictEqual(q.detail, '2 of 3 done');
  assert.match(env.run('toText_(JSON.parse(PropertiesService.getScriptProperties().getProperty("STATUS")), new Date())'), /Send 1 more application today \(2 of 3 done\)/);
  assert.match(env.queries[0], /after:\d{10}$/, 'only counts mail since midnight');
  assert.match(env.queries[0], /-unfortunately/, 'rejections do not count');

  env.ctx.Gmail.Users.Messages.list = ((orig) => (u, o) => {
    const r = orig(u, o);
    if (/thanks for applying/.test(o.q)) r.messages.push({ id: 'a1b', threadId: 'a1b' });
    return r;
  })(env.ctx.Gmail.Users.Messages.list);
  const get = env.ctx.Gmail.Users.Messages.get;
  env.ctx.Gmail.Users.Messages.get = (u, id, o) => id === 'a1b'
    ? { internalDate: '0', payload: { headers: [{ name: 'Subject', value: 'Thanks for applying to Pinecone Labs' }, { name: 'From', value: 'noreply@workable.com' }] } }
    : get(u, id, o);
  s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, false);
  assert.deepStrictEqual(s.applied, { count: 3, goal: 3, total: 3, since: today }, 'the total follows today as it grows');
});

test('yesterday\'s applications do not count today, and a Gmail error keeps today\'s count', () => {
  const env = makeEnv({ quota: true, gmail: [], props: { CANVAS_TOKEN: undefined } });
  env.store.PERSONAL_REPORT = JSON.stringify({ items: [], applied: { day: '2000-01-01', count: 5 }, errors: [] });
  env.run('compose_(PropertiesService.getScriptProperties(), new Date())');
  assert.strictEqual(JSON.parse(env.store.STATUS).applied.count, 0);

  const today = env.run('dayKey_(new Date())');
  env.store.PERSONAL_REPORT = JSON.stringify({ items: [], applied: { day: today, count: 3 }, errors: [] });
  env.ctx.Gmail.Users.Messages.list = (u, o) => { if (/thanks for applying/.test(o.q)) throw new Error('quota hit'); return { messages: [] }; };
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, false);
  assert.ok(s.errors.some((e) => /applications: quota hit/.test(e)));
});

test('LinkedIn reports from the extension block until answered, with safe links only', () => {
  const env = makeEnv({ gmail: [], noLinkedin: true, props: { CANVAS_TOKEN: undefined } });
  let s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.ok(s.errors.some((e) => /linkedin: no report yet/.test(e)));
  const post = (body) => JSON.parse(env.ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  assert.deepStrictEqual(post({ key: 'secret', source: 'linkedin', items: [
    { title: 'Dana is waiting for your reply', from: 'Dana Lee', at: '2026-12-18T22:44:11Z', url: 'https://www.linkedin.com/messaging/thread/abc/' },
    { title: 'Bad link', from: 'X', url: 'javascript:alert(1)' },
  ] }), { ok: true, received: 2 });
  s = JSON.parse(env.store.STATUS);
  assert.strictEqual(s.blocked, true);
  assert.strictEqual(s.counts.linkedin, 2);
  assert.strictEqual(s.items[0].url, 'https://www.linkedin.com/messaging/thread/abc/');
  assert.strictEqual(s.items[1].url, '');
  assert.match(env.run('toText_(JSON.parse(PropertiesService.getScriptProperties().getProperty("STATUS")), new Date())'), /Reply to Dana Lee on LinkedIn/);
  post({ key: 'secret', source: 'linkedin', items: [] });
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, false);
});

test('settings from the extension are checked, saved and used', () => {
  const env = makeEnv({ gmail: [], props: { CANVAS_TOKEN: undefined } });
  delete env.store.SETTINGS;
  const reply = post(env, { key: 'secret', source: 'settings', settings: {
    canvasUrl: 'https://canvas.example.edu/', schoolDomain: '@Example.edu', ignoreSenders: ['news@example.edu', 'bad sender!'],
    dailyApplications: 2, linkedin: false, tasks: false, timeZone: 'America/New_York', freeAfter: '', freeUntil: '06:00', projects: [], githubUser: '', workMinutes: 0, workSites: [], notWorkSites: [], goals: [],
  } });
  assert.deepStrictEqual(reply, { ok: true, settings: {
    canvasUrl: 'https://canvas.example.edu', schoolDomain: 'example.edu', ignoreSenders: ['news@example.edu'],
    dailyApplications: 2, linkedin: false, tasks: false, replies: false, timeZone: 'America/New_York', freeAfter: '', freeUntil: '06:00', projects: [], githubUser: '', workMinutes: 0, workSites: [], notWorkSites: [], goals: [],
  } });
  const got = JSON.parse(env.run('doGet({ parameter: { key: "secret", settings: "1" } })').text);
  assert.strictEqual(got.settings.schoolDomain, 'example.edu', 'the school script can read them');
  assert.deepStrictEqual(JSON.parse(env.run('doGet({ parameter: { settings: "1" } })').text), { error: 'unauthorized' });

  // a bad value falls back to the default instead of breaking the hub
  const bad = post(env, { key: 'secret', source: 'settings', settings: { canvasUrl: 'javascript:alert(1)', dailyApplications: 500, timeZone: '../../x', linkedin: 'yes' } });
  assert.deepStrictEqual(bad.settings, { canvasUrl: '', schoolDomain: '', ignoreSenders: [], dailyApplications: 0, linkedin: false, tasks: false, replies: false, timeZone: 'America/Los_Angeles', freeAfter: '', freeUntil: '06:00', projects: [], githubUser: '', workMinutes: 0, workSites: [], notWorkSites: [], goals: [] });

  // Canvas links must be on your own Canvas
  post(env, { key: 'secret', source: 'settings', settings: { canvasUrl: 'https://canvas.example.edu' } });
  const at = new Date(Date.now() + 2 * HOUR).toISOString();
  post(env, { key: 'secret', source: 'canvas', items: [
    { kind: 'due', title: 'Mine', at, url: 'https://canvas.example.edu/courses/1' },
    { kind: 'due', title: 'Other', at, url: 'https://canvas.ucsd.edu/courses/1' },
  ] });
  const s = JSON.parse(env.store.STATUS);
  assert.deepStrictEqual(s.items.map((i) => i.url), ['https://canvas.example.edu/courses/1', '']);
});

test('a fresh hub with no settings yet checks nothing and gives no errors', () => {
  const env = makeEnv({ noLinkedin: true });
  delete env.store.SETTINGS;
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, false);
  assert.deepStrictEqual(s.errors, []);
  assert.strictEqual(env.fetches.length, 0, 'no Canvas address, so no Canvas calls');
  assert.deepStrictEqual(env.mailQueries.concat(env.queries), [], 'no school domain or goal, so no mail searches');
  assert.deepStrictEqual(s.applied, { count: 0, goal: 0 });
});

test('turning LinkedIn off ignores LinkedIn reports', () => {
  const env = makeEnv({ gmail: [], noLinkedin: true, props: { CANVAS_TOKEN: undefined }, settings: { linkedin: false, canvasUrl: '' } });
  post(env, { key: 'secret', source: 'linkedin', items: [{ title: 'Sam is waiting for your reply', from: 'Sam' }] });
  const s = JSON.parse(env.store.STATUS);
  assert.strictEqual(s.blocked, false);
  assert.deepStrictEqual(s.errors, []);
});

test('after the free time nothing blocks, but the list stays', () => {
  // Half the day is free, whichever half it is now.
  const am = new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' }) < '12:00';
  const [freeAfter, freeUntil] = am ? ['00:00', '12:00'] : ['12:00', '00:00'];
  const env = makeEnv({ settings: { freeAfter, freeUntil, timeZone: 'America/Los_Angeles' } });
  env.run('CONFIG.countAnnouncements = true');
  env.store.SCHOOL_REPORT = JSON.stringify({ items: [], reportedAt: new Date().toISOString() });
  const s = JSON.parse(env.run('doGet({ parameter: { key: "secret" } })').text);
  assert.strictEqual(s.blocked, false);
  assert.strictEqual(s.freeAfter, freeAfter);
  assert.strictEqual(s.freeUntil, freeUntil);
  assert.ok(s.items.length > 0, 'the list is still there to look at');
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, true, 'the saved status is unchanged, so midnight blocks again');
  const out = env.run('doGet({ parameter: { key: "secret", format: "text" } })');
  assert.strictEqual(out.text, 'Clear: free time after 12 ' + (am ? 'AM' : 'PM') + '. Go ahead.');
  assert.strictEqual(env.run('clockLabel_("22:00")'), '10 PM');
  assert.strictEqual(env.run('clockLabel_("21:30")'), '9:30 PM');
  const bad = post(env, { key: 'secret', source: 'settings', settings: { freeAfter: '25:00' } });
  assert.strictEqual(bad.settings.freeAfter, '');
});

test('streak: a clear day adds one, a missed day starts over, a blocked day changes nothing', () => {
  const env = makeEnv({ gmail: [], noLinkedin: true, props: { CANVAS_TOKEN: undefined }, settings: { canvasUrl: '', linkedin: false } });
  const today = env.run('dayKey_(new Date(), settings_())');
  const yesterday = env.run('prevDay_("' + today + '")');
  const clear = () => post(env, { key: 'secret', items: [] });
  const streak = () => JSON.parse(env.store.STREAK);

  clear();
  assert.deepStrictEqual(streak(), { current: 1, best: 1, lastDay: today }, 'first clear day starts a streak');
  clear();
  assert.strictEqual(streak().current, 1, 'clearing again the same day counts once');

  env.store.STREAK = JSON.stringify({ current: 4, best: 4, lastDay: yesterday });
  clear();
  assert.deepStrictEqual(streak(), { current: 5, best: 5, lastDay: today }, 'cleared yesterday too, so it grows');
  const text = env.run('doGet({ parameter: { key: "secret", format: "text" } })').text;
  assert.strictEqual(text, "Clear: you're caught up. Go ahead. Streak: 5 days.");

  env.store.STREAK = JSON.stringify({ current: 7, best: 9, lastDay: '2020-01-01' });
  clear();
  assert.deepStrictEqual(streak(), { current: 1, best: 9, lastDay: today }, 'a missed day starts over but keeps the best');

  // blocked today: nothing saved, but yesterday's streak is still shown as alive
  env.store.STREAK = JSON.stringify({ current: 3, best: 3, lastDay: yesterday });
  post(env, { key: 'secret', items: [{ title: 'Unread', from: 'Prof', url: 'https://mail.google.com/x' }] });
  assert.strictEqual(streak().lastDay, yesterday);
  const s = JSON.parse(env.run('doGet({ parameter: { key: "secret" } })').text);
  assert.strictEqual(s.blocked, true);
  assert.deepStrictEqual(s.streak, { current: 3, best: 3, doneToday: false });

  // two days ago: gone
  env.store.STREAK = JSON.stringify({ current: 3, best: 3, lastDay: env.run('prevDay_("' + yesterday + '")') });
  assert.deepStrictEqual(JSON.parse(env.run('doGet({ parameter: { key: "secret" } })').text).streak, { current: 0, best: 3, doneToday: false });
});

test('streak days step back by date, not by 24 hours', () => {
  const env = makeEnv();
  assert.strictEqual(env.run('prevDay_("2026-03-09")'), '2026-03-08');
  assert.strictEqual(env.run('prevDay_("2027-01-01")'), '2026-12-31');
  assert.strictEqual(env.run('prevDay_("2028-03-01")'), '2028-02-29');
});

test('streak text in the extension', async () => {
  const { streakText } = await import('../extension/ui.js');
  assert.strictEqual(streakText(undefined), null);
  assert.deepStrictEqual(streakText({ current: 0, best: 0 }), { label: 'No streak', note: "Clear today's list to start one." });
  assert.deepStrictEqual(streakText({ current: 4, best: 9, doneToday: false }), { label: '4-day streak', note: "Clear today's list to make it 5. Best: 9." });
  assert.deepStrictEqual(streakText({ current: 1, best: 1, doneToday: true }), { label: '1-day streak', note: 'Today counts.' });
});

test('Google Tasks due today or earlier block until done; undated and future tasks never do', () => {
  const day = (offsetDays) => new Date(Date.now() - 8 * HOUR + offsetDays * 86400000).toISOString().slice(0, 10) + 'T00:00:00.000Z';
  const tasks = [
    { id: 'L1', title: 'Work', items: [
      { id: 'a', title: 'Send Q3 report', status: 'needsAction', due: day(0), webViewLink: 'https://tasks.google.com/task/a' },
      { id: 'b', title: 'Expense form', status: 'needsAction', due: day(-2), webViewLink: 'https://evil.example/x' },
      { id: 'c', title: 'Plan offsite', status: 'needsAction', due: day(3) },
      { id: 'd', title: 'Someday: learn Rust', status: 'needsAction' },
      { id: 'e', title: 'Done already', status: 'completed', due: day(0) },
    ] },
    { id: 'L2', title: 'Home', items: [{ id: 'f', title: 'Call the dentist', status: 'needsAction', due: day(-1) }] },
  ];
  const env = makeEnv({ gmail: [], tasks, props: { CANVAS_TOKEN: undefined }, settings: { canvasUrl: '', linkedin: false, tasks: true } });
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, true);
  assert.deepStrictEqual(s.items.map((i) => i.title), ['Expense form', 'Call the dentist', 'Send Q3 report'], 'oldest first');
  assert.deepStrictEqual(s.items.map((i) => i.overdue), [true, true, false]);
  assert.strictEqual(s.items[0].url, 'https://tasks.google.com/', 'only Google Tasks links are kept');
  assert.strictEqual(s.items[2].url, 'https://tasks.google.com/task/a');
  assert.strictEqual(s.items[1].list, 'Home');
  assert.strictEqual(s.counts.tasks, 3);
  const text = env.run('doGet({ parameter: { key: "secret", format: "text" } })').text;
  assert.strictEqual(text, 'Blocked: Expense form (overdue). Call the dentist (overdue). Send Q3 report (due today).');
});

test('Tasks off means no Tasks calls, and a Tasks error keeps the last list', () => {
  const off = makeEnv({ gmail: [], tasksError: 'should not be called', props: { CANVAS_TOKEN: undefined }, settings: { canvasUrl: '', linkedin: false } });
  const s1 = JSON.parse(JSON.stringify(off.run('refresh()')));
  assert.strictEqual(s1.blocked, false);
  assert.deepStrictEqual(s1.errors, []);

  const prev = { items: [], tasks: [{ source: 'tasks', kind: 'task', title: 'Old task', day: '2026-01-01', overdue: true, at: '', url: 'https://tasks.google.com/' }] };
  const env = makeEnv({ gmail: [], tasksError: 'Tasks API down', props: { CANVAS_TOKEN: undefined, PERSONAL_REPORT: JSON.stringify(prev) }, settings: { canvasUrl: '', linkedin: false, tasks: true } });
  const s2 = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.deepStrictEqual(s2.items.map((i) => i.title), ['Old task'], 'an outage does not unblock');
  assert.ok(s2.errors.some((e) => /^tasks: Tasks API down/.test(e)));
});

test('a new hub hands out its key once when the extension connects, then never again', () => {
  const env = makeEnv({ props: { API_KEY: undefined } });
  delete env.store.API_KEY;
  const first = JSON.parse(env.run('doGet({ parameter: { pair: "1" } })').text);
  assert.strictEqual(first.ok, true);
  assert.match(first.key, /^[0-9a-f]{24,}$/i);
  assert.strictEqual(env.store.API_KEY, first.key);
  assert.deepStrictEqual(env.triggers.map((t) => [t.getHandlerFunction(), t.minutes]), [['refresh', 10]], 'the 10 minute timer is on');

  const again = JSON.parse(env.run('doGet({ parameter: { pair: "1" } })').text);
  assert.deepStrictEqual(again, { error: 'already_set_up' }, 'nobody else can get the key later');
  assert.strictEqual(env.store.API_KEY, first.key);
  assert.strictEqual(env.triggers.length, 1);

  const s = JSON.parse(env.run('doGet({ parameter: { key: ' + JSON.stringify(first.key) + ' } })').text);
  assert.strictEqual(typeof s.blocked, 'boolean', 'the new key works');
});

test('a hub that already has a key never gives it out', () => {
  const env = makeEnv();
  assert.deepStrictEqual(JSON.parse(env.run('doGet({ parameter: { pair: "1" } })').text), { error: 'already_set_up' });
});

test('the running total adds each finished day once, recounted in full, and survives a Gmail error', () => {
  const thanks = (id) => ({ id, threadId: id, from: 'jobs@' + id + '.example', subject: 'Thanks for applying to ' + id });
  const env = makeEnv({ quota: true, gmail: [], props: { CANVAS_TOKEN: undefined }, applied: [thanks('a'), thanks('b'), thanks('c')], appliedPast: [thanks('x'), thanks('y'), thanks('z')] });
  const today = env.run('dayKey_(new Date())');
  const yStart = Date.now() - 30 * HOUR;
  // Yesterday the hub last saw 2, then a third came in before midnight.
  env.store.APPLIED_TOTAL = JSON.stringify({ since: '2026-12-01', before: 10, day: '2026-12-18', dayStart: yStart, count: 2 });
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  const t = JSON.parse(env.store.APPLIED_TOTAL);
  assert.strictEqual(t.before, 13, 'yesterday recounted in full: 10 + 3');
  assert.strictEqual(t.day, today);
  assert.strictEqual(t.count, 3);
  assert.deepStrictEqual({ total: s.applied.total, since: s.applied.since }, { total: 16, since: '2026-12-01' });
  assert.ok(env.queries.some((q) => /after:\d{10} before:\d{10}$/.test(q)), 'the finished day is counted between its two midnights');

  // Running again the same day does not add yesterday twice.
  env.run('refresh()');
  assert.strictEqual(JSON.parse(env.store.APPLIED_TOTAL).before, 13);

  // A Gmail error keeps the total instead of losing it.
  env.ctx.Gmail.Users.Messages.list = () => { throw new Error('quota hit'); };
  const s2 = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s2.applied.total, 16);
});

test('no daily goal means no counting and no total', () => {
  const env = makeEnv({ gmail: [], props: { CANVAS_TOKEN: undefined } });
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(env.store.APPLIED_TOTAL, undefined);
  assert.strictEqual(s.applied.total, undefined);
});

test('application total text in the extension', async () => {
  const { appliedText } = await import('../extension/ui.js');
  assert.strictEqual(appliedText(undefined), null);
  assert.strictEqual(appliedText({ count: 0, goal: 0 }), null, 'no total when the goal is off');
  assert.deepStrictEqual(appliedText({ total: 27, since: '2026-12-01' }), { label: '27 applications', note: 'sent since Dec 1.' });
  assert.deepStrictEqual(appliedText({ total: 1, since: '2026-12-19' }), { label: '1 application', note: 'sent since Dec 19.' });
});

test('the total starts with the past week already counted, day by day', () => {
  const past = [{ id: 'p1', threadId: 'p1', from: 'jobs@zeta.example', subject: 'Thanks for applying to Zeta' }];
  const env = makeEnv({ quota: true, gmail: [], props: { CANVAS_TOKEN: undefined }, applied: [], appliedPast: past });
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  const weekAgo = env.run('dayKey_(new Date(Date.now() - 7 * 24 * 3600 * 1000))');
  assert.strictEqual(s.applied.total, 7, 'one past application found on each of 7 days');
  assert.strictEqual(s.applied.since, weekAgo);
  const pastQueries = env.queries.filter((q) => / before:/.test(q));
  assert.strictEqual(pastQueries.length, 7);
  const bounds = pastQueries.map((q) => q.match(/after:(\d+) before:(\d+)/).slice(1).map(Number));
  for (let i = 1; i < bounds.length; i++) assert.strictEqual(bounds[i][1], bounds[i - 1][0], 'days line up with no gaps');

  // A Gmail error while counting the past starts the total from today.
  const env2 = makeEnv({ quota: true, gmail: [], props: { CANVAS_TOKEN: undefined }, applied: [] });
  const list = env2.ctx.Gmail.Users.Messages.list;
  env2.ctx.Gmail.Users.Messages.list = (u, o) => { if (/ before:/.test(o.q)) throw new Error('quota hit'); return list(u, o); };
  const s2 = JSON.parse(JSON.stringify(env2.run('refresh()')));
  assert.deepStrictEqual({ total: s2.applied.total, since: s2.applied.since }, { total: 0, since: env2.run('dayKey_(new Date())') });
});

test('projects: time and edit goals block until met, from the Chrome report and the hub\'s own Docs check', () => {
  const projects = [
    { name: 'Squad', url: 'https://www.figma.com/design/AbCdEfGhIjKlMn/Squad', goal: 'edit', minutes: 30 },
    { name: 'Reading', url: 'notion.so/team/reading', goal: 'time', minutes: 45 },
    { name: 'Essay', url: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit', goal: 'edit', minutes: 30 },
  ];
  const nowIso = new Date().toISOString();
  const env = makeEnv({ gmail: [], props: { CANVAS_TOKEN: undefined }, settings: { canvasUrl: '', linkedin: false, projects },
    drive: { '1AbCdEfGhIjKlMnOpQrStUvWxYz': { modifiedTime: nowIso, lastModifyingUser: { me: false } } } });
  const today = env.run('dayKey_(new Date())');

  let s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, true);
  assert.deepStrictEqual(s.items.map((i) => [i.title, i.detail]), [
    ['Work on Squad', 'No changes yet today'], ['Work on Reading', '0 of 45 min'], ['Work on Essay', 'No changes yet today']]);
  assert.strictEqual(s.counts.projects, 3);
  assert.ok(s.errors.some((e) => /projects: no report yet/.test(e)));
  assert.match(env.run('describe_(JSON.parse(PropertiesService.getScriptProperties().getProperty("STATUS")).items[1], new Date())'), /Work on Reading \(0 of 45 min\)/);

  // Chrome reports 20 minutes and a Figma edit. Yesterday's numbers would not count.
  post(env, { key: 'secret', source: 'projects', day: '2000-01-01', minutes: { 'web:notion.so/team/reading': 99 }, edited: {} });
  assert.strictEqual(JSON.parse(env.store.STATUS).items.length, 3, 'an old day does not count');
  const r = post(env, { key: 'secret', source: 'projects', day: today, minutes: { 'web:notion.so/team/reading': 20, '<script>': 5 }, edited: { 'figma:AbCdEfGhIjKlMn': true, 'gdoc:x': 'yes' } });
  assert.strictEqual(r.ok, true);
  const saved = JSON.parse(env.store.PROJECTS_REPORT);
  assert.deepStrictEqual(saved.minutes, { 'web:notion.so/team/reading': 20 });
  assert.deepStrictEqual(saved.edited, { 'figma:AbCdEfGhIjKlMn': true });
  s = JSON.parse(env.store.STATUS);
  assert.deepStrictEqual(s.items.map((i) => [i.title, i.detail]), [['Work on Reading', '20 of 45 min'], ['Work on Essay', 'No changes yet today']]);

  // Someone else edited the doc, so it still blocks. Then you edit it, and it stays counted.
  env.run('refresh()');
  assert.strictEqual(JSON.parse(env.store.STATUS).items.length, 2);
  env.ctx.Drive.Files.get = () => ({ modifiedTime: new Date().toISOString(), lastModifyingUser: { me: true } });
  env.run('refresh()');
  env.ctx.Drive.Files.get = () => ({ modifiedTime: new Date().toISOString(), lastModifyingUser: { me: false } });
  post(env, { key: 'secret', source: 'projects', day: today, minutes: { 'web:notion.so/team/reading': 45 }, edited: { 'figma:AbCdEfGhIjKlMn': true } });
  s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, false, 'all three done');
  assert.deepStrictEqual(s.errors, []);
});

test('projects: a Drive error is shown and the doc keeps blocking', () => {
  const projects = [{ name: 'Essay', url: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit', goal: 'edit', minutes: 30 }];
  const env = makeEnv({ gmail: [], driveError: 'Drive is down', props: { CANVAS_TOKEN: undefined }, settings: { canvasUrl: '', linkedin: false, projects } });
  const s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, true);
  assert.ok(s.errors.some((e) => /google docs: Drive is down/.test(e)));
  assert.ok(!s.errors.some((e) => /projects: no report/.test(e)), 'a Docs-only edit goal does not need Chrome');
});

test('projects: the hub and the extension work out the same keys and clean the same way', async () => {
  const { parseProject, cleanProjects } = await import('../extension/lib.js');
  const env = makeEnv({ gmail: [] });
  const urls = [
    'https://www.figma.com/design/AbCdEfGhIjKlMn/Squad?node-id=1-2',
    'figma.com/file/ZyXwVuTsRqPo',
    'docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#gid=0',
    'https://github.com/Kodozki/Clearance.git',
    'https://www.Notion.so/Team/Reading/',
    'app.mural.co',
    'not a link',
  ];
  for (const u of urls) {
    const ext = parseProject(u);
    const hub = env.run('parseProject_(' + JSON.stringify(u) + ')');
    assert.strictEqual(hub ? hub.key : null, ext ? ext.key : null, u);
  }
  const raw = [
    { name: '', url: 'https://github.com/kodozki/clearance', goal: 'edit', minutes: 30 },
    { name: 'Dupe', url: 'github.com/Kodozki/clearance', goal: 'time', minutes: 30 },
    { name: 'Site', url: 'notion.so/x', goal: 'edit', minutes: 3 },
  ];
  const ext = cleanProjects(raw);
  assert.deepStrictEqual(ext.map((p) => [p.goal, p.minutes]), [['edit', 30], ['time', 30]], 'no duplicates, websites are time only, minutes kept sensible');
  const hub = JSON.parse(JSON.stringify(env.run('cleanProjects_(' + JSON.stringify(raw) + ')')));
  assert.deepStrictEqual(hub.map((p) => [p.goal, p.minutes]), [['edit', 30], ['time', 30]]);
});

test('work time blocks until the day\'s minutes are reached', () => {
  const env = makeEnv({ gmail: [], props: { CANVAS_TOKEN: undefined }, settings: { canvasUrl: '', linkedin: false, workMinutes: 90 } });
  const today = env.run('dayKey_(new Date())');
  let s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.deepStrictEqual(s.items.map((i) => [i.title, i.detail, i.goal]), [['Work time', '0 of 90 min', 'work']]);
  assert.ok(s.errors.some((e) => /projects: no report yet/.test(e)));
  post(env, { key: 'secret', source: 'projects', day: today, minutes: {}, edited: {}, work: 40 });
  assert.strictEqual(JSON.parse(env.store.STATUS).items[0].detail, '40 of 90 min');
  post(env, { key: 'secret', source: 'projects', day: today, minutes: {}, edited: {}, work: 'lots' });
  assert.strictEqual(JSON.parse(env.store.STATUS).items[0].detail, '0 of 90 min', 'a bad number counts as nothing');
  post(env, { key: 'secret', source: 'projects', day: today, minutes: {}, edited: {}, work: 90 });
  assert.strictEqual(JSON.parse(env.store.STATUS).blocked, false);
  const cleaned = JSON.parse(JSON.stringify(env.run('cleanSettings_({ workMinutes: 30, workSites: "Intranet.acme.co, bad", notWorkSites: ["https://www.mail.google.com/x"] })')));
  assert.deepStrictEqual([cleaned.workMinutes, cleaned.workSites, cleaned.notWorkSites], [30, ['intranet.acme.co'], ['mail.google.com']]);
});

test('free time lasts through the night until 6 AM', () => {
  const env = makeEnv({ settings: { freeAfter: '22:00', timeZone: 'America/Los_Angeles' } });
  const status = { blocked: true, items: [{ kind: 'due' }] };
  const at = (iso) => JSON.parse(JSON.stringify(env.run('withFreeTime_(' + JSON.stringify(status) + ', settings_(), new Date(' + JSON.stringify(iso) + '))')));
  assert.strictEqual(at('2026-12-20T05:59:00Z').blocked, true, '9:59 PM blocks');
  assert.strictEqual(at('2026-12-20T06:00:00Z').blocked, false, '10 PM is free');
  assert.strictEqual(at('2026-12-20T08:30:00Z').blocked, false, '12:30 AM is still free');
  assert.strictEqual(at('2026-12-20T13:59:00Z').blocked, false, '5:59 AM is still free');
  assert.strictEqual(at('2026-12-20T14:00:00Z').blocked, true, 'blocking starts again at 6 AM');
});

test('you can pick when blocking starts again, and free time can start after midnight', () => {
  const free = (freeAfter, freeUntil, hour) => {
    const env = makeEnv({ settings: { freeAfter, freeUntil } });
    return !env.run("withFreeTime_({ blocked: true, items: [] }, settings_(), new Date('2026-12-20T" + hour + ":00-08:00'))").blocked;
  };
  assert.ok(free('22:00', '09:30', '09:29'));
  assert.ok(!free('22:00', '09:30', '09:30'));
  assert.ok(!free('00:30', '06:00', '00:10'));
  assert.ok(free('00:30', '06:00', '03:00'));
  assert.ok(!free('00:30', '06:00', '15:00'), 'a start after midnight does not free the whole day');
  assert.ok(free('12:00', '13:00', '12:30'), 'a lunch hour works too');
  assert.ok(!free('12:00', '13:00', '13:00'));
});

test('replies: people you have emailed block until you answer or archive, even once opened', () => {
  const neil = '"Neil" <neil@tutors.example>';
  const opts = {
    gmail: [],
    canvas: { courses: [], planner: [], announcements: [] },
    settings: { replies: true },
    wroteTo: ['old.friend@mail.example'],
    threads: {
      // read, you were in the thread, they wrote last
      a: [{ labels: ['SENT'], from: 'me@example.com', subject: 'Video' }, { labels: ['INBOX'], from: neil, subject: 'Re: Video' }],
      // you wrote last
      b: [{ labels: ['INBOX'], from: neil, subject: 'Hi' }, { labels: ['SENT'], from: 'me@example.com', subject: 'Re: Hi' }],
      // a new conversation from someone you wrote to before
      c: [{ labels: ['INBOX', 'UNREAD'], from: 'old.friend@mail.example', subject: 'Lunch?' }],
      // never wrote to them
      d: [{ labels: ['INBOX', 'UNREAD'], from: 'Shop <hello@shop.example>', subject: 'Welcome' }],
      // an unsent draft is not an answer
      e: [{ labels: ['SENT'], from: 'me@example.com', subject: 'Plan' }, { labels: ['INBOX'], from: neil, subject: 'Re: Plan' }, { labels: ['DRAFT'], from: 'me@example.com', subject: 'Re: Plan' }],
      // automatic mail in a thread you wrote in
      f: [{ labels: ['SENT'], from: 'me@example.com', subject: 'Help' }, { labels: ['INBOX'], from: 'no-reply@help.example', subject: 'Re: Help' }],
    },
  };
  const env = makeEnv(opts);
  let s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, true);
  assert.deepStrictEqual(s.items.map((i) => [i.kind, i.from, i.title]), [
    ['reply', 'Neil', 'Video'], ['reply', 'old.friend@mail.example', 'Lunch?'], ['reply', 'Neil', 'Plan'],
  ]);
  assert.strictEqual(s.counts.replies, 3);
  assert.strictEqual(s.items[0].url, 'https://mail.google.com/mail/?authuser=me%40example.com#all/a');
  assert.match(env.queries[0], /^in:inbox newer_than:7d /, 'archived conversations are out');
  assert.match(env.queries[0], /-from:ucsd\.edu/, 'school mail has its own check');

  // A Gmail error keeps them. Then all answered or archived: clear.
  opts.threadsError = 'Gmail is down';
  s = env.run('refresh()');
  assert.strictEqual(s.items.length, 3);
  assert.ok(s.errors.some((e) => /^gmail-replies: Gmail is down/.test(e)));
  delete opts.threadsError;
  opts.threads = { b: opts.threads.b };
  assert.strictEqual(env.run('refresh()').blocked, false);
});

test('replies off means no search and nothing from it blocks', () => {
  const env = makeEnv({ gmail: [], canvas: { courses: [], planner: [], announcements: [] }, props: { REPLIES_REPORT: JSON.stringify({ items: [{ kind: 'reply', title: 'x' }] }) } });
  assert.strictEqual(env.run('refresh()').blocked, false);
  assert.strictEqual(env.queries.length, 0);
});

test('daily goals block until each one is met', () => {
  const goals = [
    { type: 'leetcode', user: 'me', count: 3 },
    { type: 'anki', count: 50 },
    { type: 'time', name: 'Khan Academy', url: 'khanacademy.org', count: 20 },
    { type: 'sentmail', count: 2 },
    { type: 'gotmail', name: 'Sales', phrase: 'order confirmed', count: 1 },
  ];
  const goalMail = {
    sent: [{ id: 'a', threadId: 'a' }, { id: 'c', threadId: 'b' }], // one new conversation, one reply
    got: [],
  };
  const env = makeEnv({ canvas: { courses: [], planner: [], announcements: [] }, gmail: [], settings: { goals }, goalMail });
  let s = JSON.parse(JSON.stringify(env.run('refresh()')));
  const list = () => s.items.filter((i) => i.kind === 'goal').map((i) => i.title + ' | ' + i.detail);
  assert.deepStrictEqual(list(), [
    'Solve 3 more LeetCode problems | 0 of 3 done',
    'Review 50 more Anki cards | 0 of 50 done',
    'Spend time on Khan Academy | 0 of 20 min',
    'Send 1 more new email | 1 of 2 done',
    'Sales: 1 more today | Not done yet',
  ]);
  assert.strictEqual(s.counts.goals, 5);
  assert.strictEqual(s.items.find((i) => i.goal === 'time').url, 'https://khanacademy.org');
  assert.match(env.run('doGet({ parameter: { key: "secret", format: "text" } })').text, /^Blocked: Solve 3 more LeetCode problems \(0 of 3 done\)/);

  const today = env.run('dayKey_(new Date())');
  const report = (counts, minutes, day) => post(env, { key: 'secret', source: 'projects', day: day || today, minutes, edited: {}, counts });
  report({ 'leetcode:me': 3, anki: 50 }, { 'web:khanacademy.org': 20 }, '2000-01-01');
  s = JSON.parse(env.store.STATUS);
  assert.strictEqual(list().length, 5, "another day's counts do not help");
  report({ 'leetcode:me': 2, anki: 50, 'bad:x': 5, 'leetcode:you': 'lots' }, { 'web:khanacademy.org': 20 });
  s = JSON.parse(env.store.STATUS);
  assert.deepStrictEqual(list(), ['Solve 1 more LeetCode problem | 2 of 3 done', 'Send 1 more new email | 1 of 2 done', 'Sales: 1 more today | Not done yet']);
  assert.deepStrictEqual(JSON.parse(env.store.PROJECTS_REPORT).counts, { 'leetcode:me': 2, anki: 50 });

  goalMail.error = 'Gmail is down';
  s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.ok(list().includes('Send 1 more new email | 1 of 2 done'), 'keeps the last count');
  assert.ok(s.errors.some((e) => /email goals: Gmail is down/.test(e)));
  goalMail.error = '';
  goalMail.sent.push({ id: 'd', threadId: 'd' });
  goalMail.got.push({ id: 'e', threadId: 'e' });
  report({ 'leetcode:me': 3, anki: 50 }, { 'web:khanacademy.org': 20 });
  s = JSON.parse(JSON.stringify(env.run('refresh()')));
  assert.strictEqual(s.blocked, false);
});

test('goals met today are listed as done, and finished pages count', () => {
  const goals = [
    { type: 'finish', name: 'Quizlet', url: 'https://quizlet.com', phrase: 'Quiz complete', count: 2 },
    { type: 'time', name: 'Khan Academy', url: 'khanacademy.org', count: 20 },
    { type: 'codewars', user: 'me', count: 1 },
  ];
  const env = makeEnv({ canvas: { courses: [], planner: [], announcements: [] }, gmail: [], settings: { goals } });
  env.run('refresh()');
  let s = JSON.parse(env.store.STATUS);
  assert.deepStrictEqual(s.done, []);
  assert.deepStrictEqual(s.items.map((i) => i.title), ['Finish 2 more on Quizlet', 'Spend time on Khan Academy', 'Solve 1 more Codewars kata']);
  assert.strictEqual(s.items[0].url, 'https://quizlet.com');
  const key = env.run('goalKey_(settings_().goals[0])');
  post(env, { key: 'secret', source: 'projects', day: env.run('dayKey_(new Date())'), minutes: { 'web:khanacademy.org': 21 }, edited: {}, counts: { [key]: 2, 'sentmail': 9 } });
  s = JSON.parse(env.store.STATUS);
  assert.deepStrictEqual(s.items.map((i) => i.title), ['Solve 1 more Codewars kata']);
  assert.deepStrictEqual(s.done, [{ name: 'Quizlet', done: 2, count: 2, unit: '' }, { name: 'Khan Academy', done: 21, count: 20, unit: 'min' }]);
  assert.deepStrictEqual(Object.keys(JSON.parse(env.store.PROJECTS_REPORT).counts), [key], 'email counts only come from Gmail');
});
