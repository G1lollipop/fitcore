import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CoachProvider, useCoach } from '@/components/ai-chat/coach-context'
import { MobileTabBar } from '../mobile-tab-bar'
import { TopBar } from '../top-bar'

vi.mock('@/components/settings/settings-context', () => ({ useSettings: () => ({ open: vi.fn() }) }))

function Shell({ bar }: { bar: 'phone' | 'desktop' }) {
  const [nav, setNav] = useState('dashboard')
  const Bar = bar === 'phone' ? MobileTabBar : TopBar
  return (
    <CoachProvider>
      <Bar activeNav={nav} onNavChange={setNav} userName="Sam" />
      <State nav={nav} />
    </CoachProvider>
  )
}
const State = ({ nav }: { nav: string }) => (
  <output>{`${nav}, coach ${useCoach().isOpen ? 'open' : 'closed'}`}</output>
)

const tab = (name: string) =>
  within(screen.getByRole('navigation')).getByRole('button', { name })
const state = () => screen.getByRole('status').textContent

describe('phone tab bar', () => {
  it('has Today, Record and Coach, and treats the coach as a page', async () => {
    const user = userEvent.setup({ delay: null })
    render(<Shell bar="phone" />)
    expect(
      within(screen.getByRole('navigation')).getAllByRole('button').map((b) => b.textContent)
    ).toEqual(['Today', 'Record', 'Coach'])

    await user.click(tab('Record'))
    await user.click(tab('Coach'))
    expect(state()).toBe('nutrition, coach open')
    expect(tab('Coach')).toHaveAttribute('aria-current', 'page')
    expect(tab('Record')).not.toHaveAttribute('aria-current')

    await user.click(tab('Today'))
    expect(state()).toBe('dashboard, coach closed')
    expect(tab('Today')).toHaveAttribute('aria-current', 'page')
  })
})

describe('top bar', () => {
  it('shows a plain wordmark and opens the coach beside the current page', async () => {
    const user = userEvent.setup({ delay: null })
    render(<Shell bar="desktop" />)
    expect(screen.getByText('FitCore')).toBeInTheDocument()

    await user.click(tab('Coach'))
    expect(state()).toBe('dashboard, coach open')
    expect(tab('Coach')).toHaveAttribute('aria-expanded', 'true')
    expect(tab('Today')).toHaveAttribute('aria-current', 'page')

    await user.click(tab('Coach'))
    expect(state()).toBe('dashboard, coach closed')
  })
})
