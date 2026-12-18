import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PRELOADED_FONTS } from '../fonts'

// A wrong path or name in app/fonts.css fails silently in the browser (text falls back to
// Arial), so check the CSS, the files in public/fonts and the preload list against each other.
const css = readFileSync(path.join(__dirname, '..', 'fonts.css'), 'utf8')
const fontDir = path.join(__dirname, '..', '..', 'public', 'fonts')
const files = readdirSync(fontDir).filter((name) => name.endsWith('.woff2'))

const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
  family: /font-family:\s*'([^']+)'/.exec(body)?.[1],
  weight: /font-weight:\s*(\d+)/.exec(body)?.[1],
  url: /url\('([^']+)'\)/.exec(body)?.[1],
  range: /unicode-range:\s*([^;]+);/.exec(body)?.[1].replace(/\s+/g, ' '),
}))
const webFaces = faces.filter((face) => face.url)

describe('self-hosted fonts', () => {
  it('keeps the weights the app loaded from Google Fonts', () => {
    const weights = (family: string) => [
      ...new Set(webFaces.filter((face) => face.family === family).map((face) => face.weight)),
    ]
    expect(weights('Inter')).toEqual(['400', '500', '600', '700'])
    expect(weights('Space Grotesk')).toEqual(['500', '700'])
  })

  it('points every rule at a file in public/fonts and uses every file', () => {
    const used = [...new Set(webFaces.map((face) => face.url))].sort()
    expect(used).toEqual(files.map((name) => `/fonts/${name}`).sort())
  })

  it('names each file by its content, so the year-long cache cannot serve an old font', () => {
    for (const name of files) {
      const digest = createHash('sha256')
        .update(readFileSync(path.join(fontDir, name)))
        .digest('hex')
      expect(name).toMatch(new RegExp(`\\.${digest.slice(0, 8)}\\.woff2$`))
    }
  })

  it('preloads the Latin file of each family', () => {
    const latin = webFaces.filter((face) => face.range?.startsWith('U+0000-00FF'))
    expect([...new Set(latin.map((face) => face.url))].sort()).toEqual([...PRELOADED_FONTS].sort())
  })

  it('gives each family its size-adjusted fallback and ships its license', () => {
    for (const family of ['Inter', 'Space Grotesk']) {
      expect(faces.some((face) => face.family === `${family} Fallback`)).toBe(true)
      expect(css).toContain(`'${family}', '${family} Fallback'`)
      expect(existsSync(path.join(fontDir, `${family.replace(' ', '')}-OFL.txt`))).toBe(true)
    }
  })
})
