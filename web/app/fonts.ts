import { preload } from 'react-dom'

// Figtree (variable, 400–900) is self-hosted: see app/fonts.css. Preload the Latin file so it
// downloads with the page; Latin Extended loads only when a page shows its characters.
export const PRELOADED_FONTS = ['/fonts/figtree-latin.4ba7d3d0.woff2']

export function preloadFonts() {
  for (const href of PRELOADED_FONTS) {
    preload(href, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  }
}
