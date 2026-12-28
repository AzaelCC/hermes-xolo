/** The theme's easing is a CSS `cubic-bezier(…)` for the web; React Native wants the four numbers. */
export function bezierPoints(css: string): [number, number, number, number] {
  const [x1, y1, x2, y2] = css.slice(css.indexOf('(') + 1, css.lastIndexOf(')')).split(',').map(Number)
  return [x1 ?? 0, y1 ?? 0, x2 ?? 1, y2 ?? 1]
}
