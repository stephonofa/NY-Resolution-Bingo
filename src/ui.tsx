import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import type { Signal, Status } from '../shared/logic.ts'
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

/** The wax seal pressed onto a finished goal. Each tile's seal sits a little differently. */
export function Seal({ seed }: { seed: number }) {
  const { path, drips, turn } = useMemo(() => {
    const rnd = seededRandom(seed)
    const scallops = 13
    const base = 38 + rnd() * 2.5
    const steps = 104
    let d = ''
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2
      const radius = base + 2.6 * Math.cos(angle * scallops)
      d += `${i ? 'L' : 'M'}${(Math.cos(angle) * radius).toFixed(1)} ${(Math.sin(angle) * radius).toFixed(1)}`
    }
    const splash = Array.from({ length: 2 }, () => {
      const angle = rnd() * Math.PI * 2
      return { x: Math.cos(angle) * 48, y: Math.sin(angle) * 48, r: 1.4 + rnd() * 1.8 }
    })
    return { path: d + 'Z', drips: splash, turn: Math.round(rnd() * 360) }
  }, [seed])
  return (
    <svg className="seal" viewBox="-52 -52 104 104" aria-hidden="true" style={{ rotate: `${turn}deg` }}>
      <path d={path} />
      <circle className="seal-ring" r="31" />
      {drips.map((drip, i) => (
        <circle key={i} cx={drip.x} cy={drip.y} r={drip.r} />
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
}

export function BingoCard({ tiles, onTile, selectedId, winning, arranging, justDoneId }: CardProps) {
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
              <span className="tile-text">{tile.text}</span>
              {signal && <Mark signal={signal} />}
              {arranging && tile.ratingAvg !== null && <span className="tile-difficulty">{tile.ratingAvg}</span>}
              {done && <Seal seed={tile.id} />}
            </button>
          )
        })}
      </div>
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
