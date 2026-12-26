import { expect, it } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { micProblem } from '../use-speech-input'

it('says how to allow a blocked microphone, and only then', () => {
  for (const error of ['not-allowed', 'service-not-allowed']) {
    expect(micProblem(en, error)).toMatch(/blocked.*browser settings/)
  }
  expect(micProblem(en, 'network')).toBe(en.logForm.quick.micError)
})
