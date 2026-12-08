// Design 0001 §3.6: what each platform provides. The apps implement these (mobile in apps/app,
// desktop in Electron main); only @xolo/hermes-client calls them.

export interface HttpRequest {
  method: string
  url: string
  headers: Record<string, string>
  body?: string
  signal: AbortSignal
}

export interface HttpResponse {
  status: number
  /** Header names in any case; the client looks them up case-insensitively. */
  headers: Record<string, string>
  body: string
}

/** Mobile: expo/fetch; desktop main: net.request. */
export interface HttpTransport {
  /**
   * Sends one request and resolves with any HTTP answer, whatever its status. Rejects only when no
   * answer arrived: DNS, connect, TLS, offline, or `signal` aborted. It may reject with a
   * `HermesError` of kind `tls` or `unreachable` when the platform says which it was.
   *
   * Does not follow redirects: a 3xx returns its status and headers (desktop may omit its body).
   * Following one to another origin would carry the host's custom headers there.
   */
  send(req: HttpRequest): Promise<HttpResponse>
}

/** Mobile: expo-secure-store; desktop main: safeStorage (async API). */
export interface SecretStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

/** Mobile: our Expo module; desktop main: node:http. Its contract is §4.3. */
export interface LoopbackReceiver {
  /**
   * Binds 127.0.0.1 on a free port and answers every request with `page`. Returns the port.
   * The promise settles even if stop() is called before the bind completes.
   */
  start(page: string): Promise<number>
  /** The request target (path and query) of the next GET request; rejects after `timeoutMs`. */
  next(timeoutMs: number): Promise<string>
  stop(): void
}

/** Mobile: expo-web-browser; desktop main: shell.openExternal. */
export interface BrowserLauncher {
  open(url: string): void
  /** Dismisses an in-app tab where there is one; else a no-op. Must not chain on a result. */
  close(): void
}

/** Mobile: expo-crypto; desktop main: node:crypto. React Native has no Web Crypto. */
export interface Random {
  bytes(n: number): Uint8Array
  sha256(data: Uint8Array): Promise<Uint8Array>
}

/** Mobile: React Native's WebSocket; desktop renderer: §7.3. */
export type SocketOpener = (url: string, protocols: string[], headers: Record<string, string>) => WebSocket
