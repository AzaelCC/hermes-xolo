// Design 0004 §10 (R20): one open composer's draft. It is saved 400 ms after the last key, and at
// once when the composer loses focus, the session changes or the app goes to the background. A
// sent draft is deleted only once `prompt.submit` accepts it; a refused one stays. Failures keep
// the text in memory and say why once.
import { DataError, type AppApi } from '@xolo/data'
import type { HostId } from '@xolo/hermes-client/host'
import { createStore } from './store'

export const DRAFT_SAVE_DELAY_MS = 400
export const DRAFT_TOO_LARGE_MESSAGE = 'This draft is too long to keep on the device.'
export const DRAFT_NOT_SAVED_MESSAGE = "This draft isn't saved on the device."
export type ComposerDraftNotice = typeof DRAFT_TOO_LARGE_MESSAGE | typeof DRAFT_NOT_SAVED_MESSAGE

export interface ComposerDraftState {
  text: string
  /** One message at a time; it stays until a later write succeeds (design 0004 §10). */
  notice?: ComposerDraftNotice
}

type Drafts = Pick<AppApi['drafts'], 'get' | 'set' | 'delete'>

function noticeFor(error: unknown): ComposerDraftNotice {
  return error instanceof DataError && error.kind === 'tooLarge'
    ? DRAFT_TOO_LARGE_MESSAGE
    : DRAFT_NOT_SAVED_MESSAGE
}

export function createComposerDraft(drafts: Drafts, hostId: HostId, sessionId: string) {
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

  /** Clears the composer for `prompt.submit` and returns the text submitted. */
  function beginSend(): string | undefined {
    if (disposed) return undefined
    const text = getState().text
    if (text.trim() === '') return undefined
    cancel()
    sending = text
    dirty = false
    update({ text: '' })
    return text
  }

  /** The host accepted the prompt: the draft it became is gone. */
  function accepted(sent: string): void {
    if (sending === sent) sending = undefined
    // Text typed while the prompt was in flight is a newer draft and replaces the sent one.
    if (getState().text !== '') {
      flush()
      return
    }
    cancel()
    dirty = false
    void erase()
  }

  /** The host refused the prompt: the draft stays, even if it had not been saved yet. */
  function refused(sent: string): void {
    if (sending === sent) sending = undefined
    if (getState().text !== '') return
    dirty = false
    if ((savedText === sent && requestedText === undefined) || requestedText === sent) return
    void write(sent)
  }

  return {
    getState,
    subscribe,

    /** Loads the saved draft; fills the composer only if the user has not typed yet. */
    start(): void {
      if (started || disposed) return
      started = true
      void drafts.get(hostId, sessionId).then(
        value => {
          if (disposed) return
          const disk = value ?? ''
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
    },

    beginSend,
    accepted,
    refused
  }
}

export type ComposerDraft = ReturnType<typeof createComposerDraft>
