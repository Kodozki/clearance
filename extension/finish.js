// Runs only on sites you added a "Finish something" goal for. It watches for
// the words you picked, like "Quiz complete", and tells the background worker
// when they show up. The page's text never leaves this tab.
(() => {
  // Added again after a settings change: just read the goals again.
  if (globalThis.clearanceFinish) return globalThis.clearanceFinish.reload();

  const CHECK_MS = 1000;
  let goals = []; // [{ key, phrase }]
  let showing = new Set(); // goals whose words are on the page right now
  let moved = false; // true once the words appeared after something changed here
  let timer = null;

  const plain = (text) => String(text || '').replace(/\s+/g, ' ').toLowerCase();

  /** Reloading a finished page, or going back to it, is not finishing it again. */
  function reopened() {
    const nav = performance.getEntriesByType('navigation')[0];
    return !moved && !!nav && (nav.type === 'reload' || nav.type === 'back_forward');
  }

  function check() {
    timer = null;
    if (!goals.length || !document.body) return;
    const text = plain(document.body.innerText);
    const now = new Set(goals.filter((g) => text.includes(plain(g.phrase))).map((g) => g.key));
    for (const key of now) {
      if (!showing.has(key)) send({ type: 'finished', key, url: location.href, reopened: reopened() });
    }
    // Words that were here and went away mean you moved on to something new.
    if ([...showing].some((key) => !now.has(key))) moved = true;
    showing = now;
  }

  async function send(msg) {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (err) {
      return null; // the extension was reloaded; the next page load picks it up
    }
  }

  async function reload() {
    goals = (await send({ type: 'finish-goals', url: location.href })) || [];
    check();
  }

  const soon = () => { if (!timer) timer = setTimeout(check, CHECK_MS); };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
  globalThis.clearanceFinish = { reload };
  reload();
})();
