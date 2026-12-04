# LiftLink

A Telegram Mini App for tracking gym training, for trainees and the trainers who follow them.
The feature set follows [openGym](https://github.com/DuarteSantos8/openGym); this is a fresh implementation and
contains no openGym code or media.

You need three free things: a **Telegram bot**, a **PostgreSQL database** (Neon), and a **host** for the app
(Render recommended; Vercel and your own computer with ngrok also work).

## Step 1. Create the bot

In [@BotFather](https://t.me/BotFather) send `/newbot` and keep the **token** and the bot's **username**.
Choose your Mini App **short name** now (for example `liftlink`). You will enter the same one in step 4.
(You do not look it up anywhere: you invent it.)

## Step 2. Create the database

Make a free project at [neon.tech](https://neon.tech) and copy the connection string. It looks like
`postgres://user:pass@ep-xxx.region.aws.neon.tech/neondb?sslmode=require`. Tables and starter exercises are
created automatically on first start.

## Step 3a. Host it on Render (recommended)

Render runs the app as an ordinary always-on Node server, which is how it was designed.

1. Push this folder to a GitHub repository.
2. On [render.com](https://render.com): **New → Blueprint**, pick the repo. Render reads `render.yaml`.
3. When asked, enter the four values: `DATABASE_URL`, `BOT_TOKEN`, `BOT_USERNAME`, `MINIAPP_SHORT_NAME`.
4. Wait for the first deploy. Your address is `https://liftlink.onrender.com` (or similar; Render shows it).
5. Open `https://<your-address>/api/health`. `{"ok":true}` means the server is up. Any startup problem is
   printed in the service's **Logs** tab.

Free-tier behaviour to expect: the service **sleeps after 15 minutes without traffic** and takes about a minute to wake
on the next open (Telegram will just show a loading screen). That is fine for testing. Using Neon for the database
avoids Render's own free database, which expires after 30 days.

## Step 3b. Or host it on Vercel

Works the same way but runs as a serverless function. Import the repo, leave the framework as **Other**, add the four
environment variables, redeploy. Check `https://<project>.vercel.app/api/health`: on a startup problem it now prints
a plain-language reason. If Telegram shows a Vercel login page, turn off Vercel Authentication for production
(Settings → Deployment Protection).

## Step 3c. Or run it on your own computer with ngrok

```bash
npm run setup && npm run build:web
cp server/.env.example server/.env      # Windows: copy server\.env.example server\.env
npm start                               # http://localhost:3000   (needs Node 22.18+)
ngrok http 3000                         # use ngrok's free static domain so the URL never changes
```

## Step 4. Register the Mini App

In BotFather send `/newapp`, choose your bot, give a title and description, upload any 640×360 image, send `/empty`
for the GIF, paste your app address (`https://...`), and enter the short name from step 1.
Open `https://t.me/<bot_username>/<short_name>` on your phone. Always open it from this link, not from the website address.

## Test the trainer and trainee flow

You need two Telegram accounts (yours plus a second account or a friend).
1. Both open the bot chat and press **Start** once. Telegram only lets a bot message people who have done this.
2. Trainer: Coach tab → **Invite a client** → send the link.
3. Trainee: open the link; they are linked immediately and control what the trainer sees.
4. Trainee: log and finish a workout. Trainer: Coach tab → open the client → read it and comment.

## Changing the code

- **Web app (`web/`)**: commit and push. The host rebuilds it.
- **Server (`server/src/`)**: run `npm run build:api` first, then commit and push. The compiled copy in `api/_server`
  is what the hosts run, so it must be committed with your change.
- `npm test` runs the unit tests (no database needed).

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Missing environment variable X" | Add X in the host's environment settings and redeploy |
| "Invalid Telegram credentials" | `BOT_TOKEN` must belong to the bot whose Mini App you opened |
| "Opened inside Telegram: no" | You used the website address. Open `https://t.me/<bot>/<short_name>` instead |
| Render app takes a minute to open | Free services sleep when idle; wait for it to wake |
| Invite link opens the bot but not the app | `MINIAPP_SHORT_NAME` must equal the short name from `/newapp` |
| No bot notifications | The recipient has not pressed Start in the bot chat |
| Server change has no effect | Run `npm run build:api` and commit `api/_server` |

## Layout

```
web/src                 React app: Workout, History, Coach
server/src/app.ts       REST API (Fastify) and hosting of the built web app
server/src/index.ts     Normal server entry (Render, local)
server/src/vercel.ts    Vercel Function entry
server/src/training.ts  e1RM and PR rules (tested)
server/src/schema.ts    PostgreSQL schema, applied automatically
api/_server/            compiled server (commit this)
render.yaml, vercel.json  host settings
```

## Design

The look comes from the gym itself: the palette is competition weight plates (blue is the one accent, yellow marks
records), headings and numbers use Barlow Condensed and text uses Barlow (loaded from Google Fonts, with system fonts as
a fallback), and each set's tick is a plate that fills in when done. Light or dark follows Telegram. Colours and
spacing are tokens at the top of `web/src/styles.css`.

## What the app does today

**First run**
- New users are asked whether they are here to train or are a trainer, then for their gym name, location and
  weight unit. Nothing else is shown until that is done, so every trainer and client has a gym and location next to
  their name. People who were already using the app are asked once, the next time they open it.
- Anyone can become a trainer later in Settings. A trainer with active clients cannot switch back until those
  coaching links are ended. Only trainers can send invites; anyone can accept one.

**Trainee**
- Train tab: today's routine is one tap away, prefilled with what you lifted last time. Warm-up sets (tap the set number)
  never count toward records. A rest timer starts when you finish a working set. Finished workouts are saved on the
  device first, so a dropped connection never loses one, and a summary shows any new personal records.
- Plan tab: build routines with sets, target reps/weight, rest time and a weekday; edit, reorder and delete them.
  Pick a progression per exercise. "Add weight when all reps are hit" prefills the next session one step heavier once
  you reached every target rep on every working set (miss one and you repeat the weight). "Rep range" works inside a
  range such as 8 to 12: the weight stays until you hit the top on every set, then goes up and the reps start again at
  the bottom.
- Deload: tick "Deload session" before starting a routine for a session 10% lighter with one working set fewer. It is
  tagged in your history, and your next normal session carries on from your last normal one, so a deload never resets
  your progress.
  Routines assigned by a trainer show up here too.
- Progress tab: weekly activity, 30-day totals, personal records, a strength chart per lift (estimated 1RM, or reps for
  bodyweight moves), workout history, and a body-weight trend and a photo timeline.
- While logging a weighted set, tapping the weight shows which plates go on each side of the bar
  (for example "Per side: 25 + 5 + 1.25"), or the closest weight your plates can make.
- Settings tab: kg or lb, bar weight and the plates your gym has (saved on the device).
- Import from Strong, Hevy or FitNotes (CSV): you see what was found and confirm before anything is saved. Exercises
  that match by name are reused, the rest are added as your own. Importing the same file twice adds nothing, and imported
  workouts count towards history and charts but never as new records. Export gives you every set as a CSV.
- Progress photos: add a photo (resized on your phone, stored in your database) and browse a dated grid. Photos are
  private unless you switch on "Progress photos" for a trainer in the Coach tab. Limit: 150 photos each.
- Settings tab: your profile, trainer mode, and exactly what each trainer can see (workouts, body weight, photos),
  which you can change or end at any time.

**Trainer**
- Invite clients with a link (Clients tab) and see who trained this week. Opening a client shows the same Overview, Lifts, History and
  Body screens the trainee sees (read-only), limited to what that client has chosen to share. You can comment on any workout.
- Assign any of your routines to a client; it is copied to them, so later edits never rewrite their history.
- The bot messages you when a client finishes a workout or sets a record.

## Next up

1. Side-by-side photo comparison
2. Multi-week programs (a plan that changes week by week)
3. Multiple gym profiles (different bars and plates per gym)
4. Apple Health body-weight import
5. Trainer notes per client, supersets, exercise media
