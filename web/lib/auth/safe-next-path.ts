/**
 * The in-app path to open after sign-in, taken from an untrusted `next` query value.
 *
 * Only a path on this site is accepted. Anything that would leave the site falls back
 * to the home page: another host, a protocol-relative `//host`, a backslash variant,
 * an `@host` that turns the origin into user info, or another scheme.
 */
export function safeNextPath(next: string | null, origin: string): string {
  if (!next || !next.startsWith('/')) return '/'
  try {
    const url = new URL(next, origin)
    if (url.origin !== origin) return '/'
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return '/'
  }
}
