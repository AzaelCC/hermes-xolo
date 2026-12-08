// Design 0002 §7.2: Expo's fetch, not React Native's global one. Global fetch is the whatwg-fetch
// polyfill over XMLHttpRequest: it ignores `redirect` and the native layer follows a 3xx by itself,
// so the host's custom headers could cross to another origin. expo/fetch passes the redirect mode
// to OkHttp and NSURLSession, which do not follow a redirect in 'manual' mode.
//
// Mobile only. The desktop renderer uses main's net.fetch, and expo/fetch is a stub on the web.

import { fetch as expoFetch } from 'expo/fetch'

import type { FetchLike } from './http-transport'

export const mobileFetch: FetchLike = (url, init) => expoFetch(url, init)
