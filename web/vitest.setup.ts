import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

// The food editor and the meal page import these, and they would load the AI client and
// the database, which need keys. A test about one of them uses `vi.unmock`.
vi.mock('@/app/actions/estimateFood', () => ({ estimateFood: vi.fn() }))
vi.mock('@/app/actions/parseFoodFromPhoto', () => ({ parseFoodFromPhoto: vi.fn() }))
