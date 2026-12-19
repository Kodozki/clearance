# iPhone Shortcut

When you open the YouTube, X or Instagram app, this automation asks the hub whether you have work. If you do, it shows why in a notification and sends you back to the Home Screen.

You need the hub URL (ends in `/exec`) and the API key from the hub's setup.

## Add the shortcut

`phone/Clearance Check.shortcut` is a ready-made shortcut. Open it (on the Mac, or AirDrop it to the iPhone), tap **Add Shortcut**, and paste your hub URL and API key when it asks. If you add it on the Mac, iCloud syncs it to the iPhone.

To rebuild it: `python3 phone/build_shortcut.py unsigned.shortcut`, then `shortcuts sign -m anyone -i unsigned.shortcut -o "phone/Clearance Check.shortcut"`.

## Make the automation (on the iPhone)

Apple only lets you make automations on the phone itself.

1. Open **Shortcuts** and go to the **Automation** tab.
2. Tap **+**, then choose **App**.
3. Tap **Choose**, pick **YouTube**, **X** and **Instagram**, and leave **Is Opened** ticked.
4. Pick **Run Immediately** and turn off **Notify When Run**. Tap **Next**.
5. Pick the **Clearance Check** shortcut.

## Build it by hand instead

1. **Text**: your hub URL.
2. **Text**: your API key.
3. **Get Contents of URL**: the first Text + `?key=` + the second Text + `&format=text`.
4. **If** *Contents of URL* **contains** `Blocked:`.
5. Inside the If: **Show Notification** with *Contents of URL*, then **Go to Home Screen**.

## Try it

Open YouTube. If you have work, you'll land back on the Home Screen with something like:

> Blocked: BIRD 101 Rank every pigeon on Library Walk due in 3h. SNAX 12 Essay: Is a hot dog a sandwich? due in 20h. Plus 2 more.

If you're clear, YouTube opens normally. The check takes about a second, and it only re-checks Canvas when the hub's 10-minute timer runs. To see a change right away, add `&refresh=1` to the link in step 1. That makes the check a few seconds slower.
