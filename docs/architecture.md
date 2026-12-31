# Architecture

Resolution Bingo is one deployable unit: a Cloudflare Worker that serves a React single-page app and a JSON API, backed
by a D1 (SQLite) database. A weekly cron trigger on the same Worker sends reminders.

```
phone browser ──► Worker ──┬─► static files (the React build in dist/)
                           ├─► /api/*  (Hono routes in worker/index.ts) ──► D1
                           └─► weekly cron ──► reminders (push, Discord)
```

## Why this shape

The original plan was FastAPI, PostgreSQL and a separately hosted React app. For a small friend group that means three
things to host, and the free options for it either go to sleep or delete the database after a few weeks. A Worker with
D1 is free at this size, always on, has scheduled jobs built in, and deploys with one command.

## Sign-in

There are no passwords.

- A group has a **join code**, used in the invite link `/#/join/<code>`. It stays valid so people can join late. The
  creator can replace it.
- Each member has a **personal token**, used in their personal link `/#/k/<token>`. Opening the link stores the token
  in the browser's local storage and removes it from the address bar. Every API call sends it as
  `Authorization: Bearer <token>`.
- The database stores only a SHA-256 hash of each token, so a copy of the database does not contain working links.
- The creator can issue a new link for a member who lost theirs; the old one stops working.

Links live after the `#` in the address, which browsers do not send to the server, so tokens never appear in request
logs.

## Data

Tables are created by `worker/schema.ts` on first use; there is no separate migration step. Later changes are extra
entries in its `MIGRATIONS` list, applied once each on the first request after a deploy.

| Table | What it holds |
| --- | --- |
| `groups` | name, year, join code, optional Discord webhook |
| `members` | name, token hash, creator flag, when the list was submitted, who arranges their card, when it was locked |
| `resolutions` | text, tag, kind (one-off, ongoing or not labelled), position in the list, position on the card, when completed, plus cached rating and check-in summaries |
| `ratings` | one difficulty score per rater per resolution |
| `updates` | everything in the feed: check-ins, done tiles, bingos, cards going live, joins, submitted lists |
| `tags` | per-group tags, seeded with defaults |
| `push_subs` | notification subscriptions |
| `meta` | schema version, the site's address, the notification signing key |

`resolutions` keeps `rating_sum`, `rating_count`, `signal`, `strength`, `update_count` and `last_update_at` up to date
whenever a rating or check-in is written. That way loading a group reads about a thousand rows at most, instead of
scanning every rating and check-in, which keeps the app well inside D1's free daily limits.

## One request for the whole group

`GET /api/state` returns the group, its members, tags, every submitted resolution and the caller's own ratings. The web
app works everything else out from that (cards, standings, what you still have to do) in `src/derive.ts`. Drafts are
only visible to their author. The app reloads state after each action and whenever it comes back to the foreground;
there is no polling and no live connection.

## Game rules

The rules are pure functions in `shared/logic.ts`, used by both the API and the web app, and covered by unit tests.

- **Who arranges whose card** (`assignArrangers`). In the first round everyone is put in one random loop, so each
  person arranges exactly one card and never their own. In later rounds each new list goes to whoever is arranging the
  fewest cards.
- **Bingo lines** (`completedLines`). Twelve lines: five rows, five columns, two diagonals. When a tile is stamped, the
  API compares lines before and after and posts a feed item for each new one. Undoing a tile removes them again.
- **Ongoing goals**. `groups.ongoing_from` is the first day they can be stamped (December 31 of the group's year when
  not set). The API enforces it, using the date in the visitor's own time zone. Stamps made earlier are never removed.
- **Tile colour** (`momentum`). The last five check-ins are weighted by recency (1, 0.7, 0.5, 0.35, 0.25) with on
  track = +1, stalled = 0, slipping = −1. Above +0.25 the tile is green, below −0.25 red, otherwise yellow. Strength
  (how saturated the colour is) grows with how clear the direction is and with the number of check-ins, up to three.

Check-in status is chosen by the person posting. The original plan had an AI model classify each check-in; that was
dropped to keep the running cost at zero. `momentum` is the only place that would change to bring it back.

## Reminders

`worker/reminders.ts` runs every Sunday at 23:00 UTC and on demand from the creator's "send reminders now" button. For
each group it works out who has something waiting (no list yet, a card to arrange, or no check-in for seven days), and:

- sends each of those people a push notification if they turned notifications on, and
- posts a digest to the group's Discord webhook if one is set.

Push notifications are sent with an empty body. That needs only a signed VAPID token and no message encryption, so
there is no dependency on a push library or a paid service. The service worker (`public/sw.js`) supplies the wording.
The VAPID key pair is generated on first use and stored in `meta`. Subscriptions that the push service reports as gone
are deleted.

The calendar reminder is a plain `.ics` file from `GET /api/reminder.ics` with a weekly repeating event.

## Limits that shaped the code

Cloudflare's free plan allows 50 database queries and 50 outgoing requests per Worker run. Routes use `db.batch` to
group writes, the reminder run handles at most 5 groups and 30 notifications per group, and group and member counts
are capped (5 groups per site, 40 members per group).

## Not built

- Photos or other media in check-ins
- Reactions and comments on feed posts
- Email reminders (they need a sending domain)
- Members editing their own list after it is handed out (the creator can reword single goals), or rearranging a card
  after it is locked
