// The IPC channels between main and the preload. The renderer never sees these names.
export const INVOKE_CHANNEL = 'xolo:invoke'
export const CHANGE_CHANNEL = 'xolo:hosts-changed'
export const AUTH_STATE_CHANNEL = 'xolo:auth-state'
export const RESUME_CHANNEL = 'xolo:resume'
export const REGISTER_PREVIEW_CHANNEL = 'xolo:preview-register'
export const RELEASE_PREVIEW_CHANNEL = 'xolo:preview-release'
export const OPEN_LINK_CHANNEL = 'xolo:open-link'
