# Resolution Bingo

New Year's resolution bingo for a group of friends. Everyone writes 25 resolutions, a friend arranges them into a 5×5
card, and then you check in on your goals all year.

## How the game works

1. **Start a group.** One person creates the group and gets two links: an invite link for everyone, and a private
   personal link for themselves.
2. **Friends join** through the invite link and pick a name. There are no passwords. Each person gets their own
   personal link, and their phone remembers them. The invite link keeps working, so people can join later in the year.
3. **Everyone writes 25 resolutions**, with an optional tag on each. Drafts save as you type.
4. **Rate difficulty.** Once a list is submitted, friends rate each goal from 1 to 10.
5. **Hand out the lists.** The group's creator presses one button and every submitted list goes to another friend.
   Nobody gets their own list. In the first round everyone arranges exactly one card.
6. **Arrange.** Each person places their friend's 25 goals on the card, then locks it in. A bingo needs five in a row,
   so where the hard goals go matters.
7. **Play.** On your live card, tap a tile to post a check-in (on track, stalled or slipping) or stamp it as done.
   Tiles take a colour from recent check-ins, finished lines are detected as bingos, and everything shows up in the
   group feed.
8. **Late joiners** write their 25 and the creator hands out lists again. Only the new lists are assigned.

There is also a standings table (bingos, then goals done, with difficulty points only as a tiebreaker) and a "hardest
goals remaining" list, which drops goals as they are finished.

Each goal can be marked **one-off** ("run a marathon") or **ongoing** ("stretch four times a week"). Cards and the
hardest goals list can be filtered by kind. The group's creator can set the kind and tag of any submitted goal under
More, "Label and edit goals", without anyone having to resubmit. From the same screen the creator can change a goal's
wording even after lists are handed out. Only that goal's difficulty ratings are cleared, so friends rate just that
one again, and the change is posted in the feed. "Ask for new ratings" clears one goal's ratings without rewording it. A goal that is already stamped as done cannot be reworded.

Ongoing goals can only be stamped as done from a date the creator picks under More, so nobody finishes "stretch four
times a week" in January. It starts as December 31 of the group's year and can be changed at any time. One-off goals
and goals without a label can be stamped whenever they are finished.

## Reminders

Nothing here costs money or needs an API key.

- **In the app:** a banner when you have something to do or have not checked in for a week.
- **Calendar:** "Add a weekly calendar reminder" under More adds a repeating Sunday 6 pm event to any phone.
- **Notifications:** "Turn on notifications" under More. Every Sunday at 23:00 UTC the app notifies anyone who has not
  checked in for a week, has not written their list, or has a card to arrange. On an iPhone this only works after
  adding the site to the Home Screen.
- **Discord (optional):** paste a channel webhook address under More and the app posts weekly standings and who has
  gone quiet.

The group's creator can also press "Send this week's reminders now".

## Put it online

It runs as a single [Cloudflare Worker](https://developers.cloudflare.com/workers/) with a D1 database. Both are on
Cloudflare's free plan, which is far more than a friend group needs, and the site does not sleep or expire.

You need a free Cloudflare account and Node 20 or newer.

```bash
npm install
npx wrangler login        # opens a browser to connect your Cloudflare account
npm run deploy
```

The first deploy creates the database for you and prints the site's address, something like
`https://ny-resolution-bingo.<your-name>.workers.dev`. Open it, start your group, and send the invite link to your
friends. The app creates its own tables the first time it is opened.

If the deploy stops and asks for a database id instead of creating one, run
`npx wrangler d1 create ny-resolution-bingo`, paste the `database_id` it prints into `wrangler.jsonc` next to
`database_name`, and deploy again.

To deploy without a laptop, Cloudflare can also build from GitHub: in the dashboard choose Workers & Pages, create a
Worker by importing this repository, and use `npm run build` as the build command and `npx wrangler deploy` as the
deploy command.

### If you lose the creator's personal link

Friends who lose their link can get a new one from the creator, under More. If the creator loses theirs, make a new one
from a terminal:

```bash
node -e "const c=require('crypto');const t=c.randomBytes(20).toString('hex');console.log('your new link ends in /#/k/'+t);console.log('hash: '+c.createHash('sha256').update(t).digest('hex'))"
npx wrangler d1 execute ny-resolution-bingo --remote --command "UPDATE members SET token_hash='PASTE_HASH_HERE' WHERE is_admin=1"
```

## Run it on your own computer

```bash
npm install
npm run dev        # the app on http://localhost:5173, the API on http://localhost:8787
```

Local data lives in `.wrangler/state` and is separate from the real site.

```bash
npm test           # game rules: bingo lines, tile colours, who arranges whose card, reminders
npm run typecheck

# whole game, start to finish, against a local server with an empty database
rm -rf .wrangler/state
npx wrangler dev --port 8787     # in one terminal
npm run test:e2e                 # in another
```

## What is where

```
worker/        the API (Hono on a Cloudflare Worker)
  index.ts       every route
  schema.ts      the database tables, created on first use
  reminders.ts   the weekly reminder run
  push.ts        notifications
shared/        game rules and types used by both sides
src/           the web app (React)
public/        icons, web app manifest, service worker for notifications
tests/         unit tests and the end-to-end script
docs/          architecture notes
```

More detail is in [docs/architecture.md](docs/architecture.md).

## Good to know

- A personal link is the only thing standing between someone and an account. Treat it like a password.
- On an iPhone, an app added to the Home Screen keeps its own sign-in, separate from Safari, and links tapped in a
  message always open in Safari. If you add the app while signed in, it should open signed in. If it opens on the
  start page instead, paste your personal link (or an invite link) into the box there.
- Everyone in a group can read every submitted list, check-in and rating average. Individual ratings are private.
- One site holds up to 5 groups of up to 40 people each. Both numbers are constants at the top of `worker/index.ts`.
- Once a list has been handed out, only the group's creator can change its wording, one goal at a time. A card cannot
  be rearranged once it is locked in; until then the creator can pass an unarranged card to someone else.

## History

This started in December 2025 as a FastAPI + PostgreSQL + Redux learning build with password sign-in and AI-scored
check-ins. It was finished a year later with a smaller goal: something free and simple that a group of friends can
actually use. The original scaffold is in the first commit, and the day logs in `docs/day-logs` are from that build.
