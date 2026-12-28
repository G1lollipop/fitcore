import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TrainingMode } from '@/components/training/training-mode'
import { en } from '@/lib/i18n/dictionaries/en'
import { ChatWindow } from '../chat-window'

vi.mock('@/app/actions/chat', () => ({ submitMessageFeedback: vi.fn() }))
vi.mock('@/app/actions/training', () => ({ finishTrainingSession: vi.fn() }))
vi.mock('@/lib/queries/training-history', () => ({
  useExerciseHistory: () => ({ data: [], isFetching: false, isUnread: false, refetch: vi.fn() }),
  useForgetWorkoutSets: () => vi.fn(),
}))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

/** What `under-workout:` in globals.css matches, and in which windows. */
const [, media, selector] = /@custom-variant under-workout \{\s*@media (\(.*?\)) \{\s*&:where\((.*)\) \{/.exec(
  readFileSync(path.resolve(__dirname, '../../../app/globals.css'), 'utf8')
)!

const page = (training: boolean, otherTab = false) => {
  const none = vi.fn()
  const chat: ComponentProps<typeof ChatWindow> = {
    conversationId: 'c1',
    sessionOptions: [],
    isLoadingHistory: false,
    messages: [],
    isTyping: false,
    input: '',
    setInput: none,
    onClose: none,
    onSwitchConversation: none,
    onStartNewChat: none,
    onClearHistory: none,
    onStop: none,
    onRetry: none,
    onSend: none,
  }
  const day = { day: 1, name: 'Push', exercises: [{ name: 'Dips', sets: 3, reps_min: 8, reps_max: 10 }] }
  return (
    <div data-coach-open>
      <main hidden={otherTab}>
        {training && <TrainingMode planId="p" userId="u" day={day as never} onClose={none} onFinish={none} />}
      </main>
      <ChatWindow {...chat} />
    </div>
  )
}

// Covered, but still in the way of Tab and read by screen readers.
it('hides the coach while a workout covers it, and only then', () => {
  const { rerender } = render(page(false))
  const coach = screen.getByRole('complementary', { name: en.aiChat.coach })
  expect(coach).toHaveClass('under-workout:invisible')
  expect(coach.matches(selector!)).toBe(false)
  rerender(page(true))
  expect(coach.matches(selector!)).toBe(true)
  // Another tab was tapped just after Start, so the workout is not on the screen.
  rerender(page(true, true))
  expect(coach.matches(selector!)).toBe(false)
  // From there on the coach is beside the workout.
  expect(media).toBe('(max-width: 72.99rem)')
})
