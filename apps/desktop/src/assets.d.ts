// esbuild's `file` loader copies the asset beside the bundle and hands the bundle its file name;
// the desktop build passes `--loader:.png=file` for the window icon (design 0003 §3.3).
declare module '*.png' {
  const file: string
  export default file
}
