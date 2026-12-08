// Design 0001 §3.1: host configuration.

import type { Secret } from './secret'

/** A host's stable local id: a random UUID assigned by the host store (design 0002 §3). */
export type HostId = string

export interface HostConfig {
  id: HostId
  /** `https://host[:port][/prefix]`; the prefix is kept on every path (§3.3). */
  baseUrl: string
  /** Sent with every request to the host, e.g. a Cloudflare Access token. */
  customHeaders: CustomHeader[]
  /** The user's opt-in to plain HTTP; allowed only for the local names of §3.2 even then. */
  allowCleartext: boolean
  /** The Hermes Agent profile to open; absent: the gateway's default. */
  profile?: string
}

export interface CustomHeader {
  name: string
  value: Secret
}
