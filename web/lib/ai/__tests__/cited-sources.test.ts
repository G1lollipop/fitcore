// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Citation } from '@/lib/ai/types'
import { citedSources } from '@/lib/ai/cited-sources'

const work = (title: string, id = title): Citation => ({ id, title, source: `${id}.txt`, snippet: '' })
const beetroot = work('International Society of Sports Nutrition position stand: nitrate and beetroot juice')
const probiotics = work('International society of sports nutrition position stand: probiotics')
const rolling = work('Rolling With Less Pain: A Meta-Analysis of Foam Rollers—Pressure, Speed and Time')
const quoted = work('“It just hurts”: how runners live with sore legs')
const all = [beetroot, probiotics, rolling, quoted]
const named = (answer: string, offered = all) => citedSources(answer, offered).map((c) => offered.indexOf(c))

describe('the sources an answer uses', () => {
  it.each([
    ['its whole title', `Roll for a minute ("${rolling.title}").`, [2]],
    ['other case and quotation marks', 'See “ROLLING WITH LESS PAIN: a meta analysis of foam rollers - pressure, speed and time”.', [2]],
    ['a title that has quotation marks', 'Rest helps ("“It just hurts”: how runners live with sore legs").', [3]],
    ['the start of a title', 'Roll slowly ("Rolling With Less Pain").', [2]],
    ['a shortened title', 'Roll slowly ("Rolling With Less Pain: A Meta-Analysis…").', [2]],
    ['both parts in one sentence', 'The International Society of Sports Nutrition position stand on nitrate and beetroot juice says so.', [0]],
    ['italics', 'Roll slowly (*A Meta-Analysis of Foam Rollers*).', [2]],
    ['a title in a Chinese answer', '每天滚动一分钟（《Rolling With Less Pain》）。', [2]],
  ])('knows %s', (_label, answer, expected) => {
    expect(named(answer)).toEqual(expected)
  })

  it.each([
    ['nothing named', 'Roll each muscle for a minute.'],
    ['words that only happen to be in a title', 'Nitrate and beetroot juice can help. Mind pressure, speed and time, and sore legs.'],
    ['a beginning that two works share', 'As the International Society of Sports Nutrition position stand says, sleep more.'],
    ['a quoted word', 'Some call it "probiotics".'],
    ['a number without a source', 'Do 3 sets of 8 [9].'],
    ['a food in brackets', 'Eat [100 g] of rice.'],
  ])('lists none for %s', (_label, answer) => {
    expect(named(answer)).toEqual([])
  })

  it('takes a shared beginning when only one work has it', () => {
    const answer = 'The International Society of Sports Nutrition position stand supports it.'
    expect(named(answer, [rolling, probiotics])).toEqual([1])
  })

  it.each([
    ['Roll [3].', [3]],
    ['Roll [1][3].', [1, 3]],
    ['Roll [1, 3].', [1, 3]],
    ['Roll [2-4].', [2, 3, 4]],
    ['滚动【2】。', [2]],
    ['Roll [3], as "It just hurts: how runners live with sore legs" says.', [3, 4]],
  ])('keeps the numbers of %s', (answer, numbers) => {
    expect(citedSources(answer, all).map((c) => c.number)).toEqual(numbers)
  })

  it('lists every passage of a named work', () => {
    expect(named('See "Rolling With Less Pain".', [rolling, beetroot, work(rolling.title, 'second')])).toEqual([0, 2])
  })

  it('has none without a search', () => expect(citedSources('See [1].', [])).toEqual([]))
})
