import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { StateResponse } from '../shared/types.ts'
import { ApiError, api, copyText, getToken, personalLink, setToken, signedOutOnPurpose } from './api.ts'
import { isInstalledApp, parseLink, setInstallStart } from './links.ts'
import { myArrangingJobs, unratedFor } from './derive.ts'
import { Blossom, GroupContext, Sheet, type GroupCtx } from './ui.tsx'
import { CardTab } from './CardTab.tsx'
import { FeedTab, FriendsTab, MoreTab, RanksTab } from './OtherTabs.tsx'

type Route = { kind: 'home' } | { kind: 'join'; code: string }

/** Reads the address. A personal link signs this device in and is then removed from the address bar. */
function readHash(): Route {
  const hash = location.hash.replace(/^#\/?/, '')
  const [first, second] = hash.split('/')
  if (first === 'k' && second) {
    setToken(second)
    history.replaceState(null, '', location.pathname)
    return { kind: 'home' }
  }
  // The address an iPhone Home Screen app starts at. It signs the app in the
  // first time, and after that whatever this device has stored wins, so a
  // newer personal link or a deliberate sign-out is not undone on every launch.
  if (first === 'home' && second) {
    if (!getToken() && !signedOutOnPurpose()) setToken(second)
    history.replaceState(null, '', location.pathname)
    return { kind: 'home' }
  }
  if (first === 'join' && second) return { kind: 'join', code: second.toLowerCase() }
  return { kind: 'home' }
}

export default function App() {
  const [route, setRoute] = useState<Route>(readHash)
  const [token, setTokenState] = useState<string | null>(getToken)

  useEffect(() => {
    const onHash = () => {
      setRoute(readHash())
      setTokenState(getToken())
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => setInstallStart(token), [token])

  const signIn = (newToken: string, isNew = true) => {
    setToken(newToken)
    try {
      if (isNew) sessionStorage.setItem('bingo.fresh', '1')
    } catch {
      /* fine */
    }
    history.replaceState(null, '', location.pathname)
    setRoute({ kind: 'home' })
    setTokenState(newToken)
  }
  const signOut = () => {
    setToken(null)
    setTokenState(null)
  }

  if (route.kind === 'join') {
    return <Join code={route.code} token={token} onJoined={signIn} onUseExisting={() => { history.replaceState(null, '', location.pathname); setRoute({ kind: 'home' }) }} />
  }
  if (!token) return <Welcome onCreated={signIn} onReturning={(t) => signIn(t, false)} />
  return <GroupApp key={token} token={token} onSignOut={signOut} />
}

// ------------------------------------------------------------ signed out

function Masthead() {
  return (
    <div className="masthead">
      <div className="masthead-letters" aria-hidden="true">
        {'BINGO'.split('').map((l, i) => (
          <span key={l}>
            {i === 2 && <Blossom seed={7} />}
            <b>{l}</b>
          </span>
        ))}
      </div>
      <h1>Resolution Bingo</h1>
    </div>
  )
}

/** For people who already have a link: paste it here instead of opening it. */
function PasteLink({ onReturning }: { onReturning: (token: string) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    const link = parseLink(text)
    if (!link) {
      setError('That is not a personal link or an invite link. Copy the whole link and paste it here.')
      return
    }
    if (link.kind === 'invite') {
      location.hash = `#/join/${link.code}`
      return
    }
    setBusy(true)
    try {
      await api('GET', '/state', undefined, link.token)
      onReturning(link.token)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <form className="panel form" onSubmit={submit}>
      <h2>Already have a link?</h2>
      <label>
        Paste your personal link or an invite link
        <input value={text} onChange={(e) => setText(e.target.value)} required autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://…" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>
        {busy ? 'Opening…' : 'Open my group'}
      </button>
      <p className="muted small">
        Links tapped in a message open in your browser. If you added this app to your Home Screen, paste the link here to
        use it in the app. Your personal link is under More, wherever you are already signed in.
      </p>
    </form>
  )
}

function Welcome({ onCreated, onReturning }: { onCreated: (token: string) => void; onReturning: (token: string) => void }) {
  const [groupName, setGroupName] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { token } = await api<{ token: string }>('POST', '/groups', { groupName, name }, null)
      onCreated(token)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="page page-signed-out">
      <Masthead />
      <p className="lede">
        Everyone writes 25 resolutions. A friend decides where each one goes on your card. Then you check in all year and
        see who gets a line first.
      </p>
      {/* From a Home Screen icon, people are far more likely to be returning than starting. */}
      {isInstalledApp() && <PasteLink onReturning={onReturning} />}
      <form className="panel form" onSubmit={submit}>
        <h2>Start a group</h2>
        <label>
          Group name
          <input value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={60} required placeholder="The group chat" />
        </label>
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required autoComplete="given-name" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Starting…' : 'Start the group'}
        </button>
      </form>
      {!isInstalledApp() && <PasteLink onReturning={onReturning} />}
    </main>
  )
}

function Join(props: { code: string; token: string | null; onJoined: (token: string) => void; onUseExisting: () => void }) {
  const [info, setInfo] = useState<{ groupName: string; year: number; memberNames: string[] } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      // Already a member of this very group on this device? Go straight in.
      if (props.token) {
        try {
          const state = await api<StateResponse>('GET', '/state', undefined, props.token)
          if (state.group.joinCode === props.code) return props.onUseExisting()
        } catch {
          /* the stored link is stale; joining again is fine */
        }
      }
      try {
        const data = await api('GET', `/invite/${props.code}`, undefined, null)
        if (!cancelled) setInfo(data)
      } catch (err) {
        if (!cancelled) setLoadError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.code])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { token } = await api<{ token: string }>('POST', `/invite/${props.code}/join`, { name }, null)
      props.onJoined(token)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="page page-signed-out">
      <Masthead />
      {loadError && <p className="error panel" role="alert">{loadError}</p>}
      {!info && !loadError && <p className="muted">Looking up the invite…</p>}
      {info && (
        <>
          <p className="lede">
            You are invited to <strong>{info.groupName}</strong> for {info.year}. Already in: {info.memberNames.join(', ')}.
          </p>
          <form className="panel form" onSubmit={submit}>
            <h2>Join the group</h2>
            <label>
              Your name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required autoComplete="given-name" autoFocus />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Joining…' : 'Join the group'}
            </button>
          </form>
          <p className="muted small">
            Already in this group? Do not join again here. Open your personal link in this browser instead; you can copy
            it under More wherever you are signed in.
          </p>
          {props.token && (
            <p className="muted small">
              This device is already signed in to another group. Joining switches this device to the new one; your old
              personal link keeps working.
            </p>
          )}
        </>
      )}
    </main>
  )
}

// ------------------------------------------------------------ signed in

type Tab = 'card' | 'friends' | 'feed' | 'ranks' | 'more'

const TAB_ICONS: Record<Tab, string> = {
  card: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
  friends: 'M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM1.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16.5 11a3 3 0 1 0 0-6M17.5 14.2c2.9.5 5 2.7 5 5.8',
  feed: 'M4 5h16M4 10h16M4 15h10M4 20h7',
  ranks: 'M5 21V11h4v10M10 21V4h4v17M15 21v-7h4v7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
}
const TAB_LABELS: Record<Tab, string> = { card: 'Card', friends: 'Friends', feed: 'Feed', ranks: 'Ranks', more: 'More' }

function GroupApp({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const [state, setState] = useState<StateResponse | null>(null)
  const [fatal, setFatal] = useState<{ message: string; signedOut: boolean } | null>(null)
  const [tab, setTab] = useState<Tab>('card')
  const [toastMsg, setToastMsg] = useState<{ text: string; kind: 'ok' | 'error'; id: number } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [fresh, setFresh] = useState(() => {
    try {
      return sessionStorage.getItem('bingo.fresh') === '1'
    } catch {
      return false
    }
  })
  const toastTimer = useRef<number | undefined>(undefined)

  const toast = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    window.clearTimeout(toastTimer.current)
    setToastMsg({ text, kind, id: Date.now() })
    toastTimer.current = window.setTimeout(() => setToastMsg(null), kind === 'error' ? 6000 : 2500)
  }, [])

  // Reloads can overlap, and a slow older one must not undo a newer one.
  const asked = useRef(0)
  const shown = useRef(0)
  const refresh = useCallback(async () => {
    const turn = ++asked.current
    try {
      const next = await api<StateResponse>('GET', '/state', undefined, token)
      if (turn < shown.current) return
      shown.current = turn
      setState(next)
      setFatal(null)
    } catch (err) {
      const e = err as ApiError
      if (e.status === 401) setFatal({ message: e.message, signedOut: true })
      else if (!state) setFatal({ message: e.message, signedOut: false })
      else toast(e.message, 'error')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, toast])

  const run = useCallback<GroupCtx['run']>(
    async (action, doneMessage) => {
      try {
        const result = await action()
        await refresh()
        if (doneMessage) toast(doneMessage)
        return result
      } catch (err) {
        toast((err as Error).message, 'error')
        return undefined
      }
    },
    [refresh, toast],
  )

  useEffect(() => {
    refresh()
    // Reload when the app comes back to the front, so friends' changes show up.
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const ctx = useMemo<GroupCtx | null>(() => (state ? { state, refresh, run, toast } : null), [state, refresh, run, toast])

  if (fatal) {
    return (
      <main className="page page-signed-out">
        <Masthead />
        <p className="error panel" role="alert">{fatal.message}</p>
        {fatal.signedOut ? (
          <button className="btn" onClick={onSignOut}>Start over on this device</button>
        ) : (
          <button className="btn" onClick={refresh}>Try again</button>
        )}
      </main>
    )
  }
  if (!state || !ctx) return <main className="page"><p className="muted loading">Loading your group…</p></main>

  const hasTask = !state.members.find((m) => m.id === state.me.id)?.submitted || myArrangingJobs(state).length > 0
  const toRate = unratedFor(state).length
  const dismissFresh = () => {
    setFresh(false)
    try {
      sessionStorage.removeItem('bingo.fresh')
    } catch {
      /* fine */
    }
  }

  return (
    <GroupContext.Provider value={ctx}>
      <header className="topbar">
        <div>
          <span className="topbar-group">{state.group.name}</span>
          <span className="topbar-year">{state.group.year}</span>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Reload"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true)
            await refresh()
            setRefreshing(false)
          }}
        >
          <svg viewBox="0 0 24 24" className={refreshing ? 'spinning' : undefined} aria-hidden="true">
            <path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" />
          </svg>
        </button>
      </header>

      <main className="page">
        {tab === 'card' && <CardTab />}
        {tab === 'friends' && <FriendsTab />}
        {tab === 'feed' && <FeedTab />}
        {tab === 'ranks' && <RanksTab />}
        {tab === 'more' && <MoreTab token={token} onSignOut={onSignOut} />}
      </main>

      <nav className="tabs" aria-label="Sections">
        {(Object.keys(TAB_LABELS) as Tab[]).map((t) => (
          <button key={t} type="button" className={t === tab ? 'tab tab-current' : 'tab'} aria-current={t === tab ? 'page' : undefined} onClick={() => { setTab(t); window.scrollTo(0, 0) }}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={TAB_ICONS[t]} />
            </svg>
            <span>{TAB_LABELS[t]}</span>
            {((t === 'card' && hasTask) || (t === 'friends' && toRate > 0)) && <i className="tab-dot" aria-label="something to do" />}
          </button>
        ))}
      </nav>

      {toastMsg && (
        <div key={toastMsg.id} className={`toast toast-${toastMsg.kind}`} role={toastMsg.kind === 'error' ? 'alert' : 'status'}>
          {toastMsg.text}
        </div>
      )}

      {fresh && (
        <Sheet title="You are in" onClose={dismissFresh}>
          <h2>You are in, {state.me.name}</h2>
          <p>
            This device will remember you. To get in from another phone or computer, or if this browser ever forgets, you
            need your personal link. Keep it somewhere you will find it, and keep it to yourself.
          </p>
          <button
            className="btn btn-primary"
            onClick={async () => {
              toast((await copyText(personalLink(token))) ? 'Personal link copied' : 'Could not copy. Find the link under More.', 'ok')
              dismissFresh()
            }}
          >
            Copy my personal link
          </button>
          <p className="muted small">You can always find it again under More.</p>
        </Sheet>
      )}
    </GroupContext.Provider>
  )
}
