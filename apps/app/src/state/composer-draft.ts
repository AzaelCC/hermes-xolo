// Design 0004 §10 (R20): one open composer's draft. It is saved 400 ms after the last key, and at
// once when the composer loses focus, the session changes or the app goes to the background. A
// sent draft is deleted only once `prompt.submit` accepts it; a refused one stays. Failures keep
// the text in memory and say why once.
//
// Sends in flight are shared per session across controllers, so reopening a session while the host
// is deciding never loads the text that was just sent back into the composer, and the live composer
// owns the disk when the answer comes.
import { DataError, type AppApi } from '@xolo/data'
import type { HostId } from '@xolo/hermes-client/host'
import { createStore } from './store'

export const DRAFT_SAVE_DELAY_MS = 400
export const DRAFT_TOO_LARGE_MESSAGE = 'This draft is too long to keep on the device.'
export const DRAFT_NOT_SAVED_MESSAGE = "This draft isn't saved on the device."
export type ComposerDraftNotice = typeof DRAFT_TOO_LARGE_MESSAGE | typeof DRAFT_NOT_SAVED_MESSAGE

export interface ComposerDraftState {
  text: string
  /** Shown once per failure; a later successful write clears it, so a new failure says why again. */
  notice?: ComposerDraftNotice
}

type Drafts = Pick<AppApi['drafts'], 'get' | 'set' | 'delete'>

type SendOutcome = 'accepted' | 'refused'

interface SendEvent {
  outcome: SendOutcome
  sent: string
  owner: object
}

interface PendingSend {
  sent: string
  owner: object
  /** The session's write sequence when the send began; later writes are newer drafts. */
  writeSeq: number
}

/** One session's in-flight sends, the composers watching them and the latest saved text. */
interface KeyState {
  key: string
  pending: Map<symbol, PendingSend>
  listeners: Set<(event: SendEvent) => void>
  writeSeq: number
  lastWrite?: { seq: number; text: string }
}

function noticeFor(error: unknown): ComposerDraftNotice {
  return error instanceof DataError && error.kind === 'tooLarge'
    ? DRAFT_TOO_LARGE_MESSAGE
    : DRAFT_NOT_SAVED_MESSAGE
}

export interface ComposerDrafts {
  /** A controller for one open composer; controllers of the same session share its sends. */
  open(hostId: HostId, sessionId: string): ComposerDraft
}

export type ComposerDraft = ReturnType<typeof createController>

export function createComposerDrafts(drafts: Drafts): ComposerDrafts {
  const keys = new Map<string, KeyState>()

  function stateFor(hostId: HostId, sessionId: string): KeyState {
    const key = JSON.stringify([hostId, sessionId])
    let state = keys.get(key)
    if (!state) {
      state = { key, pending: new Map(), listeners: new Set(), writeSeq: 0 }
      keys.set(key, state)
    }
    return state
  }

  function release(state: KeyState): void {
    if (state.pending.size === 0 && state.listeners.size === 0 && keys.get(state.key) === state) {
      keys.delete(state.key)
    }
  }

  return {
    open(hostId, sessionId) {
      return createController(drafts, hostId, sessionId, () => stateFor(hostId, sessionId), release)
    }
  }
}

function createController(
  drafts: Drafts,
  hostId: HostId,
  sessionId: string,
  acquire: () => KeyState,
  release: (state: KeyState) => void
) {
  let shared = acquire()
  const owner = {}
  const { getState, setState, subscribe } = createStore<ComposerDraftState>({ text: '' })
  let started = false
  let disposed = false
  /** The user has changed the text since this composer opened. */
  let touched = false
  /** The current text differs from what the device holds (or was cleared while sending). */
  let dirty = false
  /** What the device holds as known; '' once a load answered or a delete succeeded. */
  let savedText = ''
  /** The text of the latest write call still in flight, or undefined when none is. */
  let requestedText: string | undefined
  let requestedSeq = 0
  let lastSettledSeq = 0
  /** The text being submitted while `prompt.submit` is unanswered. */
  let sending: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Tokens of this controller's sends, by their text, oldest first. */
  const ownSends = new Map<string, symbol[]>()
  let unsubscribe: (() => void) | undefined
  /** A send settled while this composer's load was still unanswered: leave the load alone. */
  let skipLoad = false

  function update(patch: Partial<ComposerDraftState>): void {
    if (disposed) return
    setState({ ...getState(), ...patch })
  }

  function setNotice(notice: ComposerDraftNotice | undefined): void {
    if (disposed || getState().notice === notice) return
    update({ notice })
  }

  function cancel(): void {
    clearTimeout(timer)
    timer = undefined
  }

  async function write(text: string): Promise<void> {
    const seq = ++requestedSeq
    requestedText = text
    try {
      await drafts.set(hostId, sessionId, text)
      shared.writeSeq += 1
      shared.lastWrite = { seq: shared.writeSeq, text }
      if (seq < lastSettledSeq) return
      lastSettledSeq = seq
      savedText = text
      if (requestedText === text) requestedText = undefined
      if (getState().text === text) dirty = false
      setNotice(undefined)
    } catch (error) {
      if (seq < lastSettledSeq) return
      lastSettledSeq = seq
      if (requestedText === text) requestedText = undefined
      setNotice(noticeFor(error))
    }
  }

  async function erase(): Promise<void> {
    const seq = ++requestedSeq
    requestedText = undefined
    try {
      await drafts.delete(hostId, sessionId)
      if (seq < lastSettledSeq) return
      lastSettledSeq = seq
      savedText = ''
      if (getState().text === '') dirty = false
      setNotice(undefined)
    } catch (error) {
      if (seq < lastSettledSeq) return
      lastSettledSeq = seq
      setNotice(noticeFor(error))
    }
  }

  /** Saves the current text now unless nothing changed or the same write is already out. */
  function flush(): void {
    if (disposed) return
    cancel()
    const text = getState().text
    // Clearing the composer for a send is not a reason to delete the draft while the host decides.
    if (!dirty || (sending !== undefined && text === '') || requestedText === text) return
    void write(text)
  }

  function change(text: string): void {
    if (disposed) return
    touched = true
    dirty = true
    update({ text })
    cancel()
    timer = setTimeout(() => {
      timer = undefined
      flush()
    }, DRAFT_SAVE_DELAY_MS)
  }

  /** A successful write after the send began of text other than the sent one is a newer draft. */
  function newerDraft(since: number, sent: string, includeEmpty: boolean): boolean {
    const last = shared.lastWrite
    if (!last || last.seq <= since || last.text === sent) return false
    return includeEmpty || last.text !== ''
  }

  function finishSend(sent: string, outcome: SendOutcome): PendingSend | undefined {
    const tokens = ownSends.get(sent)
    const token = tokens?.[0]
    if (tokens && tokens.length === 1) ownSends.delete(sent)
    else if (tokens) ownSends.set(sent, tokens.slice(1))
    const entry = token === undefined ? undefined : shared.pending.get(token)
    if (token !== undefined) shared.pending.delete(token)
    for (const listener of [...shared.listeners]) listener({ outcome, sent, owner })
    release(shared)
    return entry
  }

  /** A send from another composer of this session settled: this live composer owns the disk. */
  function onOtherSend(event: SendEvent): void {
    skipLoad = true
    const text = getState().text
    if (event.outcome === 'accepted') {
      if (text === event.sent && savedText === event.sent) {
        update({ text: '' })
        cancel()
        dirty = false
        savedText = ''
        void erase()
        return
      }
      if (text !== '') {
        dirty = true
        flush()
        return
      }
      cancel()
      dirty = false
      savedText = ''
      void erase()
      return
    }
    if (text !== '') return
    update({ text: event.sent })
    const saved = savedText === event.sent && requestedText === undefined
    dirty = !saved
    if (!saved) flush()
  }

  function listen(): void {
    if (unsubscribe) return
    const listener = (event: SendEvent) => {
      if (event.owner !== owner) onOtherSend(event)
    }
    shared.listeners.add(listener)
    unsubscribe = () => { shared.listeners.delete(listener) }
  }

  return {
    getState,
    subscribe,

    /** Loads the saved draft; fills the composer only if the user has not typed yet. */
    start(): void {
      if (disposed) {
        disposed = false
        // dispose() may have pruned the idle session record; rejoin the live one if there is one.
        shared = acquire()
      }
      listen()
      if (started) return
      started = true
      void drafts.get(hostId, sessionId).then(
        value => {
          if (disposed) return
          const disk = value ?? ''
          if (skipLoad) {
            if (!touched) dirty = false
            return
          }
          // A reopened session does not fill from disk while a send of its session is in flight.
          if (shared.pending.size > 0) {
            if (lastSettledSeq === 0) savedText = disk
            if (!touched) dirty = false
            return
          }
          if (lastSettledSeq === 0) savedText = disk
          if (!touched) {
            if (getState().text !== disk) update({ text: disk })
            dirty = false
          } else if (requestedText === undefined && getState().text === disk) {
            dirty = false
          }
        },
        () => {
          if (disposed) return
          if (skipLoad) return
          if (lastSettledSeq === 0) savedText = ''
          if (!touched) dirty = false
        }
      )
    },

    change,
    flush,

    /** Switching sessions, losing focus or going to the background saves now. */
    dispose(): void {
      if (disposed) return
      flush()
      cancel()
      disposed = true
      unsubscribe?.()
      unsubscribe = undefined
      release(shared)
    },

    /** Clears the composer for `prompt.submit` and returns the text submitted. */
    beginSend(): string | undefined {
      if (disposed) return undefined
      const text = getState().text
      if (text.trim() === '') return undefined
      cancel()
      sending = text
      dirty = false
      update({ text: '' })
      const token = Symbol(text)
      const tokens = ownSends.get(text) ?? []
      ownSends.set(text, [...tokens, token])
      shared.pending.set(token, { sent: text, owner, writeSeq: shared.writeSeq })
      return text
    },

    /** The host accepted the prompt: the draft it became is gone. */
    accepted(sent: string): void {
      if (sending === sent) sending = undefined
      const entry = finishSend(sent, 'accepted')
      // Text typed while the prompt was in flight is a newer draft and replaces the sent one.
      if (getState().text !== '') {
        flush()
        return
      }
      cancel()
      dirty = false
      // While another composer is live for this session, it owns the disk (it may hold newer text).
      if (disposed && shared.listeners.size > 0) return
      if (newerDraft(entry?.writeSeq ?? shared.writeSeq, sent, true)) return
      void erase()
    },

    /** The host refused the prompt: the draft stays, back in the composer when it is empty. */
    refused(sent: string): void {
      if (sending === sent) sending = undefined
      const entry = finishSend(sent, 'refused')
      if (getState().text !== '') return
      if (disposed && shared.listeners.size > 0) return
      if (disposed) {
        dirty = false
        if ((savedText === sent && requestedText === undefined) || requestedText === sent) return
        if (newerDraft(entry?.writeSeq ?? shared.writeSeq, sent, false)) return
        void write(sent)
        return
      }
      const saved = savedText === sent && requestedText === undefined
      update({ text: sent })
      dirty = !saved
      if (!saved) flush()
    }
  }
}
