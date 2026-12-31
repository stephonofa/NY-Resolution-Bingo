// Shapes the API returns, shared with the web app.
import type { GoalKind, Signal, Status } from './logic.ts'

export interface GroupInfo {
  id: number
  name: string
  year: number
  joinCode: string
  /** The first day ongoing goals can be stamped as done, YYYY-MM-DD. */
  ongoingFrom: string
  /** Whether that day has come, where this person is. */
  ongoingOpen: boolean
  /** Only sent to the group's admin. */
  webhookUrl?: string | null
}

export interface MemberInfo {
  id: number
  name: string
  isAdmin: boolean
  submitted: boolean
  arrangerId: number | null
  cardLocked: boolean
  lastUpdateAt: string | null
}

export interface TagInfo {
  id: number
  name: string
}

export interface ResolutionInfo {
  id: number
  ownerId: number
  listPos: number
  text: string
  tagId: number | null
  /** Null until someone labels it. */
  kind: GoalKind | null
  tilePos: number | null
  completedAt: string | null
  ratingAvg: number | null
  ratingCount: number
  signal: Signal | null
  strength: number | null
  updateCount: number
  lastUpdateAt: string | null
}

export interface StateResponse {
  group: GroupInfo
  me: { id: number; name: string; isAdmin: boolean }
  members: MemberInfo[]
  tags: TagInfo[]
  resolutions: ResolutionInfo[]
  myRatings: Record<number, number>
  now: string
}

export type FeedKind = 'update' | 'done' | 'bingo' | 'card' | 'joined' | 'submitted' | 'edited'

export interface FeedItem {
  id: number
  kind: FeedKind
  authorId: number
  resolutionId: number | null
  subjectId: number | null
  text: string | null
  status: Status | null
  line: number | null
  createdAt: string
}
