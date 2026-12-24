# Clearance

**A Chrome extension that blocks distracting sites until your work is actually done.**

Pick the sites that distract you (YouTube, X and Instagram to start) and what has to be finished first. Clearance checks it for you, so there's no box to tick to get around it: Canvas, Google Tasks, email, LinkedIn replies, projects, and daily goals like 3 LeetCode problems or 3 job applications. When it's all done, the sites open again.

It runs in Chrome on your computer, and it's free. Students and people with jobs can both use it: turn on only what fits you. There's also an optional iPhone Shortcut for blocking the apps on your phone, but Chrome is where it does its work.

![Blocked page](docs/blocked.jpg)

## What counts as work

You choose which of these to turn on in the extension's settings.

- **Canvas:** an assignment, quiz or graded discussion due in the next 48 hours that you haven't submitted or marked done.
- **Google Tasks:** a task due today or earlier that isn't checked off, from any of your lists. These are the same tasks you see in Gmail, Google Calendar and the Tasks app. Tasks with no date never block.
- **Work time:** minutes of work a day, with nothing to set up. Time in Chrome on work sites counts: Google Docs, Figma, GitHub, Notion, Canvas, school (.edu) sites, AI assistants and a few hundred other work tools. Your blocked sites never count. Settings shows what counted today, so a wrong guess is one click to fix, and you can add sites the list doesn't know.
- **Projects:** up to 5 things you work on, each with its own goal. Paste a link and pick one:
  - **Any change today:** for a Figma file, a Google Doc, Sheet or Slides, or a GitHub repo. It clears once you've edited the file or pushed to the repo today. Figma edits count from the desktop app too.
  - **Time in Chrome:** for any site, like Notion, Canva or an online course. Minutes count only while that page is the tab in front, Chrome is the app in front, and you've used the mouse or keyboard in the last 2 minutes.
- **Email:** an unread email from the last 3 days from one domain, like your school (`yourschool.edu`) or your company (`yourcompany.com`). Promotions, social tabs, noreply addresses and any senders you list are skipped.
- **Replies you owe:** a conversation from the last 7 days in the hub's Gmail where someone you've emailed before wrote last. Reply, or archive it if it needs no answer. Opening it isn't enough, since they're still waiting. People you've never written to don't count.
- **Daily goals:** up to 8 things you want to do every day, each with its own number. All of them are checked, not ticked off:
  - LeetCode, Codeforces, HackerRank, Codewars or AtCoder problems solved, GitHub or GitLab pushes, and a Duolingo lesson, read from your public profile
  - Finishing something on any other site. Clearance watches for the words the site shows when you're done, like "Quiz complete" or "Application submitted", and counts it on its own.
  - Anki cards reviewed, read from Anki on the same computer through the free AnkiConnect add-on
  - Minutes on a site, with Khan Academy, Quizlet, Coursera, Overleaf and Handshake ready to pick, or any site you type
  - New emails you send, for networking. Replies don't count.
  - Emails you get with a phrase you pick
  - Job or internship applications. Each "thanks for applying" email since midnight counts as one; rejections don't.
- **LinkedIn:** a conversation from the last 7 days where the other person sent the last message. Reply, react to their message, or archive it if it needs no answer. Sponsored messages never count.

If nothing you turned on needs attention, the sites are open.

**Done today:** daily goals you've met are listed in the popup and on the blocked page, so you can see that they counted.

**Streak:** each day you clear your whole list counts toward a streak, shown in the popup, on the blocked page and in the iPhone notification. Free time doesn't count, and missing a day starts it over.

**Blocked sites:** YouTube, X and Instagram are on the list to start. In settings you can remove them, add any site, or click **Suggest from my history**. That looks at the last 30 days of your Chrome history on your own computer and lists the sites you visit most. Known time sinks like Reddit or Twitch come checked, and work sites like Gmail, Canvas and LinkedIn are never suggested.

**Break:** once a day, the break button in the popup or on the blocked page opens your sites for 30 minutes, then closes them again. You can change the length in settings.

**Hide work tabs:** when you're done for the day, one button in the popup moves every work tab, including LinkedIn and job applications you left open, into its own minimized window, and pressing it again puts them back where they were. **Close work tabs** closes them instead, and you can reopen them from the popup for a day. **Close submitted applications** closes only the job applications that say they went through, on Workday, Greenhouse, Ashby, Dayforce, Workable, Taleo and LinkedIn, and leaves the rest open.

You can also pick a **free time**, like 10 PM to 6 AM. Between those times nothing blocks, even if your list isn't done. You choose both times.

## How it works

```
 Canvas, LinkedIn, project time,
 Figma and GitHub edits ──> Chrome extension ─┐
                                              ├──> Hub (Apps Script in your Google account) ──> Chrome extension
 Gmail, Google Tasks, Google Docs edits ──────┘                     ^                       └──> iPhone Shortcut
                                                               |
 School Gmail, if it's a separate account ──> School reporter (optional)
```

- **Hub** (`backend/hub`): a Google Apps Script web app that runs in your own Google account. Every 10 minutes it checks your Gmail, merges in what the extension and school reporter sent, and saves one answer: blocked or clear. If a source fails, it keeps that source's last answer instead of unblocking.
- **Chrome extension** (`extension`): reads Canvas and LinkedIn through your normal logins, counts minutes on your project tabs, checks Figma and GitHub for your edits, sends what it found to the hub, and turns a redirect rule on or off. Only full pages on your blocked sites are blocked, so YouTube videos embedded in Canvas still play. Losing Wi-Fi doesn't unblock anything.
- **School reporter** (`backend/school`, optional): for people whose school email is a separate Google account. Every 5 minutes it sends your unread school mail to the hub.
- **iPhone Shortcut** (`phone/Clearance Check.shortcut`, optional): runs when you open the YouTube, X or Instagram app, asks the hub, and sends you back to the Home Screen with the reason if you're blocked.

Your data stays in your own Google account. The scripts use read-only scopes: Gmail (only subject lines and senders), Tasks, and Drive file details (only when a Google Doc was last changed and by whom, never what's in it). Every request to the hub needs your API key, so the web app link by itself shows nothing.

## Setup (about 5 minutes)

The first time you open Clearance, a short guide walks you through this in four steps. You can open it again from **Setup guide** on the settings page.

Download `clearance-extension.zip` from the [latest release](https://github.com/Kodozki/clearance/releases/latest) and unzip it.

### 1. Chrome extension

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the unzipped folder.

The settings page opens on its own. Everything else happens there. Drag a window by its title to move it. Clearance remembers where you put it.

### 2. Hub (your Google account)

The settings page walks you through this in three steps. Use the Google account whose Gmail and Google Tasks you want checked.

1. Click **Open the hub template**, then **Make a copy** (the icon with two pages, top right).
2. In your copy, click **Deploy > New deployment > Deploy**, then **Authorize access**. Google warns that it hasn't checked the app, because you made it: click **Advanced** if you see it, then **Go to Copy of Clearance hub (unsafe)**, tick **Select all** and click **Continue**. Copy the **Web app URL**.
3. Paste the URL into Clearance settings and click **Connect**. The hub makes its own API key and starts checking every 10 minutes. The key shows up in settings once you're connected, for the iPhone Shortcut.

### 3. Pick what to check

Fill in what you want checked, then click **Save and test**:
   - **Block until today's Google Tasks are done:** tick it to turn it on.
   - **Minutes of work each day:** 0 turns this off. Chrome asks to let Clearance see which site is in front. That stays on your computer; only the total minutes go to the hub.
   - **Projects:** click **Suggest from my history** to get your most-opened Figma files, Google Docs and GitHub repos with their names filled in, or click **Add a project**, name it, paste its link and pick a goal. A Figma project with "Any change today" needs a Figma access token (Figma > Settings > Security > Generate new token, with read access to File versions and Current user). A GitHub project needs your username, plus a token if the repo is private. Tokens stay in your browser and never go to the hub.
   - **Email ending to keep up with:** like `yourschool.edu` or `yourcompany.com`.
   - **Canvas address** (students): what you see in the address bar on Canvas, like `canvas.yourschool.edu`.
   - **Senders to ignore:** mass mail that shouldn't block.
   - **Daily goals:** choose one from the list and set the number. Chrome asks once for permission to read each site you add. While the job applications goal is on, the popup and blocked page also show how many applications you have sent in total, starting from the week before you turned it on. LeetCode and Duolingo have no official way to read this, so those two could stop working if the sites change.
     - **A site that isn't listed:** finish something there once, and on the page it shows afterward, click the Clearance icon and then **Count this page**. Settings opens with the goal filled in. Check the words, set the number and save. From then on it counts by itself. It only runs on sites you add this way, and the page's text never leaves your browser. Opening an old results page can count too, so pick words that only show up when you're done.
   - **Block until LinkedIn messages are answered:** tick it to turn it on.
If you entered a Canvas address, Chrome asks to let Clearance read it. Click **Allow**.

Stay signed in to Canvas and LinkedIn in Chrome so the extension can read them.

### 4. iPhone (optional)

1. Open `phone/Clearance Check.shortcut` and add it, pasting your hub URL and API key. Then add `phone/Clearance Sync.shortcut`.
2. In **Settings > Focus**, set up **Work** to silence your social apps and hide the Home Screen page they're on.
3. In **Shortcuts > Automation**, make these, each with **Run Immediately** and **Notify When Run** off:
   - Social apps **opened** run **Clearance Check**.
   - Work apps like Canvas and Gmail **closed** run **Clearance Sync**.
   - A few **times of day**, plus your free time, run **Clearance Sync**.

While you're blocked your social apps are hidden, and opening one anyway sends you back with what's left. Once you're clear they come back. Details are in [docs/iphone-shortcut.md](docs/iphone-shortcut.md).

### 5. Separate school or work inbox (optional)

Only if your school or work email is its own Google account and isn't forwarded to the hub's account. Some companies don't allow Apps Script in work accounts, and Outlook accounts can't use this.

1. Signed in to the school account, go to [script.new](https://script.new). Name the project `Clearance school`.
2. In **Project Settings** (the gear), tick **Show "appsscript.json" manifest file in editor**. Then in the editor paste in `backend/school/Code.gs` and `backend/school/appsscript.json` from `clearance.zip`.
3. In **Project Settings > Script properties**, add `HUB_URL` (the `/exec` link) and `API_KEY` (shown in Clearance settings).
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
