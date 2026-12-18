import { describe, expect, it } from 'vitest'
import { safeNextPath } from '../safe-next-path'

const origin = 'https://fitcore.example'

describe('safeNextPath', () => {
  it('defaults to the home page', () => {
    expect(safeNextPath(null, origin)).toBe('/')
    expect(safeNextPath('', origin)).toBe('/')
  })

  it('keeps paths on this site, with their query and hash', () => {
    expect(safeNextPath('/', origin)).toBe('/')
    expect(safeNextPath('/onboarding?reassess=true', origin)).toBe('/onboarding?reassess=true')
    expect(safeNextPath('/sign-in#top', origin)).toBe('/sign-in#top')
  })

  it('never leads to another site', () => {
    for (const next of [
      '@evil.example',
      '@evil.example/path',
      '//evil.example',
      '//evil.example/sign-in',
      '/\\evil.example',
      '/\\/evil.example',
      'https://evil.example',
      'evil.example',
      'javascript:alert(1)',
      ' /onboarding',
    ]) {
      const path = safeNextPath(next, origin)
      expect(path.startsWith('/') && !path.startsWith('//'), next).toBe(true)
      expect(new URL(`${origin}${path}`).origin, next).toBe(origin)
    }
  })
})
