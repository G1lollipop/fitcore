import { preload } from 'react-dom'

// Inter (400–700) and Space Grotesk (500, 700) are self-hosted: see app/fonts.css. Like
// next/font before, preload the Latin files so they download with the page; the other
// subsets load only when a page shows their characters.
export const PRELOADED_FONTS = [
  '/fonts/inter-latin.b7d69baf.woff2',
  '/fonts/space-grotesk-latin.a0d054c4.woff2',
]

export function preloadFonts() {
  for (const href of PRELOADED_FONTS) {
    preload(href, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  }
}
