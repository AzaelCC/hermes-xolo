// The stepped fret (xicalcoliuhqui, design 0003 §3.3) on a 48 × 11 grid. Data only, so the React
// Native Fret (icons.tsx) and the DOM transcript's status line draw the same shape.

export const fretBase = 'M0 9.5H48'

/** The three steps, apart so the transcript can animate them one after another. */
export const fretSteps = [0, 16, 32].map(x =>
  `M${x + 3} 9.5V7H${x + 5}V4.5H${x + 7}V1.5H${x + 15}V7H${x + 10.5}V4.5`
)
