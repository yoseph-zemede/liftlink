# LiftLink

A Telegram Mini App for tracking gym training, for trainees and the trainers who follow them.
The feature set follows [openGym](https://github.com/DuarteSantos8/openGym); this is a fresh implementation and
contains no openGym code or media.

## How it is deployed

```
Telegram  ->  https://<project>.vercel.app
                 |-- web app (static files, built from web/)
                 `-- /api/*  ->  one Vercel Function (Fastify, compiled to api/_server)  ->  hosted PostgreSQL (Neon)
```

Your Mini App URL is the project's **production domain**. It stays the same across deploys, so you set it in BotFather once.

## Deploy to Vercel (free)

**1. Create the bot.** In [@BotFather](https://t.me/BotFather) send `/newbot` and keep the **token** and **username**.
Decide your Mini App **short name** now (for example `liftlink`); you will type the same one in step 5.

**2. Create the database.** Make a free project at [neon.tech](https://neon.tech) (or add Neon from the Vercel
dashboard under Storage). Copy the connection string, preferably the **pooled** one (its host contains `-pooler`),
which suits serverless. It looks like `postgres://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require`.
The app creates its tables and starter exercises by itself on the first request.

**3. Put the project on Vercel.** Either:
- push this folder to a GitHub repo, then in Vercel choose **Add New → Project** and import it, or
- from this folder run `npx vercel` and follow the prompts (no GitHub needed).

Vercel reads `vercel.json`, so leave the framework as **Other** and don't change the build settings.

**4. Add environment variables** (Project → Settings → Environment Variables, for Production):

| Name | Value |
|---|---|
| `DATABASE_URL` | the Neon connection string |
| `BOT_TOKEN` | token from BotFather |
| `BOT_USERNAME` | bot username without the `@` |
| `MINIAPP_SHORT_NAME` | the short name from step 1 |

Deploy (or redeploy, since variables only apply to new deployments). Then open
`https://<project>.vercel.app/api/health`. Seeing `{"ok":true}` means the function started and reached the database.

**5. Register the Mini App.** In BotFather send `/newapp`, choose your bot, add a title, description and any
640×360 image, skip the GIF, paste `https://<project>.vercel.app`, and enter the same short name as in step 1.
Open `https://t.me/<bot_username>/<short_name>` on your phone.

**Your static URL.** `<project-name>.vercel.app` is permanent. Pick the project name carefully when importing; you can
rename it later under Settings → Domains. Use only this production address in BotFather, never the long
per-deployment preview links.

**If Telegram shows a Vercel login page.** Go to Settings → Deployment Protection and turn off Vercel Authentication
for production.

## Test the trainer and trainee flow

You need two Telegram accounts (yours plus a second account or a friend).
1. Both open the bot chat and press **Start** once. Telegram only lets a bot message people who have done this.
2. Trainer: Coach tab → **Invite a client** → send the link.
3. Trainee: open the link; they are linked immediately and control what the trainer sees.
4. Trainee: log and finish a workout. Trainer: Coach tab → open the client → read it and comment.

## Changing the code

- **Web app (`web/`)**: commit and push (or run `npx vercel --prod`). Vercel rebuilds it.
- **Server (`server/src/`)**: run `npm run build:api` first, then commit and push. The compiled copy in `api/_server`
  is what Vercel runs, so it must be committed along with your change.

## Run locally (optional, no Docker)

Needs Node 22.18+ and a PostgreSQL (local, or the same Neon database).

```bash
npm run setup
npm run build:web
cp server/.env.example server/.env     # Windows: copy server\.env.example server\.env
npm start                              # http://localhost:3000
npm test                               # unit tests, no database needed
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `/api/health` says "Server is not configured correctly" | Open the deployment's Logs in Vercel. Usually a missing or wrong `DATABASE_URL` or `BOT_TOKEN` |
| "Invalid Telegram credentials" | `BOT_TOKEN` must belong to the bot whose Mini App you opened |
| App loads but shows nothing | Check `/api/health` first; then the browser is likely caching an old build, so reopen the app |
| Invite link opens the bot but not the app | `MINIAPP_SHORT_NAME` must equal the short name in `/newapp`; redeploy after changing it |
| No bot notifications | The recipient has not pressed Start in the bot chat |
| First request after a quiet period is slow | Neon's free database sleeps when idle and wakes in about a second |
| Server change has no effect on Vercel | Run `npm run build:api` and commit `api/_server` |

## Layout

```
web/src                 React app: Workout, History, Coach
server/src/app.ts       REST API (Fastify)
server/src/vercel.ts    Vercel Function entry
server/src/training.ts  e1RM and PR rules (tested)
server/src/schema.ts    PostgreSQL schema, applied automatically
api/                    index.js entry + _server/ (compiled server, commit this)
vercel.json             build and routing settings
```

## Next up

1. Routine builder and weekly schedule, plus a screen for assigning routines to clients
2. Guided workout: prefill from last session, rest timer, Telegram's native main button
3. Stats: e1RM curves, heatmap, muscle map, body weight chart
4. Progress photos, gyms and plate math, imports from Strong/Hevy/FitNotes
