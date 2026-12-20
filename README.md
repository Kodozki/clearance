# Clearance

Clearance blocks the sites you pick (YouTube, X and Instagram to start) until you've actually done your work, then unblocks them. It checks your Google Tasks, your school or work email, Canvas, your daily job applications and your LinkedIn replies on its own, so there's no box to tick to get around it. Students and people with jobs can both use it: turn on only what fits you. It works in Chrome on a laptop and on an iPhone, and it's free to run.

![Blocked page](docs/blocked.jpg)

## What counts as work

You choose which of these to turn on in the extension's settings.

- **Canvas:** an assignment, quiz or graded discussion due in the next 48 hours that you haven't submitted or marked done.
- **Google Tasks:** a task due today or earlier that isn't checked off, from any of your lists. These are the same tasks you see in Gmail, Google Calendar and the Tasks app. Tasks with no date never block.
- **Email:** an unread email from the last 3 days from one domain, like your school (`yourschool.edu`) or your company (`yourcompany.com`). Promotions, social tabs, noreply addresses and any senders you list are skipped.
- **Applications:** fewer than your daily goal of job or internship applications. Each "thanks for applying" email since midnight counts as one; rejections don't.
- **LinkedIn:** a conversation from the last 7 days where the other person sent the last message. Reply, react to their message, or archive it if it needs no answer. Sponsored messages never count.

If nothing you turned on needs attention, the sites are open.

**Streak:** each day you clear your whole list counts toward a streak, shown in the popup, on the blocked page and in the iPhone notification. Free time doesn't count, and missing a day starts it over.

**Blocked sites:** YouTube, X and Instagram are on the list to start. In settings you can remove them, add any site, or click **Suggest from my history**. That looks at the last 30 days of your Chrome history on your own computer and lists the sites you visit most. Known time sinks like Reddit or Twitch come checked, and work sites like Gmail, Canvas and LinkedIn are never suggested.

You can also pick a **free time**, like 10 PM. From then until midnight nothing blocks, even if your list isn't done, and blocking starts again the next day.

## How it works

```
 Canvas, LinkedIn ──> Chrome extension ──┐
                                         ├──> Hub (Apps Script in your Google account) ──> Chrome extension
 Gmail ──────────────────────────────────┘                     ^                       └──> iPhone Shortcut
                                                               |
 School Gmail, if it's a separate account ──> School reporter (optional)
```

- **Hub** (`backend/hub`): a Google Apps Script web app that runs in your own Google account. Every 10 minutes it checks your Gmail, merges in what the extension and school reporter sent, and saves one answer: blocked or clear. If a source fails, it keeps that source's last answer instead of unblocking.
- **Chrome extension** (`extension`): reads Canvas and LinkedIn through your normal logins, sends what it found to the hub, and turns a redirect rule on or off. Only full pages on your blocked sites are blocked, so YouTube videos embedded in Canvas still play. Losing Wi-Fi doesn't unblock anything.
- **School reporter** (`backend/school`, optional): for people whose school email is a separate Google account. Every 5 minutes it sends your unread school mail to the hub.
- **iPhone Shortcut** (`phone/Clearance Check.shortcut`): runs when you open the YouTube, X or Instagram app, asks the hub, and sends you back to the Home Screen with the reason if you're blocked.

Your data stays in your own Google account. The scripts use the read-only Gmail scope and only read subject lines and senders. Every request to the hub needs your API key, so the web app link by itself shows nothing.

## Setup (about 15 minutes)

Download `clearance.zip` from the [latest release](https://github.com/Kodozki/clearance/releases/latest) and unzip it. Everything below refers to files in that folder.

### 1. Hub (your Google account)

Use the Google account whose Gmail gets your application confirmations, and your school mail if it's forwarded there.

1. Go to [script.new](https://script.new) to make a new Apps Script project. Name it `Clearance hub`.
2. Open **Project Settings** (the gear) and tick **Show "appsscript.json" manifest file in editor**.
3. Back in the **Editor**, replace everything in `Code.gs` with `backend/hub/Code.gs`, and everything in `appsscript.json` with `backend/hub/appsscript.json`. Save.
4. Pick `setup` from the function menu and click **Run**. Google warns that it hasn't verified the app. It's your own script, so click **Advanced > Go to Clearance hub**, then allow it.
5. Click **Deploy > New deployment**, choose **Web app**, set **Execute as: Me** and **Who has access: Anyone**, and click **Deploy**. Copy the web app URL, which ends in `/exec`.
6. Your API key is in **Project Settings > Script properties**, next to `API_KEY`.

### 2. Chrome extension

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension` folder.
3. On the settings page that opens, paste the hub URL and API key. Fill in what you want checked:
   - **Block until today's Google Tasks are done:** tick it to turn it on.
   - **Email ending to keep up with:** like `yourschool.edu` or `yourcompany.com`.
   - **Canvas address** (students): what you see in the address bar on Canvas, like `canvas.yourschool.edu`.
   - **Senders to ignore:** mass mail that shouldn't block.
   - **Applications to send each day:** 0 turns this off.
   - **Block until LinkedIn messages are answered:** tick it to turn it on.
4. Click **Save and test**. If you entered a Canvas address, Chrome asks to let Clearance read it. Click **Allow**.

Stay signed in to Canvas and LinkedIn in Chrome so the extension can read them.

### 3. iPhone (optional)

1. Open `phone/Clearance Check.shortcut` and add it, pasting your hub URL and API key. Then add `phone/Clearance Sync.shortcut`.
2. In **Settings > Focus**, set up **Work** to silence your social apps and hide the Home Screen page they're on.
3. In **Shortcuts > Automation**, make these, each with **Run Immediately** and **Notify When Run** off:
   - Social apps **opened** run **Clearance Check**.
   - Work apps like Canvas and Gmail **closed** run **Clearance Sync**.
   - A few **times of day**, plus your free time, run **Clearance Sync**.

While you're blocked your social apps are hidden, and opening one anyway sends you back with what's left. Once you're clear they come back. Details are in [docs/iphone-shortcut.md](docs/iphone-shortcut.md).

### 4. Separate school or work inbox (optional)

Only if your school or work email is its own Google account and isn't forwarded to the hub's account. Some companies don't allow Apps Script in work accounts, and Outlook accounts can't use this.

1. Signed in to the school account, go to [script.new](https://script.new). Name the project `Clearance school`.
2. Show the manifest as before, then paste in `backend/school/Code.gs` and `backend/school/appsscript.json`.
3. In **Project Settings > Script properties**, add `HUB_URL` (the `/exec` link) and `API_KEY`.
4. Run `setup` and allow it. The log should say `Hub said: {"ok":true,...}`.

It uses the email ending and ignored senders from the extension's settings.

## Limits

- On the iPhone this is a strong nudge, not a lock. You can turn off the automation, and it doesn't cover these sites in Safari. A real lock needs Apple's Screen Time API and a paid developer account.
- In Chrome, you can still turn the extension off on the extensions page.
- After you finish something, it can take a minute to unblock. The blocked page re-checks every time you open it.
- Canvas announcements don't count. Set `countAnnouncements` in the hub and `COUNT_ANNOUNCEMENTS` in `extension/lib.js` to `true` to change that.
- If your school lets students make Canvas API tokens, you can add one as `CANVAS_TOKEN` in the hub's script properties, and the hub checks Canvas itself.

## Tests

```bash
npm test
```

The tests run both Apps Scripts in Node with fake Google services, and the extension with a fake Chrome. They cover settings, Canvas filtering and outages, the API key check, the school report, the application count, LinkedIn, the size limit and the block rule.
