// The kind of a tool, from its name (design 0005 §6.8). One table, so the row's glyph and the rest
// of the transcript agree on what a tool did.

import type { ToolKind } from './model'

// Every tool Hermes Agent registers at the pin (spec/hermes/contract.properties), plus the provider
// tools its toolsets name. A name the host adds later maps to `other` until it is classified here.
const TOOL_KINDS: Readonly<Record<string, ToolKind>> = {
  // Reading files, terminals and media.
  read_file: 'read',
  read_terminal: 'read',
  read_window_below: 'read',
  skills_list: 'read',
  skill_view: 'read',
  vision_analyze: 'read',
  video_analyze: 'read',

  // Searching files and past sessions.
  search_files: 'search',
  session_search: 'search',

  // Changing files.
  patch: 'edit',
  write_file: 'write',
  skill_manage: 'write',

  // Running commands, code and processes.
  terminal: 'run',
  execute_code: 'run',
  process_manage: 'run',
  close_terminal: 'run',

  // The web and the browser.
  web_search: 'web',
  web_extract: 'web',
  x_search: 'web',
  browser_cdp: 'web',
  browser_dialog: 'web',
  browser_exec: 'web',
  browser_vault: 'web',

  // Delegated work.
  delegate_task: 'delegate',

  // The rest: agent housekeeping, media, desktop UI and task boards.
  annotate_preview: 'other',
  clarify: 'other',
  computer_use: 'other',
  cronjob_manage: 'other',
  desktop_preview: 'other',
  desktop_project: 'other',
  discord: 'other',
  discord_admin: 'other',
  drive_preview: 'other',
  focus_pane: 'other',
  gui_tour: 'other',
  image_generate: 'other',
  kanban_attach: 'other',
  kanban_attach_url: 'other',
  kanban_attachments: 'other',
  kanban_block: 'other',
  kanban_comment: 'other',
  kanban_complete: 'other',
  kanban_create: 'other',
  kanban_heartbeat: 'other',
  kanban_link: 'other',
  kanban_list: 'other',
  kanban_request_changes: 'other',
  kanban_request_review: 'other',
  kanban_schedule: 'other',
  kanban_show: 'other',
  kanban_unblock: 'other',
  manage_catalog: 'other',
  manage_connections: 'other',
  memory: 'other',
  react_to_message: 'other',
  set_theme: 'other',
  setup_beat: 'other',
  show_tip: 'other',
  text_to_speech: 'other',
  todo_list: 'other',
  video_generate: 'other',
  xai_video_edit: 'other',
  xai_video_extend: 'other'
}

/** The kind of *name*, else `other` for a tool this build does not know. */
export function toolKindOf(name: string): ToolKind {
  // A plain index would answer inherited keys such as `constructor`; only the table's own names count.
  return Object.hasOwn(TOOL_KINDS, name) ? (TOOL_KINDS[name] ?? 'other') : 'other'
}
