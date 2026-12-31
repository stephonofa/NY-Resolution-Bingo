import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GOAL_KINDS, MAX_RESOLUTION_LENGTH, lineName, longDate, type GoalKind } from '../shared/logic.ts'
import type { FeedItem, MemberInfo, ResolutionInfo } from '../shared/types.ts'
import { api, copyText, disablePush, enablePush, inviteLink, personalLink, pushEnabled } from './api.ts'
import { cardOf, listOf, memberById, memberStatus, plural, statsOf, submittedGoals, timeAgo, unratedFor } from './derive.ts'
import { BingoCard, KIND_LABEL, KindFilter, Mark, Notice, STATUS_LABEL, STATUS_SIGNAL, useGroup } from './ui.tsx'
import { HandOut, Legend, doneOf, TileSheet, winningTiles } from './CardTab.tsx'

// ------------------------------------------------------------ friends

export function FriendsTab() {
  const { state } = useGroup()
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'member'; id: number } | { kind: 'rate' }>({ kind: 'list' })
  const toRate = unratedFor(state).length

  if (view.kind === 'rate') return <RateQueue onClose={() => setView({ kind: 'list' })} />
  if (view.kind === 'member') {
    const member = memberById(state, view.id)
    if (member) return <MemberView member={member} onClose={() => setView({ kind: 'list' })} />
  }

  const others = state.members.filter((m) => m.id !== state.me.id)
  return (
    <section>
      <h2 className="section-title">Friends</h2>
      {toRate > 0 && (
        <Notice tone="todo">
          <p>
            <strong>{plural(toRate, 'goal')} to rate.</strong> Your difficulty ratings decide how many points a finished
            goal is worth.
          </p>
          <button className="btn btn-primary" onClick={() => setView({ kind: 'rate' })}>
            Rate goals
          </button>
        </Notice>
      )}
      {others.length === 0 && <p className="muted">Nobody else has joined yet. Send the invite link from More.</p>}
      <ul className="member-list">
        {others.map((m) => (
          <li key={m.id}>
            <button type="button" className="member-row" onClick={() => setView({ kind: 'member', id: m.id })}>
              <MiniCard member={m} />
              <span>
                <strong>{m.name}</strong>
                <span className="muted small">{memberStatus(state, m)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function MiniCard({ member }: { member: MemberInfo }) {
  const { state } = useGroup()
  const card = member.cardLocked ? cardOf(state, member.id) : null
  return (
    <span className="mini" aria-hidden="true">
      {Array.from({ length: 25 }, (_, i) => {
        const tile = card?.[i]
        const cls = !tile ? 'mini-empty' : tile.completedAt ? 'mini-done' : tile.signal ? `mini-${tile.signal}` : 'mini-quiet'
        return <i key={i} className={cls} />
      })}
    </span>
  )
}

function MemberView({ member, onClose }: { member: MemberInfo; onClose: () => void }) {
  const { state } = useGroup()
  const [openId, setOpenId] = useState<number | null>(null)
  const [kind, setKind] = useState<GoalKind | null>(null)
  const card = member.cardLocked ? cardOf(state, member.id) : null
  const list = listOf(state, member.id)
  const stats = statsOf(state, member.id)

  return (
    <section>
      <button type="button" className="link back" onClick={onClose}>
        All friends
      </button>
      <div className="card-summary">
        <h2 className="section-title">{member.name}</h2>
        {card && (
          <p>
            <strong>{stats.done}</strong> of 25 done
            {stats.lines.length > 0 && (
              <>
                , <strong className="bingo-word">{plural(stats.lines.length, 'bingo')}</strong>
              </>
            )}
          </p>
        )}
      </div>
      {!card && <p className="muted">{memberStatus(state, member)}.</p>}
      {card && (
        <>
          <KindFilter goals={card} value={kind} onChange={setKind} detail={doneOf} />
          <BingoCard tiles={card} onTile={(t) => setOpenId(t.id)} winning={winningTiles(stats.lines)} onlyKind={kind} />
          <Legend />
        </>
      )}
      {!card && list.length > 0 && (
        <>
          <p className="muted small">Tap a goal to rate how hard it is.</p>
          <ul className="goal-list">
            {list.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpenId(r.id)}>
                  <span>{r.text}</span>
                  <span className="muted small">{state.myRatings[r.id] ? `You: ${state.myRatings[r.id]}` : 'Rate'}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {openId !== null && <TileSheet tileId={openId} onClose={() => setOpenId(null)} />}
    </section>
  )
}

function RateQueue({ onClose }: { onClose: () => void }) {
  const { state, refresh, toast } = useGroup()
  // The queue is fixed when the screen opens, so it does not jump around while rating.
  const queue = useMemo(() => unratedFor(state), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const current: ResolutionInfo | undefined = queue[index]

  const close = () => {
    refresh()
    onClose()
  }
  const rate = async (score: number) => {
    if (!current) return
    setBusy(true)
    try {
      await api('PUT', `/resolutions/${current.id}/rating`, { score })
      setIndex((i) => i + 1)
    } catch (err) {
      toast((err as Error).message, 'error')
    }
    setBusy(false)
  }

  return (
    <section>
      <button type="button" className="link back" onClick={close}>
        All friends
      </button>
      <h2 className="section-title">Rate goals</h2>
      {current ? (
        <div className="panel rate-card">
          <p className="muted small">
            {index + 1} of {queue.length}, from {memberById(state, current.ownerId)?.name}
          </p>
          <p className="rate-goal">{current.text}</p>
          <p id="queue-label">How hard is this? 1 is easy, 10 is brutal.</p>
          <div className="rating-row" role="group" aria-labelledby="queue-label">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" className="rate" disabled={busy} onClick={() => rate(n)}>
                {n}
              </button>
            ))}
          </div>
          <button type="button" className="link" onClick={() => setIndex((i) => i + 1)}>
            Skip this one
          </button>
        </div>
      ) : (
        <div className="panel">
          <p>
            <strong>All rated.</strong> New goals show up here when more friends submit their lists.
          </p>
          <button className="btn btn-primary" onClick={close}>
            Done
          </button>
        </div>
      )}
    </section>
  )
}

// ------------------------------------------------------------ feed

export function FeedTab() {
  const { state, refresh, toast } = useGroup()
  const [items, setItems] = useState<FeedItem[] | null>(null)
  const [more, setMore] = useState(false)
  const [who, setWho] = useState<number | ''>('')
  const [tagId, setTagId] = useState<number | ''>('')
  const [openId, setOpenId] = useState<number | null>(null)

  const load = useCallback(
    async (before?: number) => {
      try {
        const data = await api<{ items: FeedItem[]; more: boolean }>('GET', `/feed${before ? `?before=${before}` : ''}`)
        setItems((old) => (before && old ? [...old, ...data.items] : data.items))
        setMore(data.more)
      } catch (err) {
        toast((err as Error).message, 'error')
        setItems((old) => old ?? [])
      }
    },
    [toast],
  )
  useEffect(() => {
    load()
  }, [load, state.now])

  // The feed can be newer than the rest of the page: a friend may have joined
  // since it loaded. Reload the group once per unknown person to get their name.
  const askedFor = useRef(new Set<number>())
  useEffect(() => {
    const unknown = (items ?? []).filter((i) => !memberById(state, i.authorId) && !askedFor.current.has(i.authorId))
    if (unknown.length === 0) return
    unknown.forEach((i) => askedFor.current.add(i.authorId))
    refresh()
  }, [items, state, refresh])

  const resolutions = useMemo(() => new Map(state.resolutions.map((r) => [r.id, r])), [state.resolutions])
  const shown = (items ?? []).filter((item) => {
    if (who !== '' && item.authorId !== who) return false
    if (tagId !== '' && resolutions.get(item.resolutionId ?? -1)?.tagId !== tagId) return false
    return true
  })

  return (
    <section>
      <h2 className="section-title">Feed</h2>
      <div className="filters">
        <select value={who} onChange={(e) => setWho(e.target.value ? Number(e.target.value) : '')} aria-label="Show posts from">
          <option value="">Everyone</option>
          {state.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <select value={tagId} onChange={(e) => setTagId(e.target.value ? Number(e.target.value) : '')} aria-label="Show tag">
          <option value="">All tags</option>
          {state.tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      {items === null && <p className="muted">Loading…</p>}
      {items !== null && shown.length === 0 && (
        <p className="muted">{items.length === 0 ? 'Nothing here yet. Check-ins show up as soon as cards go live.' : 'No posts match those filters.'}</p>
      )}
      <ul className="feed">
        {shown.map((item) => {
          const author = memberById(state, item.authorId)?.name ?? 'Someone'
          const goal = item.resolutionId ? resolutions.get(item.resolutionId) : undefined
          const open = goal ? () => setOpenId(goal.id) : undefined
          return (
            <li key={item.id} className={`feed-item feed-${item.kind}`}>
              <div className="feed-head">
                <strong>{author}</strong>
                <span className="muted small">{timeAgo(item.createdAt, state.now)}</span>
              </div>
              {item.kind === 'update' && (
                <>
                  <p className="feed-status">
                    <Mark signal={STATUS_SIGNAL[item.status!]} /> {STATUS_LABEL[item.status!]}
                  </p>
                  <p>{item.text}</p>
                  {goal && (
                    <button type="button" className="feed-goal" onClick={open}>
                      {goal.text}
                    </button>
                  )}
                </>
              )}
              {item.kind === 'done' && (
                <>
                  <p><i className="legend-blot" /> Finished a goal</p>
                  {goal && (
                    <button type="button" className="feed-goal" onClick={open}>
                      {goal.text}
                    </button>
                  )}
                </>
              )}
              {item.kind === 'bingo' && <p className="feed-bingo">Bingo! Finished {lineName(item.line ?? 0)}.</p>}
              {item.kind === 'card' && <p>Locked in {memberById(state, item.subjectId)?.name ?? 'a friend'}'s card. It is live.</p>}
              {item.kind === 'joined' && <p>{memberById(state, item.authorId)?.isAdmin ? 'Started the group.' : 'Joined the group.'}</p>}
              {item.kind === 'submitted' && <p>Submitted their 25.</p>}
              {item.kind === 'edited' && (
                <>
                  <p>
                    Changed the wording of one of{' '}
                    {item.subjectId === item.authorId ? 'their own' : `${memberById(state, item.subjectId)?.name ?? 'a friend'}'s`} goals.
                  </p>
                  {goal && (
                    <button type="button" className="feed-goal" onClick={open}>
                      {goal.text}
                    </button>
                  )}
                </>
              )}
            </li>
          )
        })}
      </ul>
      {more && items && items.length > 0 && (
        <button className="btn" onClick={() => load(items[items.length - 1].id)}>
          Show older posts
        </button>
      )}
      {openId !== null && <TileSheet tileId={openId} onClose={() => setOpenId(null)} />}
    </section>
  )
}

// ------------------------------------------------------------ ranks

export function RanksTab() {
  const { state } = useGroup()
  const [openId, setOpenId] = useState<number | null>(null)
  const standings = state.members
    .filter((m) => m.cardLocked)
    .map((m) => ({ member: m, stats: statsOf(state, m.id) }))
    .sort((a, b) => b.stats.lines.length - a.stats.lines.length || b.stats.done - a.stats.done || b.stats.points - a.stats.points)
  const [kind, setKind] = useState<GoalKind | null>(null)
  const rated = state.resolutions.filter((r) => r.ratingAvg !== null)
  const remaining = rated.filter((r) => !r.completedAt)
  const hardest = remaining
    .filter((r) => !kind || r.kind === kind)
    .sort((a, b) => b.ratingAvg! - a.ratingAvg! || b.ratingCount - a.ratingCount)
    .slice(0, 10)

  return (
    <section>
      <h2 className="section-title">Standings</h2>
      {standings.length === 0 ? (
        <p className="muted">Standings start once the first card is live.</p>
      ) : (
        <>
          <table className="standings">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Bingos</th>
                <th scope="col">Done</th>
                <th scope="col">Points</th>
              </tr>
            </thead>
            <tbody>
              {standings.map(({ member, stats }) => (
                <tr key={member.id} className={member.id === state.me.id ? 'is-me' : undefined}>
                  <th scope="row">{member.name}</th>
                  <td>{stats.lines.length}</td>
                  <td>{stats.done}</td>
                  <td>{stats.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            Ranked by bingos, then goals done. Points add up the difficulty your friends gave each finished goal; an
            unrated goal counts as 5.
          </p>
        </>
      )}

      <h2 className="section-title">Hardest goals remaining</h2>
      <KindFilter goals={remaining} value={kind} onChange={setKind} />
      {hardest.length === 0 ? (
        <p className="muted">
          {rated.length === 0
            ? "Nothing rated yet. Rate your friends' goals under Friends."
            : kind && remaining.length > 0
              ? `No rated ${KIND_LABEL[kind].toLowerCase()} goals left.`
              : 'Every rated goal is done.'}
        </p>
      ) : (
        <ol className="hardest">
          {hardest.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setOpenId(r.id)}>
                <span className="hardest-score">{r.ratingAvg}</span>
                <span>
                  {r.text}
                  <span className="muted small">
                    {memberById(state, r.ownerId)?.name}
                    {!kind && r.kind ? `, ${KIND_LABEL[r.kind].toLowerCase()}` : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {openId !== null && <TileSheet tileId={openId} onClose={() => setOpenId(null)} />}
    </section>
  )
}

// ------------------------------------------------------------ more

export function MoreTab({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const { state, run, toast } = useGroup()
  const [pushOn, setPushOn] = useState<boolean | null>(null)
  const [name, setName] = useState(state.me.name)
  const [labelling, setLabelling] = useState(false)
  const invite = inviteLink(state.group.joinCode)

  useEffect(() => {
    pushEnabled().then(setPushOn, () => setPushOn(false))
  }, [])

  const copy = async (text: string, what: string) => toast((await copyText(text)) ? `${what} copied` : `Could not copy. Select the ${what.toLowerCase()} and copy it by hand.`)
  const share = async () => {
    try {
      await navigator.share({ title: 'Resolution Bingo', text: `Join ${state.group.name} on Resolution Bingo`, url: invite })
    } catch {
      /* closed the share sheet */
    }
  }
  const togglePush = async () => {
    try {
      if (pushOn) {
        await disablePush()
        setPushOn(false)
        toast('Notifications are off on this device')
      } else {
        await enablePush()
        setPushOn(true)
        toast('Notifications are on for this device')
      }
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  if (labelling && state.me.isAdmin) return <LabelGoals onClose={() => setLabelling(false)} />

  return (
    <section>
      <h2 className="section-title">Invite friends</h2>
      <div className="panel">
        <p>Anyone with this link can join, now or later in the year. Late joiners get their card in the next round.</p>
        <input className="link-box" readOnly value={invite} onFocus={(e) => e.target.select()} aria-label="Invite link" />
        <div className="button-row">
          <button className="btn btn-primary" onClick={() => copy(invite, 'Invite link')}>
            Copy invite link
          </button>
          {'share' in navigator && (
            <button className="btn" onClick={share}>
              Share
            </button>
          )}
        </div>
      </div>

      <h2 className="section-title">Reminders</h2>
      <div className="panel">
        <p>
          Every Sunday evening, the app nudges anyone who has not checked in for a week or still has something to do.
        </p>
        <div className="button-row">
          <button className="btn" onClick={togglePush} disabled={pushOn === null}>
            {pushOn ? 'Turn off notifications' : 'Turn on notifications'}
          </button>
          <a className="btn" href="/api/reminder.ics">
            Add a weekly calendar reminder
          </a>
        </div>
        <p className="muted small">
          On an iPhone, notifications only work after you add this page to your Home Screen (Share, then Add to Home
          Screen) and open it from there. The calendar reminder works everywhere.
        </p>
      </div>

      <h2 className="section-title">You</h2>
      <div className="panel">
        <p>Your personal link signs you in on any device. Do not share it; anyone who has it can post as you.</p>
        <p className="muted small">
          An app added to an iPhone Home Screen keeps its own sign-in. If it asks you to start a group, copy your
          personal link here, open the app, and paste the link on its first screen.
        </p>
        <button className="btn" onClick={() => copy(personalLink(token), 'Personal link')}>
          Copy my personal link
        </button>
        <div className="inline-form">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} aria-label="Your name" />
          <button className="btn" disabled={!name.trim() || name.trim() === state.me.name} onClick={() => run(() => api('PATCH', '/me', { name }), 'Name changed')}>
            Change name
          </button>
        </div>
        <button
          className="link"
          onClick={() => {
            if (window.confirm('Sign out on this device? You will need your personal link to get back in.')) onSignOut()
          }}
        >
          Sign out on this device
        </button>
      </div>

      {state.me.isAdmin && <AdminPanel onLabel={() => setLabelling(true)} />}
    </section>
  )
}

/** The group's creator can set the kind and tag of any submitted goal. */
function LabelGoals({ onClose }: { onClose: () => void }) {
  const { state, refresh, toast } = useGroup()
  const [who, setWho] = useState<number | ''>('')
  const [show, setShow] = useState<'todo' | 'all'>(() => (submittedGoals(state).some((r) => !r.kind) ? 'todo' : 'all'))
  const [newTag, setNewTag] = useState('')
  // Changes show straight away; the rest of the app catches up on leaving.
  const [edits, setEdits] = useState<Record<number, Partial<Pick<ResolutionInfo, 'kind' | 'tagId' | 'text' | 'ratingAvg' | 'ratingCount'>>>>({})
  // The goal whose wording is being changed, if any.
  const [wording, setWording] = useState<{ id: number; text: string; rerate: boolean; busy: boolean } | null>(null)
  const goals = submittedGoals(state).map((r) => ({ ...r, ...edits[r.id] }))
  const left = goals.filter((r) => !r.kind).length
  // The list is fixed when a filter is picked, so goals do not jump away as they are labelled.
  const [ids, setIds] = useState<number[]>(() => goals.filter((r) => show === 'all' || !r.kind).map((r) => r.id))
  const pick = (nextWho: number | '', nextShow: 'todo' | 'all') => {
    setWho(nextWho)
    setShow(nextShow)
    setIds(goals.filter((r) => (nextWho === '' || r.ownerId === nextWho) && (nextShow === 'all' || !r.kind)).map((r) => r.id))
  }
  const byId = new Map(goals.map((r) => [r.id, r]))
  const shown = ids.map((id) => byId.get(id)).filter((r) => r !== undefined)
  const owners = state.members.filter((m) => m.submitted)

  // Leaving reloads the group. A save that is still on its way at that moment
  // would be missed, so it reloads once more when it lands.
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      refresh()
    }
  }, [refresh])

  const change = async (goal: ResolutionInfo, patch: Partial<Pick<ResolutionInfo, 'kind' | 'tagId'>>) => {
    const before = { kind: goal.kind, tagId: goal.tagId }
    setEdits((e) => ({ ...e, [goal.id]: { ...e[goal.id], ...patch } }))
    try {
      await api('PATCH', `/admin/resolutions/${goal.id}`, patch)
      if (gone.current) await refresh()
    } catch (err) {
      // Put back only what this change touched.
      const undo = Object.fromEntries(Object.keys(patch).map((k) => [k, before[k as 'kind' | 'tagId']]))
      setEdits((e) => ({ ...e, [goal.id]: { ...e[goal.id], ...undo } }))
      toast((err as Error).message, 'error')
    }
  }
  const saveWording = async () => {
    if (!wording) return
    setWording({ ...wording, busy: true })
    try {
      const result = await api<{ reworded: boolean }>('PATCH', `/admin/resolutions/${wording.id}`, { text: wording.text, rerate: wording.rerate })
      if (result.reworded) {
        const text = wording.text.replace(/\s+/g, ' ').trim()
        setEdits((e) => ({ ...e, [wording.id]: { ...e[wording.id], text, ...(wording.rerate ? { ratingAvg: null, ratingCount: 0 } : {}) } }))
        await refresh()
        toast(wording.rerate ? 'Goal changed. Friends will be asked to rate it again.' : 'Goal changed')
      }
      setWording(null)
    } catch (err) {
      setWording((w) => (w ? { ...w, busy: false } : w))
      toast((err as Error).message, 'error')
    }
  }
  const askAgain = async (goal: ResolutionInfo) => {
    if (!window.confirm(`Clear the ratings on "${goal.text}" and ask friends to rate it again?`)) return
    try {
      await api('PATCH', `/admin/resolutions/${goal.id}`, { rerate: true })
      setEdits((e) => ({ ...e, [goal.id]: { ...e[goal.id], ratingAvg: null, ratingCount: 0 } }))
      await refresh()
      toast('Ratings cleared. Friends will be asked to rate it again.')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }
  const addTag = async () => {
    try {
      await api('POST', '/tags', { name: newTag })
      setNewTag('')
      await refresh()
      toast('Tag added')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  return (
    <section>
      <button type="button" className="link back" onClick={onClose}>
        Back to More
      </button>
      <h2 className="section-title">Label and edit goals</h2>
      <p className="muted">
        One-off goals are finished once, like running a marathon. Ongoing goals are kept up, like stretching four times a
        week. Labels save as you tap, and everyone sees them.
      </p>
      <p className="muted small">
        You can also change a goal's wording, even after lists are handed out. Its place on the card and its check-ins
        stay as they are.
      </p>
      <p>
        <strong>{left === 0 ? 'Every goal is labelled.' : `${plural(left, 'goal')} still to label.`}</strong>
      </p>
      <div className="filters">
        <select value={who} onChange={(e) => pick(e.target.value ? Number(e.target.value) : '', show)} aria-label="Show goals from">
          <option value="">Everyone</option>
          {owners.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <select value={show} onChange={(e) => pick(who, e.target.value as 'todo' | 'all')} aria-label="Show which goals">
          <option value="todo">Not labelled yet</option>
          <option value="all">All goals</option>
        </select>
      </div>
      <div className="inline-form">
        <input value={newTag} onChange={(e) => setNewTag(e.target.value)} maxLength={24} placeholder="Add a tag for the group" aria-label="New tag name" />
        <button className="btn" type="button" onClick={addTag} disabled={!newTag.trim()}>
          Add tag
        </button>
      </div>
      {shown.length === 0 && <p className="muted">{goals.length === 0 ? 'No lists have been submitted yet.' : 'Nothing to show here.'}</p>}
      <ul className="label-list">
        {shown.map((goal) => (
          <li key={goal.id} className="panel">
            {wording?.id === goal.id ? (
              <div className="wording">
                <label htmlFor={`wording-${goal.id}`} className="muted small">
                  {memberById(state, goal.ownerId)?.name}'s goal
                </label>
                <textarea
                  id={`wording-${goal.id}`}
                  rows={3}
                  value={wording.text}
                  maxLength={MAX_RESOLUTION_LENGTH}
                  autoFocus
                  onChange={(e) => setWording({ ...wording, text: e.target.value })}
                />
                <label className="check">
                  <input type="checkbox" checked={wording.rerate} onChange={(e) => setWording({ ...wording, rerate: e.target.checked })} />
                  <span>
                    Have friends rate this goal again
                    <span className="muted small">Untick for a typo fix. Only this goal is affected, not the other 24.</span>
                  </span>
                </label>
                <div className="button-row">
                  <button className="btn btn-primary" disabled={wording.busy || !wording.text.trim() || wording.text.trim() === goal.text} onClick={saveWording}>
                    Save wording
                  </button>
                  <button className="btn" disabled={wording.busy} onClick={() => setWording(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <p>
                <span className="muted small">{memberById(state, goal.ownerId)?.name}</span>
                <strong>{goal.text}</strong>
                <span className="muted small">
                  {goal.ratingAvg === null ? 'Not rated yet' : `Difficulty ${goal.ratingAvg} from ${plural(goal.ratingCount, 'friend')}`}
                </span>
                {goal.completedAt ? (
                  <span className="muted small">Stamped as done, so the wording is locked.</span>
                ) : (
                  <span className="link-row">
                    <button type="button" className="link small" onClick={() => setWording({ id: goal.id, text: goal.text, rerate: true, busy: false })}>
                      Change wording
                    </button>
                    {goal.ratingCount > 0 && (
                      <button type="button" className="link small" onClick={() => askAgain(goal)}>
                        Ask for new ratings
                      </button>
                    )}
                  </span>
                )}
              </p>
            )}
            <div className="label-row">
              <div className="segmented segmented-2" role="group" aria-label={`Kind of goal: ${goal.text}`}>
                {GOAL_KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={goal.kind === k}
                    className={goal.kind === k ? 'seg seg-on seg-kind' : 'seg'}
                    onClick={() => goal.kind !== k && change(goal, { kind: k })}
                  >
                    {KIND_LABEL[k]}
                  </button>
                ))}
              </div>
              <select value={goal.tagId ?? ''} aria-label={`Tag: ${goal.text}`} onChange={(e) => change(goal, { tagId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">No tag</option>
                {state.tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function AdminPanel({ onLabel }: { onLabel: () => void }) {
  const { state, run, toast } = useGroup()
  const [groupName, setGroupName] = useState(state.group.name)
  const [webhook, setWebhook] = useState(state.group.webhookUrl ?? '')
  const [ongoingFrom, setOngoingFrom] = useState(state.group.ongoingFrom)
  const unlabelled = submittedGoals(state).filter((r) => !r.kind).length
  const arrangingNow = state.members.filter((m) => m.arrangerId && !m.cardLocked)

  const relink = async (member: MemberInfo) => {
    if (!window.confirm(`Make a new personal link for ${member.name}? Their old link stops working.`)) return
    const result = await run(() => api<{ token: string }>('POST', `/admin/members/${member.id}/relink`))
    if (!result) return
    const link = personalLink(result.token)
    if (await copyText(link)) toast(`New link for ${member.name} copied. Send it to them.`)
    else window.prompt(`Copy this link and send it to ${member.name}:`, link)
  }
  const remind = async () => {
    const result = await run(() => api<{ nudged: number; pushesSent: number; discordPosted: boolean }>('POST', '/admin/remind'))
    if (result) {
      toast(
        `${plural(result.nudged, 'person', 'people')} with something waiting. ${plural(result.pushesSent, 'notification')} sent${result.discordPosted ? ', and posted to Discord' : ''}.`,
      )
    }
  }

  return (
    <>
      <h2 className="section-title">Run the group</h2>
      <HandOut />
      <div className="panel">
        <h3>Goal labels and wording</h3>
        <p>
          Mark each goal as one-off or ongoing, set its tag, or change its wording, for anyone who has submitted.{' '}
          {unlabelled > 0 && <strong>{plural(unlabelled, 'goal')} still to label.</strong>}
        </p>
        <button className="btn btn-primary" onClick={onLabel}>
          Label and edit goals
        </button>
      </div>
      <div className="panel">
        <h3>When ongoing goals can be stamped</h3>
        <p>
          {state.group.ongoingOpen
            ? `Ongoing goals can be stamped as done now. They opened on ${longDate(state.group.ongoingFrom)}.`
            : `Ongoing goals cannot be stamped as done until ${longDate(state.group.ongoingFrom)}. Check-ins work all year.`}
        </p>
        <div className="inline-form">
          <input type="date" value={ongoingFrom} min="2020-01-01" max="2099-12-31" onChange={(e) => setOngoingFrom(e.target.value)} aria-label="First day ongoing goals can be stamped" />
          <button className="btn" disabled={!ongoingFrom || ongoingFrom === state.group.ongoingFrom} onClick={() => run(() => api('PATCH', '/group', { ongoingFrom }), 'Date changed')}>
            Change date
          </button>
        </div>
        <p className="muted small">You can change this whenever you like. Goals that are already stamped stay stamped.</p>
      </div>
      {arrangingNow.length > 0 && (
        <div className="panel">
          <h3>Cards being arranged</h3>
          <ul className="admin-list">
            {arrangingNow.map((m) => (
              <li key={m.id}>
                <span>
                  {memberById(state, m.arrangerId)?.name} has {m.name}'s card
                </span>
                <button className="btn btn-small" onClick={() => run(() => api('POST', `/admin/cards/${m.id}/reassign`), 'Card given to someone else')}>
                  Give to someone else
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="panel">
        <h3>Weekly post in Discord</h3>
        <p className="muted small">
          Optional. In Discord, open a channel's settings, then Integrations, then Webhooks, create one and paste its
          address here. Every Sunday the app posts standings and who has gone quiet.
        </p>
        <div className="inline-form">
          <input value={webhook} onChange={(e) => setWebhook(e.target.value)} placeholder="https://discord.com/api/webhooks/…" aria-label="Discord webhook address" />
          <button className="btn" disabled={webhook.trim() === (state.group.webhookUrl ?? '')} onClick={() => run(() => api('PATCH', '/group', { webhookUrl: webhook }), webhook.trim() ? 'Discord connected' : 'Discord disconnected')}>
            Save
          </button>
        </div>
        <button className="btn" onClick={remind}>
          Send this week's reminders now
        </button>
      </div>

      <div className="panel">
        <h3>Group</h3>
        <div className="inline-form">
          <input value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={60} aria-label="Group name" />
          <button className="btn" disabled={!groupName.trim() || groupName.trim() === state.group.name} onClick={() => run(() => api('PATCH', '/group', { name: groupName }), 'Group renamed')}>
            Rename
          </button>
        </div>
        <button
          className="link"
          onClick={() => {
            if (window.confirm('Make a new invite link? The current one stops working. People already in the group are not affected.')) {
              run(() => api('POST', '/admin/invite/rotate'), 'New invite link made')
            }
          }}
        >
          Replace the invite link
        </button>
      </div>

      <div className="panel">
        <h3>People</h3>
        <ul className="admin-list">
          {state.members.map((m) => (
            <li key={m.id}>
              <span>
                {m.name}
                <span className="muted small">{memberStatus(state, m)}</span>
              </span>
              <span className="button-row">
                {m.id !== state.me.id && (
                  <button className="btn btn-small" onClick={() => relink(m)}>
                    New link
                  </button>
                )}
                {!m.submitted && m.id !== state.me.id && (
                  <button
                    className="btn btn-small"
                    onClick={() => {
                      if (window.confirm(`Remove ${m.name} from the group?`)) run(() => api('DELETE', `/admin/members/${m.id}`), `${m.name} removed`)
                    }}
                  >
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="muted small">"New link" is for a friend who lost their personal link. People can only be removed before they submit a list.</p>
      </div>
    </>
  )
}
