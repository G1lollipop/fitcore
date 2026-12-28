import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import bylines from '@/research-index/bylines.json'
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

  it('is headed as related, and shows no numbers', () => {
    render(
      <CitationsList
        citations={['Sleep', 'Protein'].map((title) => ({ source: `${title}.txt`, title, snippet: '' }))}
      />
    )
    expect(screen.getByRole('heading')).toHaveTextContent('Related research')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Sleep', 'Protein'])
  })

  it('shows no sentence out of a passage, which can be beside the question', () => {
    const snippet = 'Energy balance decides whether body weight changes.'
    render(<CitationsList citations={[{ title: 'Protein', source: 'auto_issn_protein.txt', snippet }]} />)
    expect(screen.getByRole('listitem')).toHaveTextContent(
      /^Protein \(opens in a new tab\)Ralf Jäger et al\. · CC BY 4\.0$/
    )
  })

  it('says whose each work is and under which licence', () => {
    for (const [source] of works)
      expect((bylines as Record<string, string>)[source], source).toMatch(/^.+ · (CC BY|Public domain)/)
    render(<CitationsList citations={[{ title: 'Protein', source: 'auto_issn_protein.txt', snippet: '' }]} />)
    expect(screen.getByText(/^Ralf Jäger et al\. · CC BY 4\.0$/)).toBeInTheDocument()
  })

  it('opens a source that is an address itself', () => {
    render(<CitationsList citations={[{ title: 'Protein', source: ' https://example.org/a ', snippet: '' }]} />)
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.org/a')
  })
})
