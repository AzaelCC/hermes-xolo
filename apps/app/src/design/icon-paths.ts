// The line icons of design 0003 §6.11, on a 24-unit grid with a 1.8 stroke. Data only, so the React
// Native screens (icons.tsx) and the DOM transcript draw the same shapes. Icons added for the
// transcript are taken from Lucide (ISC).

export const iconPaths = {
  arrowDown: 'M12 5v14M6 13l6 6 6-6',
  back: 'M15 5l-7 7 7 7',
  send: 'M12 19V5M6 11l6-6 6 6',
  plus: 'M12 5v14M5 12h14',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  search: 'M15.5 15.5L20 20',
  settings: 'M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
  file: 'M6 2.5h7.5l4.5 4.5v14.5H6zM13.5 2.5V7H18',
  fileText: 'M6 2.5h7.5l4.5 4.5v14.5H6zM13.5 2.5V7H18M9 12h6M9 16h6',
  terminal: 'M4 6l5 6-5 6M12 18h8',
  pencil: 'M15.5 4l4.5 4.5L9 19.5H4.5V15z',
  globe: 'M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18',
  split: 'M16 3h5v5M8 3H3v5M12 22v-8.3a4 4 0 00-1.2-2.9L3 3M15 9l6-6',
  wrench: 'M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.8-3.8a6 6 0 01-7.9 7.9l-6.9 6.9a2.1 2.1 0 01-3-3l6.9-6.9a6 6 0 017.9-7.9z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  check: 'M5 12.5l4.5 4.5L19 7',
  step: 'M3 20h5v-5h5v-5h5V5',
  alert: 'M12 7.5v5M12 16.5v.1',
  plug: 'M9 3v4.5M15 3v4.5M6 7.5h12V12a6 6 0 01-12 0zM12 18v3.75',
  archive: 'M4.5 4h15A1.5 1.5 0 0121 5.5v2A1.5 1.5 0 0119.5 9h-15A1.5 1.5 0 013 7.5v-2A1.5 1.5 0 014.5 4zM5 9v10h14V9M10 13h4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  warning: 'M12 4l9 16H3zM12 10v4M12 17v.5'
} as const

export type IconPathName = keyof typeof iconPaths

/** The circles some icons have beside their path. */
export const iconCircles: Partial<Record<IconPathName, { cx: number; cy: number; r: number }>> = {
  search: { cx: 10.5, cy: 10.5, r: 6.5 },
  settings: { cx: 12, cy: 12, r: 3 },
  globe: { cx: 12, cy: 12, r: 9 },
  alert: { cx: 12, cy: 12, r: 9 }
}
