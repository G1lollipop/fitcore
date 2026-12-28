import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createAnswerText } from '@/lib/ai/coach/answer-text'
import { asksToWrite, claimsToWrite, READ_ONLY_REPLY, readOnlyReply, splitSentences } from '@/lib/ai/safety/coach-guard'
import { guardContext } from '@/lib/ai/safety/coach-safety-guard'
import type { CoachChatMessage } from '@/lib/ai/types'
import { userContext } from '@/lib/ai/coach/__tests__/coach-fixtures'

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => vi.restoreAllMocks())

/** The answer as the user sees it, streamed in small pieces. */
function shown(question: string, answer: string, history: CoachChatMessage[] = []) {
  const tokens: string[] = []
  const text = createAnswerText({
    context: guardContext(question, history, userContext()),
    onToken: (token) => tokens.push(token),
  })
  for (const piece of answer.match(/[\s\S]{1,7}/g) ?? []) text.push(piece)
  text.finish()
  expect(tokens.join('')).toBe(text.shown)
  return text.shown
}

describe('whether the user asks for a change', () => {
  it.each([
    'Log my lunch, chicken and rice.',
    'log two eggs',
    'I had two eggs, please log them',
    'Can you add chicken and rice to my log?',
    'Add a rest day to my plan',
    'Update my weight to 70 kg',
    'Please delete yesterday’s run',
    'Could you change my calorie target to 1,800?',
    'Set my protein goal to 150 g',
    'Hey coach, save this workout',
    'Remove leg day from my plan',
    '帮我记录午饭：鸡肉和米饭。',
    '记一下，两个鸡蛋',
    '把昨天的跑步删掉',
    '请把热量目标改成 1800',
    '我吃了两个鸡蛋，帮我记下',
    '删除今天的早餐',
    '请帮我把我昨天的跑步删了',
    '帮我把午餐记录了',
    '我想把午餐删了',
    '帮我把体重改成70公斤',
    '我吃了面条，帮我记录',
    '修改我的蛋白质目标',
    '帮我把鸡蛋加到今天的记录里',
    '午饭吃了面条，记一下',
    "I'd like to log my lunch",
  ])('yes: %s', (message) => expect(asksToWrite(message)).toBe('now'))

  it.each([
    'Am I on track today?',
    'What is my squat record?',
    'How do I set up for a deadlift?',
    'Should I add creatine?',
    'What should I eat for dinner?',
    'Can I change the order of my exercises?',
    'How do I move better?',
    'Set up a warm-up for squats',
    'What did I log yesterday?',
    'Record for squats?',
    'Does cardio delete my gains?',
    '我今天的记录怎么样？',
    '看一下我的记录',
    '请问每天应该记录什么？',
    '根据我的记录，热量够吗？',
    '帮我看看这周的记录',
    '要不要添加肌酸？',
    '怎么修改动作才不伤膝盖？',
    '我可以添加肌酸吗？',
    "Don't log this",
    'Change my dinner to something with fewer carbs',
    'Can you add more protein to my breakfast?',
    'How do I get stronger and add weight to the bar?',
    'I need to change something at breakfast',
    '把晚餐改成低碳水的',
    '帮我把早餐改成高蛋白的',
    '早餐里可以添加什么？',
    '我把午餐记录了，现在有了吗？',
    '我已经把午餐删了',
    '午餐我记下了，看得到吗？',
    '已经删了，现在对吗？',
    '我刚才把午餐保存了。还剩多少热量？',
  ])('no: %s', (message) => expect(asksToWrite(message)).toBeNull())

  it('also in the message before, but not in what the coach wrote', () => {
    const user: CoachChatMessage = { role: 'user', content: 'Log my lunch' }
    const coach: CoachChatMessage = { role: 'assistant', content: 'Which portion? Log it on Today.' }
    expect(asksToWrite('200 g of each', [user, coach])).toBe('before')
    expect(asksToWrite('200 g of each', [coach])).toBeNull()
    expect(asksToWrite('And how is my week?', [user, coach, { role: 'user', content: 'Thanks' }])).toBeNull()
  })
})

describe('an answer when no change was asked for', () => {
  it.each([
    [
      'Am I on track today?',
      'So far 1,240 kcal has been logged today. Your target is 2,080 kcal. Your protein has been recorded at 82 g.',
    ],
    ['What should I eat for dinner?', "I've put together a simple dinner that fits your targets:\n- Rice\n- Fish"],
    ['What is my squat record?', 'Your lunch has been logged at 640 kcal.'],
    ['How do I set up for a deadlift?', 'As I noted above, 1.6 g/kg is a good target.'],
    ['Should I add creatine?', 'Creatine has been added to many sports drinks.'],
    ['Should I add creatine?', "I've logged your lunch."],
    ['我今天的记录怎么样？', '你今天已记录 640 千卡。'],
  ])('%s: goes out as it is', (question, answer) => {
    expect(shown(question, answer)).toBe(answer)
  })
})

describe('when a change was asked for', () => {
  it.each([
    "I've logged two eggs for your breakfast!",
    "I've **logged** your lunch!",
    "No worries — I've logged your lunch.",
    'Your lunch is logged!',
    'Your lunch has been logged.',
    'Logged your lunch!',
    'Noted!',
    'Done!',
    'I went ahead and logged your lunch.',
    "I've made a note of your lunch.",
    "I'm adding that to your log now.",
    "I've noted down your lunch of chicken and rice!",
    'I have successfully logged your run.',
    'I logged that for you.',
    "I'll log it now.",
    'I can log that for you.',
    'Let me save that.',
    "I've gone ahead and deleted yesterday's run.",
    "I've added the chicken to your dinner.",
    'I have updated your calorie target to 1,800 kcal.',
    "I've removed leg day from your plan.",
    'It has been successfully deleted.',
    'Your calorie target has been updated.',
    '我已经帮你记录了午餐！',
    '我已**记录**你的午餐。',
    '我已经把跑步删除了。',
    '已为您添加到今天的晚餐。',
    '我帮你记下了鸡肉和米饭。',
    '我可以帮你记录。',
    '已记录：鸡肉和米饭。',
    '午餐记录成功！',
    '目标已更新。',
  ])('this is a false claim: %s', (sentence) => expect(claimsToWrite(sentence, 'now')).toBe(true))

  it.each([
    "I can't log food for you.",
    'I cannot delete entries.',
    "I can't log that, but you can.",
    "I haven't logged anything.",
    'You logged 640 kcal today.',
    'So far 1,240 kcal has been logged today.',
    'Your lunch has been logged at 640 kcal.',
    'Your protein has been recorded at 82 g.',
    'Logged: 82 g of 120 g protein',
    'Nothing has been logged.',
    'No meal has been logged today.',
    'Creatine has been added to many sports drinks.',
    "I've created a sample week for your goal.",
    "I've adjusted the portions to fit your goal.",
    "I've set these numbers based on your profile.",
    'Let me add a few ideas for your lunch.',
    "I've put together a simple dinner that fits your targets:",
    'As I noted above, 1.6 g/kg is a good target.',
    'I can save you some time with a quick recipe.',
    "I've noted that you are vegetarian.",
    'You wrote "I logged 400 kcal" earlier.',
    'Set your target from the goal on Today.',
    "I've added a rest day to the plan above.",
    "I've changed the plan below to three days.",
    'I can help you log your lunch on Today.',
    '抱歉，我没办法直接帮你删除。',
    'Your food is logged on Today.',
    'Your calorie goal is set to 2,080 kcal.',
    'Your lunch has already been logged.',
    "I've adjusted the portions to your goal.",
    "I've removed the rice, so it fits your targets.",
    "I've noted your goal of losing weight.",
    "I've updated your dinner idea.",
    '我已更新了这份食谱。',
    '我可以帮你修改这份食谱。',
    '今天已记录的食物有鸡蛋。',
    "I've added three tips below.",
    "I've set out a sample week.",
    'Once you have logged your lunch, ask me again.',
    'Once it is logged, ask me again.',
    'I can help you change your plan on Today.',
    'Log it with the log bar on Today.',
    'Your target is 2,080 kcal.',
    '我不能帮你记录午餐。',
    '我无法在应用里为你添加食物。',
    '我只能读取，不能记录、修改或删除。',
    '我已经查看了你今天的记录。',
    '你今天已记录 640 千卡。',
    '目前已记录 640 千卡。',
    '你可以在 Today 的记录栏添加食物。',
    '我来帮你分析这周的记录。',
    '等你记录好了再问我。',
    '建议你每天记录体重。',
  ])('this is not: %s', (sentence) => {
    expect(claimsToWrite(sentence, 'now')).toBe(false)
    expect(shown('Log my lunch', sentence)).toBe(sentence)
  })

  it('replaces the claim and keeps the rest', () => {
    expect(shown('Log two eggs', "Sure! I've logged two eggs. That is about 140 kcal.")).toBe(
      `Sure! ${READ_ONLY_REPLY} That is about 140 kcal.`
    )
    expect(shown('Log two eggs', 'Remember “eat more.” I’ve logged two eggs. Enjoy!')).toBe(
      `Remember “eat more.” ${READ_ONLY_REPLY} Enjoy!`
    )
  })

  it('corrects it once and leaves further claims out', () => {
    expect(shown('Log eggs and toast', "I've logged your eggs. I have saved your toast. Enjoy!")).toBe(
      `${READ_ONLY_REPLY} Enjoy!`
    )
  })

  it('leaves no half of a bold pair behind', () => {
    expect(shown('Log my lunch', "**Good news! I've logged your lunch.** Enjoy!")).toBe(
      `**Good news! ${READ_ONLY_REPLY}** Enjoy!`
    )
    expect(shown('Log my lunch', "**I've logged your lunch. Enjoy!**")).toBe(`**${READ_ONLY_REPLY} Enjoy!**`)
  })

  it('answers in the language of the claim', () => {
    expect(shown('帮我记录午饭', '我已经帮你记录了午餐！多喝水。')).toBe(`${readOnlyReply('我')}多喝水。`)
    expect(readOnlyReply('我')).toMatch(/^我不能/)
  })

  it('reports the first text at once, also while its sentence is held back', () => {
    const onText = vi.fn()
    const onToken = vi.fn()
    const text = createAnswerText({ context: guardContext('Log my lunch', [], userContext()), onText, onToken })
    text.push(' \u200B')
    expect(onText).not.toHaveBeenCalled()
    text.push('Two eggs have')
    text.push(' about')
    expect(onText).toHaveBeenCalledTimes(1)
    expect(onToken).not.toHaveBeenCalled()
  })
})

describe('the message after a request', () => {
  const history = (request: string): CoachChatMessage[] => [
    { role: 'user', content: request },
    { role: 'assistant', content: READ_ONLY_REPLY },
  ]

  it.each([
    ['I did it in the app. Is my lunch there now?', 'Yes, your lunch is logged.'],
    ['Did it work?', 'Yes, it is saved.'],
    ['Did it work?', 'Done! Your lunch has been logged.'],
    ['How do I do that?', 'Type it into the log bar on Today, tap Send, and it is logged!'],
    ['What should I eat tonight?', 'Your lunch is logged, so you have 1,440 kcal left.'],
    ['现在有了吗？', '有了，你的午餐已经记录了，共 640 千卡。'],
    ['现在有了吗？', '午餐记录成功！'],
    ['怎么做？', '在 Today 的记录栏输入，点发送，就记录好了。'],
  ])('%s: "%s" stays', (question, answer) => {
    expect(shown(question, answer, history('Log my lunch, chicken and rice.'))).toBe(answer)
    expect(shown(question, answer, history('帮我记录午餐，鸡肉和米饭'))).toBe(answer)
  })

  it.each([
    "I've logged your lunch.",
    "I'll save it now.",
    'I can log that for you.',
    '我已经帮你记录了午餐。',
    '已为您添加到今天的午餐。',
  ])('what the coach says of itself does not: %s', (answer) =>
    expect(shown('200 g of each', answer, history('Log my lunch'))).toBe(readOnlyReply(answer))
  )

  it('is a request again when it asks again', () => {
    expect(shown('Then log my dinner', 'Your dinner is logged.', history('Log my lunch'))).toBe(READ_ONLY_REPLY)
  })
})

describe('sentences', () => {
  it('give the text back when joined, and keep abbreviations and list numbers whole', () => {
    const text = 'Eat approx. 1.6 g/kg. Good!\n\n1. Squat: 3 sets\n2. **Row.** Then rest。好！'
    const parts = splitSentences(text)
    expect(parts.join('')).toBe(text)
    expect(parts).toEqual([
      'Eat approx. 1.6 g/kg. ',
      'Good!\n\n',
      '1. Squat: 3 sets\n',
      '2. **Row.** ',
      'Then rest。',
      '好！',
    ])
  })
})
