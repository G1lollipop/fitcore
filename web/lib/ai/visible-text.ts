/**
 * A letter, digit, symbol or punctuation mark that can be seen. Leaves out spaces
 * and the characters that show nothing: zero-width ones, soft hyphens, direction
 * marks, fillers and the empty braille cell.
 */
const VISIBLE = /(?!\p{Default_Ignorable_Code_Point}|\u2800)[\p{L}\p{N}\p{P}\p{S}]/u

/** Whether a reply shows anything; one that does not counts as empty. */
export const hasVisibleText = (text: string) => VISIBLE.test(text)
