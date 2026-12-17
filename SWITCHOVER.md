# Driver switchover: Google Form → LK Fleet app

Exact steps for the owner to move the driver off the Google Form.
Do them in order. Nothing here deletes anything: the old sheet stays as an
archive at the end.

## 0. Deploy the new version first (one time)

Phases 7–11 changed `firestore.rules` (repayment split, loans, reminders,
check-my-data, vehicle driver phone), so the rules must be deployed together
with the hosting — deploying hosting alone would leave the new screens
blocked by the old rules. On a computer with Java installed (the rules test
needs it), from the repo folder:

```powershell
git pull
npm install
npm run test:rules
npm run build
npx --yes firebase-tools deploy --only firestore:rules,hosting
```

- `npm run test:rules` must pass before deploying. If Java is only inside
  Android Studio: `$env:PATH = "C:\Program Files\Android\Android Studio\jbr\bin;$env:PATH"; npm run test:rules`
- If `firebase-tools` asks which project, run `npx --yes firebase-tools use vehical-fee` first (the project behind https://vehical-fee.web.app).
- Storage rules did not change in Phases 7–11, so they do not need redeploying.
- After deploying, open https://vehical-fee.web.app, sign in as admin, and
  check Home loads and the sidebar shows Loans, Reminders and Check my data.

## 1. Create the driver's account in Firebase

1. Go to the Firebase console → project **vehical-fee** → **Authentication**
   → **Users** → **Add user**.
2. Type an email for the driver (it does not have to be a real inbox, e.g.
   `driver@lkfleet.local`) and a password. Write both down — you will give
   them to the driver. Click **Add user**.
3. Copy the new user's **UID** from the users list.
4. Go to **Firestore Database** → **Data** → collection `users` →
   **Add document**. Use the copied UID as the **Document ID**, with fields:

   | Field | Type | Value |
   | --- | --- | --- |
   | `email` | string | the email from step 2 |
   | `displayName` | string | the driver's name |
   | `role` | string | `driver` |
   | `vehicleId` | string | `KE0595` |
   | `isActive` | boolean | `true` |

   (This manual document is how every profile starts; afterwards you can
   change role / vehicle / active in the app under Settings → Users & roles.)
5. In the app: **Settings → Vehicles → KE0595** → type the driver's WhatsApp
   number in **Driver phone (WhatsApp)** (for example `077 123 4567`) →
   **Save phone**. This is what the Home **Remind on WhatsApp** button uses.
6. Test it yourself first: sign out, sign in with the driver's email and
   password. You should land straight on the simple Sinhala screen
   (amount, odometer, photo, big Save) and see only **Add day** and
   **My earnings**. Sign back in as admin afterwards.
   - Do **not** send a test entry for today/yesterday from the driver
     account unless it is a real day — it would count as that day's entry
     (you can delete it from Daily Income as admin if you do).

## 2. Give the driver the guide and set up his phone

1. Send the driver `DRIVER-GUIDE.md` (the one-page Sinhala guide) on
   WhatsApp, together with the app link https://vehical-fee.web.app and his
   email + password.
2. Ask him to open the link, sign in, and install the app on his phone
   (Android: Chrome ⋮ → Install app; iPhone: Safari Share → Add to Home
   Screen). The same steps are inside the app under
   "දුරකථනයට ස්ථාපනය කරන්න" (Install on phone) on his screen.
3. Confirm he can see today's screen before the first real day.

## 3. Run the app and the Google Form side by side for one week

For **7 days**, the driver sends each day **both** ways:

- the Google Form, exactly as before (this stays the safety copy), and
- the LK Fleet app (amount, odometer, photo, Save).

Each morning, as admin:

1. Open **Home**. If yesterday was not submitted in the app, the
   **Needs attention** box shows it with a **Remind on WhatsApp** button —
   tap it and send the ready-made Sinhala message.
2. Open **Daily Income** and check yesterday's row: amount, km and proof
   photo should match what came through the Google Form / sheet.
3. If a day is wrong in the app, fix it in Daily Income (tap the day →
   Edit). The driver can also fix his own day within 12 hours.
4. Do **not** import the sheet during this week — the app days are already
   in, and importing the same days is blocked by the duplicate check, but
   there is no need to test that with real money.

## 4. Compare the week in Check my data

At the end of the week:

1. In the Google Sheet, note the week's (or the month's) income and expense
   totals.
2. In the app open **Check my data** → **Compare with my sheet**, pick the
   month, and type the sheet's income and expense totals.
3. The app shows its own totals next to the sheet's and the difference,
   with the month's records listed so you can find the cause of any gap.
   Also read the automatic warnings at the top (missing proof, odometer
   jumps, duplicate expenses, …) and fix or mark "This is correct".
4. When the difference is explained (ideally zero for the parallel week),
   tap **Mark month as checked**.

If the app week does not match and you cannot find why, keep running both
for another week — do not turn the Form off yet.

## 5. Turn off the Google Form

Only after a clean parallel week:

1. Open the Google Form → **Responses** tab → turn **Accepting responses**
   **off**. (Do not delete the form.)
2. Tell the driver: from today, app only. The Sinhala guide already says
   this; a short WhatsApp message is enough.
3. Keep the old Google Sheet exactly as it is, as an **archive**. Rename
   it if you like (e.g. add "— archive, do not edit"), but do not delete
   rows: it is your backup of the pre-app history.
4. From now on: Home each morning (missing yesterday → Remind on
   WhatsApp), Daily Income for pending rent, Check my data once a month
   against your own totals, and Settings → Backup → download a backup
   regularly.

## If something goes wrong later

- **Driver forgot his password:** Firebase console → Authentication →
  Users → ⋮ next to the driver → **Reset password** (or set a new one and
  tell him). His role and vehicle stay as they are.
- **Driver changed phone number:** Settings → Vehicles → KE0595 → update
  **Driver phone (WhatsApp)** → Save phone.
- **New driver:** create a new Firebase user + `users/{uid}` document as in
  step 1, set the old driver's `isActive` to `false` in Settings → Users &
  roles, and update the phone number on the vehicle.
- **A day was never sent and it is older than yesterday:** the driver
  cannot send it; add it yourself in Daily Income → the missing day → Add.
