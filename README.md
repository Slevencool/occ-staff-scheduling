# Oceanside Country Club — Staff Schedule & Lesson Booking

Mobile PWA for the tennis desk at Oceanside Country Club (Ormond Beach, America/New_York). Staff see their own week, acknowledge programming changes, and receive Web Push. Pros publish 60-minute lesson hours. Members book a pro without an account. Club programming always wins over an open lesson hour.

The visual system is the club design language: Fraunces and Plus Jakarta Sans, Club Pine, and the tokens in `src/tokens.css`.

## Run it locally

Node.js 22 or newer.

```bash
npm install
npm run icons
npm run dev
```

Open http://127.0.0.1:5173. The API listens on port 8787 and Vite proxies `/api`.

Production mode serves the built client from the API:

```bash
npm run build
npm start
```

Open http://127.0.0.1:8787. Copy `.env.example` to `.env` before a production-style run. The process reads `.env` without overriding variables that are already set.

The first boot creates `data/oceanside.db`, seeds the sample week of December 14–20, 2026, and writes a VAPID key pair to `data/vapid.json` when `VAPID_PUBLIC_KEY` is empty.

```bash
npm test
npm run typecheck
```

## Demo logins

One tap on the sign-in screen, or username plus PIN.

| Person | Username | PIN | Role |
| --- | --- | --- | --- |
| Dorian Porada | `dorian` | `2468` | Director of Tennis |
| Camille Ortiz | `camille` | `1357` | Tennis Controller |
| Sofia Laurent | `sofia` | `1111` | Teaching Pro |
| James Carter | `james` | `2222` | Teaching Pro |
| Marcus Lee | `marcus` | `3333` | Junior Coach |
| Priya Shah | `priya` | `4444` | Front Desk |
| Ana Rivera | `ana` | `5555` | Front Desk |

Member booking does not require a login: `/book` and `/book/sofia-laurent`.

An admin restores the sample week from Settings → Reset sample week (`POST /api/admin/reset-sample`). That keeps the VAPID key file and signs the same admin back in.

## What each role sees

- **Pro:** My Week, Lessons (availability), Alerts. My Week is only that pro’s assignments.
- **Coach and Front Desk:** My Week and Alerts. Front Desk can switch My Week to the court sheet (clinics, events, and desk coverage). Private lessons stay off that sheet.
- **Admin:** those screens plus Admin Hub. My Week is still only the admin’s own assignments. The hub is the master week.
- **Member:** the three-step booking flow, then a signed manage link. No staff navigation.

Permissions are enforced on the API, not only in the navigation.

## Scheduling, alerts, and push

The week is Monday–Sunday. Today is selected on open. Changed blocks show an Updated pill and a one-line note. Got it on an alert records an acknowledgement the director can count (“1 of 5 acknowledged”).

The service worker caches the app shell. The current week and the inbox are stored in IndexedDB. Offline, the sync pill reads “Offline · saved”, and acknowledgements queue until the phone is back online. When Web Push is unavailable, the inbox polls and the Alerts badge stays current.

Publishing a week notifies only the staff whose own visible schedule changed, with lines such as “Thu 3:30 PM Junior Match Play moved to 4:00 PM”. A programming-change alert can go to all staff, pros and coaches, the front desk, or specific people, as Standard or Urgent.

### Web Push

`GET /api/push/vapid-public-key` returns the public key. `POST /api/push/subscribe` stores a staff subscription, or a member subscription when the body includes a booking token. The service worker handles `push` and `notificationclick`, opening `data.url`.

iOS delivers web push only to a PWA installed from Safari (Share → Add to Home Screen → open from the home screen). Android Chrome can subscribe in the browser tab once the site is HTTPS. Leave the keys blank to generate them on first boot, or set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT`.

## Lesson booking

Pros open and close 60-minute hours from 8:00 to 6:00. Booked hours and Locked · club programming hours are computed on top of that preference, so closing the underlying hour is not required and the preference returns when the program moves.

A member picks a pro, an open hour, and a lesson type, then confirms with a name and an email or phone. The slot is reserved inside a SQLite `BEGIN IMMEDIATE` transaction. A second member gets `409 slot_taken` or `409 locked` and a fresh slot list.

The confirmation email uses the club HTML templates, attaches an `.ics` file, and includes signed manage links. Reply-To is the pro. Cancel and reschedule are POST requests on `/manage-booking/:token` (a GET never cancels, so mail prefetch is safe). Reschedule moves the lesson only if the new hour is still open.

If an admin places club programming over a confirmed lesson, the API returns `409 lesson_conflict` until the overlap is acknowledged. The booking stays, marked as needing a new time, and the pro gets an urgent alert. Admin can copy a text or email for the member, or release the hour, which cancels the lesson and tells the member.

### Notification preferences

Staff and members choose Push, Email, or Both for booking confirmations, the 24-hour reminder, the 2-hour reminder, and reschedules or cancellations. Staff defaults are both, both, push, and both. Members default to email. Programming alerts are in-app plus push when the person is subscribed, and they are not gated by the lesson toggles.

A phone number with no email disables the Email choice. Choosing Push or Both before permission is granted opens the Enable Push Reminders card. On iOS, that card shows the three Add to Home Screen steps until the app is installed.

Reminders are rows in `lesson_reminders` (24h and 2h). A worker in the server process sends due reminders every 30 seconds. `POST /api/reminders/run` does the same pass for an admin. A sent reminder is not sent again. Canceling drops pending reminders. Rescheduling moves the times that have not been sent.

## Email

`EMAIL_PROVIDER` is `dev`, `resend`, or `postmark`.

- **dev** writes the rendered HTML, plain text, and `.ics` into the `email_outbox` table. Admins open Email outbox from Settings and preview the message.
- **resend** needs `RESEND_API_KEY`.
- **postmark** needs `POSTMARK_SERVER_TOKEN`.

`EMAIL_FROM` defaults to `Oceanside Country Club Tennis <tennis@oceansidecountryclub.com>`. Templates live in `server/email/templates/` and match the club’s table-based HTML. User-entered names and notes are HTML-escaped. A provider failure is stored on the outbox row and does not roll back the booking.

## Deploy in about five minutes

The container listens on `PORT` (8787) and stores SQLite at `DATABASE_PATH`. Mount a persistent disk at `/data` or the sample week and push subscriptions disappear on every restart. Set `APP_URL` to the public HTTPS origin with no trailing slash. iOS and Android only allow Web Push and service-worker install on HTTPS.

### Render

1. Push this repo and create a Web Service from `render.yaml`, or point a Docker service at the Dockerfile.
2. The blueprint mounts a 1 GB disk at `/data` and checks `/api/health`.
3. Set `APP_URL` to the Render URL (`https://….onrender.com`).
4. Set `SESSION_SECRET` if the blueprint did not generate one.
5. For real mail, set `EMAIL_PROVIDER=resend` and `RESEND_API_KEY`. Leave VAPID blank for the first boot, then copy `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` from the disk (`/data/vapid.json`) into the environment so a new instance keeps the same keys.

### Railway

1. New project → Deploy from Dockerfile.
2. Add a volume mounted at `/data`.
3. Variables: `DATABASE_PATH=/data/oceanside.db`, `DATA_DIR=/data`, `SESSION_SECRET`, `APP_URL` (the Railway HTTPS domain), `EMAIL_PROVIDER`, `EMAIL_FROM`, and the VAPID and mail keys you want fixed.
4. The service must stay up for the 30-second reminder loop. Confirm `GET /api/health` returns `{ "ok": true, "service": "oceanside-staff" }`.

### Fly.io

```bash
fly launch --no-deploy
fly volumes create oceanside_data --size 1 --region iad
fly secrets set SESSION_SECRET="$(openssl rand -hex 32)" APP_URL="https://oceanside-staff.fly.dev"
fly deploy
```

`fly.toml` forces HTTPS, checks `/api/health`, and mounts `oceanside_data` at `/data`. Set `EMAIL_PROVIDER` and the provider key with `fly secrets set` when you leave the dev outbox.

After any of the three, open the site over HTTPS on a phone, sign in as Sofia, and turn on alerts. On an iPhone, add the site to the Home Screen first or the push card stays on the install steps.
