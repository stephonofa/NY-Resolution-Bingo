import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CARD_SIZE, GOAL_KINDS, LINES, MAX_RESOLUTION_LENGTH, MAX_UPDATE_LENGTH, STATUSES, lineName, longDate, type GoalKind, type Status } from '../shared/logic.ts'
import type { FeedItem, MemberInfo, ResolutionInfo } from '../shared/types.ts'
import { api } from './api.ts'
import { cardOf, daysSince, listOf, memberById, myArrangingJobs, plural, statsOf, timeAgo, unratedFor } from './derive.ts'
import { BingoCard, Difficulty, KIND_LABEL, KindFilter, Mark, Notice, STATUS_LABEL, STATUS_SIGNAL, Sheet, useGroup } from './ui.tsx'

export function CardTab() {
  const { state } = useGroup()
  const [arranging, setArranging] = useState<number | null>(null)
  const me = memberById(state, state.me.id)!
  const jobs = myArrangingJobs(state)

  const job = jobs.find((j) => j.id === arranging)
  if (job) return <Arrange owner={job} onClose={() => setArranging(null)} />

  return (
    <>
      {jobs.map((owner) => (
        <Notice key={owner.id} tone="todo">
          <p>
            <strong>{owner.name}'s card is yours to arrange.</strong> You decide where each of their 25 goals goes.
          </p>
          <button className="btn btn-primary" onClick={() => setArranging(owner.id)}>
            Arrange {owner.name}'s card
          </button>
        </Notice>
      ))}
      {state.me.isAdmin && <HandOut compact />}
      {!me.submitted ? <ListEditor /> : !me.cardLocked ? <Waiting me={me} /> : <LiveCard />}
    </>
  )
}

// ------------------------------------------------------------ handing out lists (admin)

export function HandOut({ compact = false }: { compact?: boolean }) {
  const { state, run } = useGroup()
  const submitted = state.members.filter((m) => m.submitted)
  const waiting = submitted.filter((m) => !m.arrangerId)
  const writing = state.members.filter((m) => !m.submitted)
  if (compact && waiting.length === 0) return null

  const canAssign = waiting.length > 0 && submitted.length >= 2
  const assign = () => {
    const extra = writing.length ? ` ${writing.map((m) => m.name).join(', ')} can be added in a later round.` : ''
    if (!window.confirm(`Hand out ${plural(waiting.length, 'list')} now? Those lists can no longer be edited.${extra}`)) return
    run(() => api('POST', '/admin/assign'), 'Lists handed out')
  }

  return (
    <Notice tone={canAssign ? 'todo' : 'plain'}>
      <p>
        <strong>
          Lists in: {submitted.length} of {state.members.length}.
        </strong>{' '}
        {waiting.length > 0
          ? `${waiting.map((m) => m.name).join(', ')} ${waiting.length === 1 ? 'is' : 'are'} waiting for someone to arrange their card.`
          : 'Every list that is in has been handed out.'}
        {writing.length > 0 && ` Still writing: ${writing.map((m) => m.name).join(', ')}.`}
      </p>
      {waiting.length > 0 && submitted.length < 2 && <p className="muted small">At least two lists are needed before they can be handed out.</p>}
      {canAssign && (
        <button className="btn btn-primary" onClick={assign}>
          Hand out the lists
        </button>
      )}
    </Notice>
  )
}

// ------------------------------------------------------------ writing the 25

interface Draft {
  text: string
  tagId: number | null
  kind: GoalKind | null
}

// What you are typing, kept outside the screen itself so it is still there
// after a visit to another section. Cleared once the server and the rest of
// the app both have it.
const draftCache = new Map<number, Draft[]>()

function ListEditor() {
  const { state, run, refresh, toast } = useGroup()
  const myId = state.me.id
  const [items, setItems] = useState<Draft[]>(() => {
    const cached = draftCache.get(myId)
    if (cached) return cached
    const rows: Draft[] = Array.from({ length: CARD_SIZE }, () => ({ text: '', tagId: null, kind: null }))
    for (const r of listOf(state, myId)) if (r.listPos < CARD_SIZE) rows[r.listPos] = { text: r.text, tagId: r.tagId, kind: r.kind }
    return rows
  })
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'failed'>('saved')
  const [newTag, setNewTag] = useState('')
  const latest = useRef(items)
  const timer = useRef<number | undefined>(undefined)
  const dirty = useRef(draftCache.has(myId))

  const save = useCallback(async () => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    const sent = latest.current
    setSaveState('saving')
    try {
      await api('PUT', '/me/list', { items: sent })
      // Only "saved" if nothing was typed while the request was on its way.
      if (latest.current === sent) {
        dirty.current = false
        setSaveState('saved')
      }
      // Bring the rest of the app up to date, then let go of the local copy.
      await refresh()
      if (draftCache.get(myId) === sent) draftCache.delete(myId)
      return true
    } catch (err) {
      setSaveState('failed')
      toast((err as Error).message, 'error')
      return false
    }
  }, [toast, refresh, myId])

  const change = (index: number, patch: Partial<Draft>) => {
    const next = latest.current.map((row, i) => (i === index ? { ...row, ...patch } : row))
    latest.current = next
    draftCache.set(myId, next)
    setItems(next)
    dirty.current = true
    setSaveState('unsaved')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(save, 1200)
  }

  useEffect(() => {
    // Came back to this screen with text that never reached the server: send it now.
    if (dirty.current) save()
    // Leaving the page or switching to another section mid-thought: save first.
    const flush = () => {
      if (document.visibilityState === 'hidden' && dirty.current) save()
    }
    document.addEventListener('visibilitychange', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      if (dirty.current) save()
      else window.clearTimeout(timer.current)
    }
  }, [save])

  const filled = items.filter((r) => r.text.trim()).length
  const submit = async () => {
    if (!window.confirm('Submit your 25? You can still reopen the list until it is handed to a friend.')) return
    if (dirty.current && !(await save())) return
    draftCache.delete(myId)
    await run(() => api('POST', '/me/list/submit'), 'List submitted')
  }
  const addTag = async () => {
    if (!newTag.trim()) return
    try {
      await api('POST', '/tags', { name: newTag })
      setNewTag('')
      await refresh()
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  return (
    <section>
      <h2 className="section-title">Your 25 resolutions</h2>
      <p className="muted">
        Write 25 goals for {state.group.year}, big and small. Once the lists are in, a friend arranges yours into a bingo
        card, so you do not get to choose your own easy line.
      </p>
      <p className="muted small">
        A one-off goal is finished once, like running a marathon. An ongoing goal is something you keep up, like stretching
        four times a week.
      </p>
      <ol className="draft-list">
        {items.map((row, i) => (
          <li key={i}>
            <textarea
              rows={2}
              value={row.text}
              maxLength={MAX_RESOLUTION_LENGTH}
              placeholder={i === 0 ? 'Run a 10K without stopping' : i === 1 ? 'Call grandma every other week' : ''}
              aria-label={`Resolution ${i + 1}`}
              onChange={(e) => change(i, { text: e.target.value })}
            />
            <div className="draft-options">
              <select
                value={row.kind ?? ''}
                aria-label={`One-off or ongoing, resolution ${i + 1}`}
                onChange={(e) => change(i, { kind: (e.target.value || null) as GoalKind | null })}
              >
                <option value="">One-off or ongoing?</option>
                {GOAL_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
              <select
                value={row.tagId ?? ''}
                aria-label={`Tag for resolution ${i + 1}`}
                onChange={(e) => change(i, { tagId: e.target.value ? Number(e.target.value) : null })}
              >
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
      </ol>
      <div className="inline-form">
        <input value={newTag} onChange={(e) => setNewTag(e.target.value)} maxLength={24} placeholder="Add a tag for the group" aria-label="New tag name" />
        <button className="btn" type="button" onClick={addTag} disabled={!newTag.trim()}>
          Add tag
        </button>
      </div>
      <div className="sticky-bar">
        <span>
          <strong>{filled}</strong> of {CARD_SIZE}
          <span className="muted small">
            {' '}
            {saveState === 'saved' ? 'Saved' : saveState === 'saving' ? 'Saving…' : saveState === 'failed' ? 'Not saved' : 'Unsaved changes'}
          </span>
        </span>
        <button className="btn btn-primary" disabled={filled !== CARD_SIZE} onClick={submit}>
          Submit my 25
        </button>
      </div>
    </section>
  )
}

function Waiting({ me }: { me: MemberInfo }) {
  const { state, run } = useGroup()
  const arranger = memberById(state, me.arrangerId)
  const admin = state.members.find((m) => m.isAdmin)
  return (
    <section>
      <h2 className="section-title">{arranger ? `${arranger.name} is arranging your card` : 'Your list is in'}</h2>
      <p className="muted">
        {arranger
          ? `Your card goes live as soon as ${arranger.name} locks it in. Meanwhile, go to Friends and rate how hard their goals are.`
          : `Next, ${state.me.isAdmin ? 'you hand' : `${admin?.name ?? 'the group admin'} hands`} each list to another friend to arrange. Until then you can still change yours.`}
      </p>
      {!arranger && (
        <button className="btn" onClick={() => run(() => api('POST', '/me/list/reopen'))}>
          Edit my list
        </button>
      )}
      <ol className="plain-list">
        {listOf(state, me.id).map((r) => (
          <li key={r.id}>{r.text}</li>
        ))}
      </ol>
    </section>
  )
}

// ------------------------------------------------------------ the live card

export function winningTiles(lines: number[]): Set<number> {
  return new Set(lines.flatMap((l) => LINES[l]))
}

function LiveCard() {
  const { state } = useGroup()
  const [openId, setOpenId] = useState<number | null>(null)
  const [justDoneId, setJustDoneId] = useState<number | null>(null)
  const [kind, setKind] = useState<GoalKind | null>(null)
  const card = cardOf(state, state.me.id)!
  const stats = statsOf(state, state.me.id)
  const me = memberById(state, state.me.id)!
  const quietDays = daysSince(me.lastUpdateAt, state.now)
  const toRate = unratedFor(state).length

  return (
    <section>
      <div className="card-summary">
        <h2 className="section-title">Your card</h2>
        <p>
          <strong>{stats.done}</strong> of 25 done
          {stats.lines.length > 0 && (
            <>
              , <strong className="bingo-word">{plural(stats.lines.length, 'bingo')}</strong>
            </>
          )}
        </p>
      </div>
      {(quietDays === null || quietDays >= 7) && (
        <Notice tone="todo">
          {quietDays === null
            ? 'Your card is live. Tap a tile to post your first check-in.'
            : `${quietDays} days since your last check-in. Tap a tile and say how it is going.`}
        </Notice>
      )}
      <KindFilter goals={card} value={kind} onChange={setKind} detail={doneOf} />
      <BingoCard tiles={card} onTile={(t) => setOpenId(t.id)} winning={winningTiles(stats.lines)} justDoneId={justDoneId} onlyKind={kind} />
      <Legend />
      {toRate > 0 && <p className="muted small">You still have {plural(toRate, 'goal')} from friends to rate. Go to Friends.</p>}
      {openId !== null && <TileSheet tileId={openId} onClose={() => setOpenId(null)} onDone={setJustDoneId} />}
    </section>
  )
}

export const doneOf = (goals: ResolutionInfo[]) => `${goals.filter((g) => g.completedAt).length} of ${goals.length} done`

export function Legend() {
  return (
    <p className="legend">
      <span><Mark signal="green" /> on track</span>
      <span><Mark signal="yellow" /> stalled</span>
      <span><Mark signal="red" /> slipping</span>
      <span><i className="legend-blot" /> done</span>
    </p>
  )
}

/** Everything about one tile: check in, mark done, rate, and read its history. */
export function TileSheet({ tileId, onClose, onDone }: { tileId: number; onClose: () => void; onDone?: (id: number | null) => void }) {
  const { state, run, toast } = useGroup()
  const tile = state.resolutions.find((r) => r.id === tileId)
  const [history, setHistory] = useState<FeedItem[] | null>(null)
  const [text, setText] = useState('')
  const [status, setStatus] = useState<Status>('on_track')
  const [busy, setBusy] = useState(false)

  const loadHistory = useCallback(async () => {
    try {
      setHistory((await api<{ items: FeedItem[] }>('GET', `/resolutions/${tileId}/updates`)).items)
    } catch {
      setHistory([])
    }
  }, [tileId])
  useEffect(() => {
    loadHistory()
  }, [loadHistory])

  if (!tile) return null
  const owner = memberById(state, tile.ownerId)!
  const mine = tile.ownerId === state.me.id
  const live = owner.cardLocked
  const tag = state.tags.find((t) => t.id === tile.tagId)
  const myRating = state.myRatings[tile.id]

  const post = async () => {
    setBusy(true)
    const ok = await run(() => api('POST', `/resolutions/${tile.id}/updates`, { text, status }), 'Check-in posted')
    setBusy(false)
    if (ok) {
      setText('')
      loadHistory()
    }
  }
  // Ongoing goals can only be stamped from the day the group's creator picked.
  const tooEarly = tile.kind === 'ongoing' && !state.group.ongoingOpen
  const setDone = async (done: boolean) => {
    if (!done && tooEarly && !window.confirm(`Take the stamp off? You cannot stamp it again until ${longDate(state.group.ongoingFrom)}.`)) return
    setBusy(true)
    const result = await run(() => api<{ newLines: number[] }>('POST', `/resolutions/${tile.id}/done`, { done }))
    setBusy(false)
    if (!result) return
    loadHistory()
    onDone?.(done ? tile.id : null)
    if (done) {
      toast(result.newLines.length ? `Bingo! You finished ${result.newLines.map(lineName).join(' and ')}.` : 'Stamped as done')
      onClose()
    }
  }
  const rate = (score: number) => run(() => api('PUT', `/resolutions/${tile.id}/rating`, { score }))
  const remove = async (id: number) => {
    if (!window.confirm('Delete this check-in?')) return
    await run(() => api('DELETE', `/updates/${id}`))
    loadHistory()
  }

  return (
    <Sheet title={tile.text} onClose={onClose}>
      {!mine && <p className="sheet-owner">{owner.name}'s goal</p>}
      <h2 className="sheet-goal">{tile.text}</h2>
      <p className="sheet-meta">
        {tile.kind && <span className="chip chip-kind">{KIND_LABEL[tile.kind]}</span>}
        {tag && <span className="chip">{tag.name}</span>}
        <Difficulty value={tile.ratingAvg} count={tile.ratingCount} />
      </p>
      {tile.completedAt && <p className="done-line">Done {timeAgo(tile.completedAt, state.now)}</p>}

      {mine && live && !tile.completedAt && (
        <div className="checkin">
          <label htmlFor="checkin-text">How is it going?</label>
          <textarea id="checkin-text" rows={3} value={text} maxLength={MAX_UPDATE_LENGTH} onChange={(e) => setText(e.target.value)} placeholder="Went to the gym twice, skipped Friday" />
          <div className="segmented" role="radiogroup" aria-label="Status">
            {STATUSES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} className={status === s ? `seg seg-on seg-${STATUS_SIGNAL[s]}` : 'seg'} onClick={() => setStatus(s)}>
                <Mark signal={STATUS_SIGNAL[s]} /> {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
          <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={post}>
            Post check-in
          </button>
        </div>
      )}
      {mine && live && tooEarly && !tile.completedAt && (
        <p className="muted">
          This is an ongoing goal, so keep it going. You can stamp it as done from{' '}
          <strong>{longDate(state.group.ongoingFrom)}</strong>.
        </p>
      )}
      {mine && live && (tile.completedAt || !tooEarly) && (
        <button className={tile.completedAt ? 'btn' : 'btn btn-stamp'} disabled={busy} onClick={() => setDone(!tile.completedAt)}>
          {tile.completedAt ? 'Not done after all' : 'Stamp as done'}
        </button>
      )}

      {!mine && (
        <div className="rating">
          <p id="rate-label">{myRating ? `You rated this ${myRating} out of 10 for difficulty.` : 'How hard is this goal? 1 is easy, 10 is brutal.'}</p>
          <div className="rating-row" role="radiogroup" aria-labelledby="rate-label">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={myRating === n} className={myRating === n ? 'rate rate-on' : 'rate'} onClick={() => rate(n)}>
                {n}
              </button>
            ))}
          </div>
        </div>
      )}

      {live && (
        <div className="history">
          <h3>Check-ins</h3>
          {history === null && <p className="muted">Loading…</p>}
          {history?.length === 0 && <p className="muted">{mine ? 'Nothing posted yet.' : `${owner.name} has not posted about this one yet.`}</p>}
          <ul>
            {history?.map((item) => (
              <li key={item.id}>
                {item.kind === 'done' ? (
                  <p><i className="legend-blot" /> Stamped as done</p>
                ) : (
                  <p>
                    <Mark signal={STATUS_SIGNAL[item.status!]} /> {item.text}
                  </p>
                )}
                <span className="muted small">
                  {timeAgo(item.createdAt, state.now)}
                  {mine && item.kind === 'update' && (
                    <>
                      {' '}
                      <button type="button" className="link" onClick={() => remove(item.id)}>
                        Delete
                      </button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  )
}

// ------------------------------------------------------------ arranging a friend's card

function Arrange({ owner, onClose }: { owner: MemberInfo; onClose: () => void }) {
  const { state, run } = useGroup()
  const byId = useMemo(() => new Map(listOf(state, owner.id).map((r) => [r.id, r])), [state, owner.id])
  const [order, setOrder] = useState<number[]>(() => (cardOf(state, owner.id) ?? listOf(state, owner.id)).map((r) => r.id))
  const [selected, setSelected] = useState<number | null>(null)
  const [dirty, setDirty] = useState(false)
  const tiles = order.map((id) => byId.get(id)).filter((r): r is ResolutionInfo => !!r)
  const selectedTile = selected !== null ? byId.get(selected) : undefined

  const tap = (tile: ResolutionInfo) => {
    if (selected === null) return setSelected(tile.id)
    if (selected !== tile.id) {
      setOrder((o) => {
        const next = o.slice()
        const a = next.indexOf(selected)
        const b = next.indexOf(tile.id)
        ;[next[a], next[b]] = [next[b], next[a]]
        return next
      })
      setDirty(true)
    }
    setSelected(null)
  }
  const shuffle = () => {
    setOrder((o) => {
      const next = o.slice()
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[next[i], next[j]] = [next[j], next[i]]
      }
      return next
    })
    setSelected(null)
    setDirty(true)
  }
  const save = async (lock: boolean) => {
    if (lock && !window.confirm(`Lock in ${owner.name}'s card? After this the layout cannot change.`)) return
    const ok = await run(() => api('PUT', `/cards/${owner.id}/layout`, { order, lock }), lock ? `${owner.name}'s card is live` : 'Layout saved')
    if (ok) {
      setDirty(false)
      if (lock) onClose()
    }
  }
  const back = () => {
    if (dirty && !window.confirm('Leave without saving this layout?')) return
    onClose()
  }

  if (tiles.length !== CARD_SIZE) return <Notice>This card is not ready to arrange yet.</Notice>

  return (
    <section className="arrange">
      <button type="button" className="link back" onClick={back}>
        Back to my card
      </button>
      <h2 className="section-title">Arrange {owner.name}'s card</h2>
      <p className="muted">
        Tap one tile, then another, to swap them. A bingo is five in a row, across, down or diagonal, so decide which goals
        have to be finished together. Small numbers show how hard your friends rated each goal.
      </p>
      <BingoCard tiles={tiles} onTile={tap} selectedId={selected} arranging />
      <p className="arrange-selected" aria-live="polite">
        {selectedTile ? (
          <>
            <strong>Selected:</strong> {selectedTile.text}
          </>
        ) : (
          <span className="muted">Tap a tile to read it in full.</span>
        )}
      </p>
      <div className="button-row">
        <button className="btn" onClick={shuffle}>
          Shuffle
        </button>
        <button className="btn" onClick={() => save(false)} disabled={!dirty}>
          Save for later
        </button>
        <button className="btn btn-primary" onClick={() => save(true)}>
          Lock in the card
        </button>
      </div>
    </section>
  )
}
