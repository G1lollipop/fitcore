import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useKeepPlace } from '../hooks/use-keep-place'

// jsdom has no layout: ten messages, each as high as `row`, in a list `view` high.
let row = 100
let view = 300
let width = 800
let top = 0
let resized = () => {}

function List() {
  const ref = useRef<HTMLDivElement>(null)
  useKeepPlace(ref)
  return (
    <div ref={ref} data-testid="list">
      <div data-messages>
        {Array.from({ length: 10 }, (_, i) => (
          <p key={i} />
        ))}
      </div>
    </div>
  )
}

beforeEach(() => {
  ;[row, view, width, top] = [100, 300, 800, 0]
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        resized = run
      }
      observe() {}
      disconnect() {}
    }
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function setup(at: number) {
  const set = (next: number) => (top = Math.max(0, Math.min(next, 10 * row - view)))
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const i = [...(this.parentElement?.children ?? [])].indexOf(this)
    return (this.tagName === 'P'
      ? { top: i * row - top, bottom: (i + 1) * row - top, height: row }
      : { top: 0 }) as DOMRect
  })
  top = at
  const list = render(<List />).getByTestId('list')
  Object.defineProperties(list, {
    clientHeight: { get: () => view },
    clientWidth: { get: () => width },
    scrollHeight: { get: () => 10 * row },
    scrollTop: { get: () => top },
    scrollTo: { value: (to: ScrollToOptions) => set(to.top!) },
    scrollBy: { value: (by: ScrollToOptions) => set(top + by.top!) },
  })
  // As on the first size the list gets, then the user scrolls.
  resized()
  top = at
  list.dispatchEvent(new Event('scroll'))
  return (next: { row?: number; view?: number; width?: number }) => {
    ;({ row = row, view = view, width = width } = next)
    // The browser reports a scroll of its own before the new size is observed.
    list.dispatchEvent(new Event('scroll'))
    resized()
    return top
  }
}

it('keeps the same message at the top when its text wraps anew', () => {
  const resize = setup(450)
  // Half of the fifth message was read: half of it still is, narrow, wide and back.
  expect(resize({ width: 320, row: 260 })).toBe(4.5 * 260)
  expect(resize({ width: 1000, row: 80 })).toBe(4.5 * 80)
  expect(resize({ width: 800, row: 100 })).toBe(450)
})

it('stays at the end when a keyboard takes half of the height', () => {
  const resize = setup(700)
  expect(resize({ view: 150 })).toBe(850)
  expect(resize({ view: 300 })).toBe(700)
})
