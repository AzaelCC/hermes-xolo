// The demo host's sessions (design 0004 §3, §4.5, §5–§7, §15): 120 stored conversations plus the
// archived ones, with ages from minutes to years. The rows and routes in session-host.ts answer in
// Hermes Agent's shapes, never Xolo's, so a screen checked here behaves as it does live.
//
// The mockups' seven sessions stay first; the generated ones extend the list to the 120 that paging
// needs. Three archived sessions carry the search cases: a message match including an archived row,
// an untitled row matched by its message, and a title-only match.
import type { TranscriptMessage } from '@xolo/hermes-client/gateway'
import { everyKindRows, LARGE_SESSION_TITLE, largeSessionRows } from './sessions'

/** The host's default profile name (design 0004 §4.4's per-profile events). */
export const DEMO_PROFILE = 'default'

/** Sessions in the stored list (`session.list {scope: 'stored'}`), across all pages. */
export const DEMO_SESSION_COUNT = 120
/** Sessions only in `GET /api/sessions?archived=only`. */
export const DEMO_ARCHIVED_COUNT = 8

/** The live states `session.active_list` reports: one working and one waiting session (§5). */
export const DEMO_WORKING_SESSION_ID = 's1'
export const DEMO_WAITING_SESSION_ID = 's2'

export type DemoLiveStatus = 'working' | 'waiting'

export const DEMO_LIVE_STATUS: Readonly<Record<string, DemoLiveStatus>> = {
  [DEMO_WORKING_SESSION_ID]: 'working',
  [DEMO_WAITING_SESSION_ID]: 'waiting'
}

export interface DemoSession {
  id: string
  /** Null when the host has no title: `session.list` returns '', the REST routes null. */
  title: string | null
  /** The first user message (the host's list preview, or '' when none). */
  preview: string
  source: 'local'
  started_at: number
  last_active: number
  message_count: number
  model: string | null
  archived: boolean
  /** The stored rows `session.resume` projects (demo #137 pages these next). */
  transcript: TranscriptMessage[]
  /** The host's edit fence counters (`runtime_revision`, `runtime_generation`). */
  runtime_revision: number
  runtime_generation: number
}

type SessionFields = Omit<DemoSession, 'source' | 'archived' | 'runtime_revision' | 'runtime_generation'> &
  Partial<Pick<DemoSession, 'source' | 'archived' | 'runtime_revision' | 'runtime_generation'>>

function session(fields: SessionFields): DemoSession {
  return {
    source: 'local',
    archived: false,
    runtime_revision: 0,
    runtime_generation: 0,
    ...fields
  }
}

function minutesAgo(nowMs: number, minutes: number): number {
  return Math.round((nowMs - minutes * 60_000) / 1000)
}

/** Two plain rows, as a generated conversation's transcript, for search and `session.resume`. */
function generatedTranscript(
  startedAt: number,
  user: string,
  assistant: string
): TranscriptMessage[] {
  return [
    { role: 'user', text: user, row_id: 1, timestamp: startedAt },
    { role: 'assistant', text: assistant, row_id: 2, timestamp: startedAt + 30 }
  ]
}

const VERBS = [
  'Debug',
  'Review',
  'Outline',
  'Compare',
  'Draft',
  'Plan',
  'Explain',
  'Fix',
  'Summarise',
  'Sketch',
  'Investigate',
  'Test'
] as const

const SUBJECTS = [
  'the deploy pipeline',
  'the garden irrigation',
  'a sourdough schedule',
  'the quarterly report',
  'a home office setup',
  'the bike route',
  'a weekly meal plan',
  'the backup script',
  'a gift budget',
  'the reading list',
  'a photo archive',
  'the travel itinerary'
] as const

function generatedSession(nowMs: number, index: number): DemoSession {
  const id = `s${index + 8}`
  const startedAt = minutesAgo(nowMs, 11 * 24 * 60 * Math.pow(1.045, index))
  const untitled = index >= 3 && index % 9 === 6
  const indexSubject = SUBJECTS[Math.floor(index / VERBS.length) % SUBJECTS.length] ?? 'the reading list'
  let title: string | null = `${VERBS[index % VERBS.length] ?? 'Plan'} ${indexSubject}`
  let user = `Can you help ${indexSubject}?`
  let assistant = `Here is a short plan for ${indexSubject}, with three next steps.`

  // A message-only search term ("mezcal") in a titled row.
  if (index === 0) {
    title = 'Plan the trip to Oaxaca'
    user = 'Book the mezcal tasting and the market tour for Saturday.'
    assistant = 'I booked a mezcal tasting at 4 pm and the market tour for 10 am.'
  }
  // A second row that mentions "upload" outside the mockups' first conversation.
  if (index === 1) {
    title = 'Review the upload pipeline'
    user = 'The upload worker retries every failed part.'
    assistant = 'I checked the upload pipeline and the retries look right.'
  }

  const transcript = generatedTranscript(startedAt, user, assistant)
  return session({
    id,
    title: untitled ? null : title,
    preview: user,
    started_at: startedAt,
    last_active: startedAt,
    message_count: transcript.length,
    model: 'demo-model',
    transcript
  })
}

/** The archived sessions: an upload note, a title-only match, an untitled message match, and older rows. */
function archivedSessions(nowMs: number): DemoSession[] {
  const rows: DemoSession[] = []
  const add = (
    id: string,
    ageMinutes: number,
    title: string | null,
    preview: string,
    transcript: TranscriptMessage[]
  ): void => {
    const startedAt = minutesAgo(nowMs, ageMinutes)
    rows.push(
      session({
        id,
        title,
        preview,
        started_at: startedAt,
        last_active: startedAt,
        message_count: transcript.length,
        model: 'demo-model',
        archived: true,
        transcript
      })
    )
  }

  add(
    's121',
    2 * 24 * 60,
    'Archived upload notes',
    'The archived upload logs are in the bucket.',
    generatedTranscript(
      minutesAgo(nowMs, 2 * 24 * 60),
      'Where did the archived upload logs go?',
      'The archived upload logs sit in the bucket under logs/upload.'
    )
  )
  // Title-only match: no message says "kestrel".
  add(
    's122',
    20 * 24 * 60,
    'Kestrel migration plan',
    'Here is the summary.',
    generatedTranscript(minutesAgo(nowMs, 20 * 24 * 60), 'Summarise it.', 'Here is the summary.')
  )
  // Untitled and archived, matched only by its message text.
  add(
    's123',
    5 * 24 * 60,
    null,
    'A note about the lighthouse repair quotes.',
    generatedTranscript(
      minutesAgo(nowMs, 5 * 24 * 60),
      'A note about the lighthouse repair quotes.',
      'The lighthouse repair quotes are in the folder.'
    )
  )
  const older = [30, 90, 200, 400, 800]
  older.forEach((days, index) => {
    const id = `s${124 + index}`
    const ageMinutes = days * 24 * 60
    const startedAt = minutesAgo(nowMs, ageMinutes)
    const subject = SUBJECTS[(index + 5) % SUBJECTS.length] ?? 'the reading list'
    const title = index === 2 ? null : `${VERBS[(index + 3) % VERBS.length] ?? 'Plan'} ${subject}`
    const user = `An archived question about ${subject}.`
    const assistant = `An archived answer about ${subject}.`
    rows.push(
      session({
        id,
        title,
        preview: user,
        started_at: startedAt,
        last_active: startedAt,
        message_count: 2,
        model: 'demo-model',
        archived: true,
        transcript: generatedTranscript(startedAt, user, assistant)
      })
    )
  })
  return rows
}

/** Builds the host's 120 stored sessions plus its archived ones, as of `nowMs`. */
export function createDemoSessions(nowMs = Date.now()): DemoSession[] {
  const everyKind = everyKindRows(nowMs)
  const large = largeSessionRows(nowMs)
  const rows: DemoSession[] = [
    session({
      id: 's1',
      title: 'Flaky upload test in CI',
      preview: 'The retry wrapper hides the real failure: the upload resolves before the server writes the file.',
      started_at: minutesAgo(nowMs, 3),
      last_active: minutesAgo(nowMs, 3),
      message_count: everyKind.length,
      model: 'demo-model',
      transcript: everyKind
    }),
    session({
      id: 's2',
      title: 'Plan the kitchen renovation budget',
      preview: 'Cabinets are the biggest line. Here is a table with three options and their totals.',
      started_at: minutesAgo(nowMs, 52),
      last_active: minutesAgo(nowMs, 52),
      message_count: 0,
      model: 'demo-model',
      transcript: []
    }),
    session({
      id: 's3',
      title: 'Summarise the Q3 reading list',
      preview: 'Seven books, grouped by theme, with a one-line takeaway for each.',
      started_at: minutesAgo(nowMs, 60 * 5),
      last_active: minutesAgo(nowMs, 60 * 5),
      message_count: 0,
      model: 'demo-model',
      transcript: []
    }),
    session({
      id: 's4',
      title: 'Rust lifetimes question',
      preview: 'The borrow ends at the last use, not at the end of the block (non-lexical lifetimes).',
      started_at: minutesAgo(nowMs, 60 * 26),
      last_active: minutesAgo(nowMs, 60 * 26),
      message_count: 0,
      model: 'demo-model',
      transcript: []
    }),
    session({
      id: 's5',
      title: 'Draft a reply to the landlord',
      preview: 'A short, firm message that cites the lease clause about repairs.',
      started_at: minutesAgo(nowMs, 60 * 24 * 3),
      last_active: minutesAgo(nowMs, 60 * 24 * 3),
      message_count: 0,
      model: 'demo-model',
      transcript: []
    }),
    session({
      id: 's6',
      title: 'Compare two standing desks',
      preview: 'The cheaper frame wobbles above 110 cm; the other does not.',
      started_at: minutesAgo(nowMs, 60 * 24 * 6),
      last_active: minutesAgo(nowMs, 60 * 24 * 6),
      message_count: 0,
      model: 'demo-model',
      transcript: []
    }),
    session({
      id: 's7',
      title: LARGE_SESSION_TITLE,
      preview: 'A generated session: every row is a prompt and its answer, for R17’s scroll test.',
      started_at: minutesAgo(nowMs, 60 * 24 * 9),
      last_active: minutesAgo(nowMs, 60 * 24 * 9),
      message_count: large.length,
      model: 'demo-model',
      transcript: large
    })
  ]
  // 113 generated sessions: s8 through s120, all older than s7 and reaching back years.
  for (let index = 0; index < DEMO_SESSION_COUNT - 7; index++) {
    rows.push(generatedSession(nowMs, index))
  }
  return [...rows, ...archivedSessions(nowMs)]
}
