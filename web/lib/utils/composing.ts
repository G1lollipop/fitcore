import type { KeyboardEvent } from 'react'

/**
 * An input method (Chinese, Japanese, Korean) is using this key, for example Enter to
 * choose a word: it must not send the text. Safari ends the composition before it reports
 * the key, and only the old key code 229 still tells.
 */
export const isComposing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229
