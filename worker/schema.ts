import type { D1Database } from '@cloudflare/workers-types'

// The app creates its own tables the first time it runs, so deploying never
// needs a separate migration step. To change the schema later, add statements
// to a new entry in MIGRATIONS; each entry runs once, in order.
const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,

    `CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      year INTEGER NOT NULL,
      join_code TEXT NOT NULL UNIQUE,
      webhook_url TEXT,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id),
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      is_admin INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT,
      arranger_id INTEGER REFERENCES members(id),
      card_locked_at TEXT,
      last_seen_at TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS members_group_name ON members(group_id, name COLLATE NOCASE)`,

    `CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id),
      name TEXT NOT NULL
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS tags_group_name ON tags(group_id, name COLLATE NOCASE)`,

    // rating_*, signal, strength, update_count and last_update_at are kept up
    // to date on write so loading a group never has to scan ratings or updates.
    `CREATE TABLE IF NOT EXISTS resolutions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id),
      owner_id INTEGER NOT NULL REFERENCES members(id),
      list_pos INTEGER NOT NULL,
      text TEXT NOT NULL,
      tag_id INTEGER REFERENCES tags(id),
      tile_pos INTEGER,
      completed_at TEXT,
      rating_sum INTEGER NOT NULL DEFAULT 0,
      rating_count INTEGER NOT NULL DEFAULT 0,
      signal TEXT,
      strength REAL,
      update_count INTEGER NOT NULL DEFAULT 0,
      last_update_at TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS resolutions_group ON resolutions(group_id)`,
    `CREATE INDEX IF NOT EXISTS resolutions_owner ON resolutions(owner_id)`,

    `CREATE TABLE IF NOT EXISTS ratings (
      resolution_id INTEGER NOT NULL REFERENCES resolutions(id),
      rater_id INTEGER NOT NULL REFERENCES members(id),
      score INTEGER NOT NULL,
      PRIMARY KEY (resolution_id, rater_id)
    )`,
    `CREATE INDEX IF NOT EXISTS ratings_rater ON ratings(rater_id)`,

    // Everything that shows up in the feed. kind is one of:
    // update, done, bingo, card, joined, submitted.
    `CREATE TABLE IF NOT EXISTS updates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id),
      author_id INTEGER NOT NULL REFERENCES members(id),
      kind TEXT NOT NULL,
      resolution_id INTEGER REFERENCES resolutions(id),
      subject_id INTEGER REFERENCES members(id),
      text TEXT,
      status TEXT,
      line INTEGER,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS updates_group ON updates(group_id, id)`,
    `CREATE INDEX IF NOT EXISTS updates_resolution ON updates(resolution_id, id)`,

    `CREATE TABLE IF NOT EXISTS push_subs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL REFERENCES members(id),
      endpoint TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS push_subs_member ON push_subs(member_id)`,
  ],

  // One-off or ongoing. Null means nobody has labelled the goal yet.
  [`ALTER TABLE resolutions ADD COLUMN kind TEXT`],

  // The day ongoing goals can first be stamped as done. Null means the default.
  [`ALTER TABLE groups ADD COLUMN ongoing_from TEXT`],
]

let ready: Promise<void> | null = null

export function ensureSchema(db: D1Database): Promise<void> {
  if (!ready) {
    ready = migrate(db).catch((err) => {
      ready = null
      throw err
    })
  }
  return ready
}

async function schemaVersion(db: D1Database): Promise<number> {
  try {
    const row = await db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).first<{ value: string }>()
    return row ? Number(row.value) : 0
  } catch {
    return 0 // meta table does not exist yet
  }
}

async function migrate(db: D1Database): Promise<void> {
  for (let i = await schemaVersion(db); i < MIGRATIONS.length; i++) {
    try {
      // A batch is a transaction: either the whole step applies or none of it.
      await db.batch([
        ...MIGRATIONS[i].map((sql) => db.prepare(sql)),
        db
          .prepare(`INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
          .bind(String(i + 1)),
      ])
    } catch (err) {
      // Two visitors right after a deploy can both start the same step. If the
      // other one finished it, carry on; otherwise this is a real failure.
      if ((await schemaVersion(db)) <= i) throw err
    }
  }
}

export async function getMeta(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare(`SELECT value FROM meta WHERE key = ?`).bind(key).first<{ value: string }>()
  return row?.value ?? null
}

export async function setMeta(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(key, value)
    .run()
}
