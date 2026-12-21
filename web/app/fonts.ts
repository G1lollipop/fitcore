import { preload } from 'react-dom'

// Schibsted Grotesk (variable, 400–900) is self-hosted: see app/fonts.css. Preload the Latin
// and digit files so they download with the page; Latin Extended loads only when a page shows
// its characters.
export const PRELOADED_FONTS = [
  '/fonts/schibsted-grotesk-latin.4c8b93f4.woff2',
  '/fonts/schibsted-grotesk-digits.15a12e37.woff2',
]

export function preloadFonts() {
  for (const href of PRELOADED_FONTS) {
    preload(href, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  }
}
