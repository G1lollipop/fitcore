import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import ErrorPage from '../error'
import NotFound from '../not-found'

const text = en.resilience

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('the error page can try again and leads back to Today', () => {
  const retry = vi.fn()
  render(<ErrorPage error={new Error('secret detail')} retry={retry} />)
  expect(screen.getByRole('heading', { level: 1, name: text.errorTitle })).toBeInTheDocument()
  expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: en.common.tryAgain }))
  expect(retry).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('link', { name: text.backToToday })).toHaveAttribute('href', '/')
})

it('the not-found page leads back to Today', () => {
  render(<NotFound />)
  expect(screen.getByRole('heading', { level: 1, name: text.notFoundTitle })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: text.backToToday })).toHaveAttribute('href', '/')
})
