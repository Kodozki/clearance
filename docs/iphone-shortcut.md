# iPhone

Two shortcuts work together:

- **Clearance Check** asks the hub whether you have work. If you do, it turns on the **Work** Focus (which you set up to hide your social apps), tells you what's left, and sends you back to the Home Screen. If you're clear, it turns the Work Focus off so the apps come back.
- **Clearance Sync** runs Clearance Check without leaving the app you're in. It's for timed checks and for when you close a work app.

You need the hub URL (ends in `/exec`) and the API key from the hub's setup.

## 1. Add the shortcuts

Open `phone/Clearance Check.shortcut` (on the Mac, or AirDrop it to the iPhone), tap **Add Shortcut**, and paste your hub URL and API key when it asks. Then open `phone/Clearance Sync.shortcut` and add it too. It asks for nothing. If you add them on the Mac, iCloud syncs them to the iPhone.

The first time Clearance Sync runs, iOS may ask whether it can run Clearance Check. Tap **Always Allow**.

## 2. Set up the Work Focus (on the iPhone)

1. Open **Settings**, then **Focus**. If there's no **Work**, tap **+** and add it.
2. Under **Notifications**, choose **Silence notifications from** and pick your social apps (TikTok, Instagram, X, YouTube and so on). This keeps your other notifications normal, including on your Mac if Focus is shared across devices.
3. Under **Customize Screens**, pick a Home Screen page that leaves out your social apps. Put them on their own page first so it's easy to hide.

## 3. Make the automations (on the iPhone)

Apple only lets you make automations on the phone itself. For each one: open **Shortcuts**, go to **Automation**, tap **+**, choose **Run Immediately**, and turn off **Notify When Run**.

| When | Run |
| --- | --- |
| **App** is opened: your social apps (TikTok, Instagram, X, YouTube...) | Clearance Check |
| **App** is closed: your work apps (Canvas, Gmail, LinkedIn...) | Clearance Sync |
| **Time of Day**: a few times, like 9 AM, 1 PM, 5 PM | Clearance Sync |
| **Time of Day**: your free time, like 10 PM | Clearance Sync |

The closed-app automation is what brings your apps back right after you finish work. The timed ones catch up when you haven't opened anything.

## Try it

Open TikTok. If you have work, you'll land back on the Home Screen, your social apps will be hidden, and you'll see something like:

> Blocked: BIRD 101 Rank every pigeon on Library Walk due in 3h. SNAX 12 Essay: Is a hot dog a sandwich? due in 20h. Plus 2 more.

Hidden apps can still be opened from search or the App Library. When you do, Clearance Check runs and sends you back. To see your list any time, add Clearance Check to your Home Screen and tap it.

## Rebuild

```
python3 phone/build_shortcut.py check.shortcut
python3 phone/build_shortcut.py sync.shortcut --sync
shortcuts sign -m anyone -i check.shortcut -o "phone/Clearance Check.shortcut"
shortcuts sign -m anyone -i sync.shortcut -o "phone/Clearance Sync.shortcut"
```
