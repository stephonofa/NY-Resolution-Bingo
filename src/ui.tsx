import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { GOAL_KINDS, type GoalKind, type Signal, type Status } from '../shared/logic.ts'
import type { ResolutionInfo, StateResponse } from '../shared/types.ts'

export interface GroupCtx {
  state: StateResponse
  /** Reloads the group from the server. */
  refresh: () => Promise<void>
  /** Runs an action, reloads, and shows the error if it fails. */
  run: <T>(action: () => Promise<T>, doneMessage?: string) => Promise<T | undefined>
  toast: (message: string, kind?: 'ok' | 'error') => void
}

export const GroupContext = createContext<GroupCtx>(null as never)
export const useGroup = () => useContext(GroupContext)

export const STATUS_LABEL: Record<Status, string> = {
  on_track: 'On track',
  stalled: 'Stalled',
  slipping: 'Slipping',
}
export const KIND_LABEL: Record<GoalKind, string> = { one_off: 'One-off', ongoing: 'Ongoing' }
export const STATUS_SIGNAL: Record<Status, Signal> = { on_track: 'green', stalled: 'yellow', slipping: 'red' }
export const SIGNAL_LABEL: Record<Signal, string> = { green: 'on track', yellow: 'stalled', red: 'slipping' }

/** Direction marks, so colour is never the only cue. */
export function Mark({ signal }: { signal: Signal }) {
  const d = signal === 'green' ? 'M5 1 9 8H1z' : signal === 'red' ? 'M5 9 1 2h8z' : 'M1.5 1.5h7v7h-7z'
  return (
    <svg className={`mark mark-${signal}`} viewBox="0 0 10 10" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

function seededRandom(seed: number) {
  let a = seed * 2654435761
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The blossom pressed onto a finished goal, with a little fairy dust. Each one sits a bit differently. */
export function Blossom({ seed }: { seed: number }) {
  const { petals, dust, turn, size } = useMemo(() => {
    const rnd = seededRandom(seed)
    const petals = Array.from({ length: 5 }, (_, i) => {
      const angle = (i / 5) * Math.PI * 2
      return { x: Math.cos(angle) * 24, y: Math.sin(angle) * 24 }
    })
    const dust = Array.from({ length: 3 }, () => {
      const angle = rnd() * Math.PI * 2
      const far = 46 + rnd() * 3
      const s = 2.4 + rnd() * 2.2
      const k = s * 0.16
      const x = Math.cos(angle) * far
      const y = Math.sin(angle) * far
      return `M${x} ${y - s}Q${x + k} ${y - k} ${x + s} ${y}Q${x + k} ${y + k} ${x} ${y + s}Q${x - k} ${y + k} ${x - s} ${y}Q${x - k} ${y - k} ${x} ${y - s}Z`
    })
    return { petals, dust, turn: Math.round(rnd() * 72), size: 0.96 + rnd() * 0.1 }
  }, [seed])
  return (
    <svg className="blossom" viewBox="-52 -52 104 104" aria-hidden="true" style={{ rotate: `${turn}deg`, scale: String(size) }}>
      {petals.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="19" />
      ))}
      <circle r="18" />
      <circle className="blossom-heart" r="5" />
      {dust.map((d, i) => (
        <path key={i} className="blossom-dust" d={d} />
      ))}
    </svg>
  )
}

interface CardProps {
  tiles: ResolutionInfo[]
  onTile?: (tile: ResolutionInfo) => void
  selectedId?: number | null
  /** Tile positions that are part of a finished line. */
  winning?: Set<number>
  /** Arranging: show difficulty instead of progress. */
  arranging?: boolean
  justDoneId?: number | null
  /** Fade every goal that is not of this kind. */
  onlyKind?: GoalKind | null
}

export function BingoCard({ tiles, onTile, selectedId, winning, arranging, justDoneId, onlyKind }: CardProps) {
  return (
    <div className="card">
      <div className="card-head" aria-hidden="true">
        {'BINGO'.split('').map((letter) => (
          <span key={letter}>{letter}</span>
        ))}
      </div>
      <div className="card-grid">
        {tiles.map((tile, pos) => {
          const done = !arranging && !!tile.completedAt
          const signal = !arranging && !done ? tile.signal : null
          const classes = ['tile']
          if (done) classes.push('tile-done')
          if (signal) classes.push(`tile-${signal}`)
          if (selectedId === tile.id) classes.push('tile-selected')
          if (winning?.has(pos)) classes.push('tile-winning')
          if (justDoneId === tile.id) classes.push('tile-stamping')
          if (onlyKind && tile.kind !== onlyKind) classes.push('tile-faded')
          const label =
            tile.text + (done ? ', done' : signal ? `, ${SIGNAL_LABEL[signal]}` : '') + (arranging && tile.ratingAvg ? `, difficulty ${tile.ratingAvg}` : '')
          return (
            <button
              key={tile.id}
              type="button"
              className={classes.join(' ')}
              style={signal ? ({ '--strength': tile.strength ?? 0.5 } as React.CSSProperties) : undefined}
              onClick={() => onTile?.(tile)}
              aria-label={label}
              aria-pressed={selectedId === tile.id ? true : undefined}
            >
              {done && <Blossom seed={tile.id} />}
              <span className="tile-text">{tile.text}</span>
              {signal && <Mark signal={signal} />}
              {arranging && tile.ratingAvg !== null && <span className="tile-difficulty">{tile.ratingAvg}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Switches between all goals, one-off ones and ongoing ones. Hidden until at
 * least one goal in the list has a label.
 */
export function KindFilter(props: {
  goals: ResolutionInfo[]
  value: GoalKind | null
  onChange: (kind: GoalKind | null) => void
  /** Text after each name, such as how many are done. */
  detail?: (goals: ResolutionInfo[]) => string
}) {
  if (!props.goals.some((g) => g.kind)) return null
  const options: (GoalKind | null)[] = [null, ...GOAL_KINDS]
  return (
    <div className="segmented" role="group" aria-label="Kind of goal">
      {options.map((kind) => (
        <button
          key={kind ?? 'all'}
          type="button"
          aria-pressed={props.value === kind}
          className={props.value === kind ? 'seg seg-on seg-kind' : 'seg'}
          onClick={() => props.onChange(kind)}
        >
          {kind ? KIND_LABEL[kind] : 'All'}
          {props.detail && <span className="seg-detail">{props.detail(kind ? props.goals.filter((g) => g.kind === kind) : props.goals)}</span>}
        </button>
      ))}
    </div>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    document.body.classList.add('sheet-open')
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.classList.remove('sheet-open')
    }
  }, [onClose])
  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
        </button>
        {children}
      </div>
    </div>
  )
}

export function Notice({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'todo' }) {
  return <div className={`notice notice-${tone}`}>{children}</div>
}

export function Difficulty({ value, count }: { value: number | null; count: number }) {
  if (value === null) return <span className="muted">Not rated yet</span>
  return (
    <span>
      Difficulty <strong>{value}</strong>
      <span className="muted"> /10 from {count === 1 ? '1 friend' : `${count} friends`}</span>
    </span>
  )
}
