import { StyleSheet, Text as NativeText, type TextProps as NativeTextProps } from 'react-native'
import { useStyles, type Theme } from './theme'

type TextVariant = 'body' | 'bodyStrong' | 'small' | 'caption'
type TextTone = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'danger' | 'warning'

interface TextProps extends Omit<NativeTextProps, 'style'> {
  variant?: TextVariant
  tone?: TextTone
}

/** Prose and meta on a screen: design 0003 §4.4's type styles and §4.2's text roles. */
export function Text({ variant = 'body', tone = 'primary', ...text }: TextProps) {
  const styles = useStyles(makeStyles)
  return <NativeText {...text} style={[styles[variant], styles[tone]]} />
}

const makeStyles = (t: Theme) => StyleSheet.create({
  body: { ...t.type.body, color: t.colors.textPrimary },
  bodyStrong: { ...t.type.bodyStrong, color: t.colors.textPrimary },
  small: { ...t.type.small, color: t.colors.textPrimary },
  caption: { ...t.type.caption, color: t.colors.textPrimary },
  primary: { color: t.colors.textPrimary },
  secondary: { color: t.colors.textSecondary },
  tertiary: { color: t.colors.textTertiary },
  accent: { color: t.colors.textAccent },
  danger: { color: t.colors.dangerText },
  warning: { color: t.colors.warningText }
})
