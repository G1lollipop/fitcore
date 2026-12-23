/** At most `max` characters, without half an emoji at the end: Postgres refuses that in JSON. */
export const cutText = (text: string, max: number) =>
  text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')
