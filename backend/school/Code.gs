/**
 * Clearance school reporter. Optional: use it if your school email is a
 * separate Google account from the one running the hub.
 *
 * Every 5 minutes it looks for unread mail from your school in this inbox
 * and sends the subjects and senders to the hub. It only reads; it never
 * changes or sends mail. Your school email domain and the senders to
 * ignore come from the hub, so set them on the extension's settings page.
 *
 * Script properties (Project Settings > Script properties):
 *   HUB_URL  the hub's web app URL (ends in /exec)
 *   API_KEY  the key the hub's setup() printed
 */

const CONFIG = {
  maxEmails: 15,
  reportEveryMinutes: 5,
};

// Senders that never block, for everyone. Same list as the hub.
const ALWAYS_IGNORE = ['noreply', 'no-reply', 'donotreply', 'do-not-reply'];

/** Run once from the editor. Sends a first report and starts the 5 minute timer. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('HUB_URL') || !props.getProperty('API_KEY')) {
    throw new Error('Set HUB_URL and API_KEY in Project Settings > Script properties first.');
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'report') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('report').timeBased().everyMinutes(CONFIG.reportEveryMinutes).create();
  report();
}

function report() {
  const props = PropertiesService.getScriptProperties();
  const hubUrl = props.getProperty('HUB_URL');
  const key = props.getProperty('API_KEY');
  const settings = hubSettings_(hubUrl, key);
  const items = searchEmail_('school', emailQuery_(settings));
  const res = UrlFetchApp.fetch(hubUrl, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ key: key, items: items }),
    muteHttpExceptions: true,
  });
  const text = res.getContentText();
  Logger.log('Sent ' + items.length + ' emails. Hub said: ' + text);
  let reply = null;
  try {
    reply = JSON.parse(text);
  } catch (err) {
    // fall through to the error below
  }
  if (!reply || !reply.ok) throw new Error('Hub did not accept the report: ' + text.slice(0, 200));
  return reply;
}

/** Asks the hub for your school domain and the senders to ignore. */
function hubSettings_(hubUrl, key) {
  const res = UrlFetchApp.fetch(hubUrl + '?settings=1&key=' + encodeURIComponent(key), { muteHttpExceptions: true });
  let reply = null;
  try {
    reply = JSON.parse(res.getContentText());
  } catch (err) {
    // fall through to the error below
  }
  if (!reply || !reply.settings) {
    throw new Error('Could not read settings from the hub: ' + res.getContentText().slice(0, 200));
  }
  return reply.settings;
}

/** Unread school mail from the last 3 days. Without a school domain, all unread inbox mail counts. */
function emailQuery_(s) {
  const ignore = ALWAYS_IGNORE.concat(s.ignoreSenders || []);
  return 'is:unread in:inbox newer_than:3d ' + (s.schoolDomain ? 'from:' + s.schoolDomain + ' ' : '') +
    '-category:promotions -category:social ' +
    ignore.map(function (x) { return '-from:' + x; }).join(' ');
}

/* ---------- Gmail (same code as the hub) ---------- */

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

function clip_(text, max) {
  max = max || 100;
  text = String(text).replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 3) + '...' : text;
}
