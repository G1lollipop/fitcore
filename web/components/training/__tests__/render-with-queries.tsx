import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { en } from '@/lib/i18n/dictionaries/en'

/** Render inside a query cache of its own, where a failed read is not tried again by itself. */
export function renderWithQueries(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(ui, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
}

/** Taps Finish, and says yes when sets are left. */
export function finishTraining() {
  fireEvent.click(screen.getByText('Finish Training'))
  const anyway = screen.queryByRole('button', { name: en.training.mode.finishAnyway })
  if (anyway) fireEvent.click(anyway)
}
