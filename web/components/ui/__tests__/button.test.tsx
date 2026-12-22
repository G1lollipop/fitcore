import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from '../button'

const css = readFileSync('app/globals.css', 'utf8').replace(/\s+/g, ' ')

describe('pressed states', () => {
  it.each(['default', 'destructive', 'outline', 'ghost'] as const)(
    'a %s button has its own pressed fill instead of the general fade',
    (variant) => {
      render(<Button variant={variant}>Save</Button>)
      const { className } = screen.getByRole('button')
      expect(className).toMatch(/active:bg-/)
      expect(className).toContain('active:opacity-100')
      // At once on touch; only the release fades.
      expect(className).toContain('active:duration-0')
    }
  )

  it('every other control that is not disabled fades while pressed', () => {
    expect(css).toMatch(
      /:is\(button, a\[href\], \[role='button'\]\):active:not\(:disabled, \[aria-disabled='true'\]\) \{ opacity: 0\.5; \}/
    )
    render(<Button variant="link">More</Button>)
    expect(screen.getByRole('button').className).not.toContain('active:opacity-100')
  })
})
