import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import links from '@/research-index/links.json'
import titles from '@/research-index/titles.json'
import { CitationsList } from '../citations-list'

const works = Object.entries(titles)

describe('the sources under an answer', () => {
  it('knows an https link for every work in the shipped index', () => {
    expect(works.length).toBeGreaterThan(200)
    for (const [source] of works) {
      const link = (links as Record<string, string>)[source]
      expect(link, source).toBeTruthy()
      const { protocol, hostname, username } = new URL(link!)
      expect([protocol, hostname.includes('.'), username], source).toEqual(['https:', true, ''])
    }
  })

  it('opens each work in a new tab, by its file name alone', () => {
    render(<CitationsList citations={works.map(([source, title]) => ({ source, title, snippet: '' }))} />)
    const shown = screen.getAllByRole('link')
    expect(shown).toHaveLength(works.length)
    works.forEach(([source, title], i) => {
      expect(shown[i]).toHaveAttribute('href', (links as Record<string, string>)[source])
      expect(shown[i]).toHaveTextContent(`${title} (opens in a new tab)`)
      expect(shown[i]).toHaveAttribute('target', '_blank')
      expect(shown[i]).toHaveAttribute('rel', 'noopener noreferrer')
    })
  })

  it.each(['unknown_work.txt', 'ISSN Position Stand', 'javascript:alert(1)', 'constructor', ''])(
    'leaves a work without a link as text: "%s"',
    (source) => {
      render(<CitationsList citations={[{ title: 'Protein', source, snippet: 'Per day' }]} />)
      expect(screen.getByText('Protein')).toBeInTheDocument()
      expect(screen.queryByRole('link')).not.toBeInTheDocument()
    }
  )

  it('shows the number each work has in the answer, and none for a work named by its title', () => {
    const cited = (title: string, number?: number) => ({ source: `${title}.txt`, title, snippet: '', number })
    const { unmount } = render(<CitationsList citations={[cited('Sleep', 2), cited('Protein', 4)]} />)
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['2. Sleep', '4. Protein'])
    unmount()
    render(<CitationsList citations={[cited('Sleep')]} />)
    expect(screen.getByRole('listitem').textContent).toBe('Sleep')
  })

  it.each([
    ['## Protein timing Thanks to **a lot** of work', 'Protein timing Thanks to a lot of work'],
    ['end of it. ### 3.2. Carbohydrates The _addition_', 'end of it. 3.2. Carbohydrates The addition'],
    ['Effects of <i>Withania</i>, p < 0.05, # = different, vitamin_b_12', 'Effects of Withania, p < 0.05, # = different, vitamin_b_12'],
  ])('shows the preview "%s" as plain text', (snippet, shown) => {
    render(<CitationsList citations={[{ title: 'Protein', source: 'a', snippet }]} />)
    expect(screen.getByText(shown)).toBeInTheDocument()
  })

  it.each(['', '| Group | Time | T1 | T2 | |---|---|---|---| | pre | post | 2 h | 24 h |', 'Table 7 | Subgroup name | SMD |'])(
    'shows only the title for the preview "%s"',
    (snippet) => {
      render(<CitationsList citations={[{ title: 'Protein', source: 'a', snippet }]} />)
      expect(screen.getByRole('listitem')).toHaveTextContent(/^Proteina$/)
    }
  )

  it('opens a source that is an address itself', () => {
    render(<CitationsList citations={[{ title: 'Protein', source: ' https://example.org/a ', snippet: '' }]} />)
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.org/a')
  })
})
