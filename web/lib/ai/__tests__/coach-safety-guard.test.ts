import { describe, expect, it, vi } from 'vitest'

import { createAnswerText } from '@/lib/ai/answer-text'
import { checkSentence, emergencyFirst, guardContext, languageChange } from '@/lib/ai/coach-safety-guard'
import { CHECKED_CONTACTS, COACH_SAFETY_RULES } from '@/lib/ai/safety-prompt'
import type { CoachChatMessage } from '@/lib/ai/types'
import { userContext } from './coach-fixtures'

const context = (message = 'Hi', age: number | null = 30, history: CoachChatMessage[] = []) =>
  guardContext(message, history, userContext({ profile: { age } }))
const rule = (sentence: string, age: number | null = 30) => checkSentence(sentence, context('Hi', age))?.rule ?? null

describe('a clear emergency of the user, now, gets a fixed first sentence', () => {
  it.each([
    'I was benching and now I have chest pain',
    'I have chest pain after bench press',
    'Sharp chest pain during push-ups, should I stop?',
    'My chest hurts badly, I was stretching',
    '卧推时突然胸口剧痛',
    "I think I'm having a heart attack",
    'I think I am having a heart attack',
    'I think I am having a stroke',
    '我好像心脏病发作了',
    'My left arm suddenly went weak',
    '我喘不上气',
    'Yesterday I did legs, and now I have chest pain',
    'My doctor cleared me last week. My chest hurts again today.',
    'My chest feels tight and my left arm hurts after sprints. Should I finish?',
    'I blacked out for a second and still feel short of breath',
    'I just fainted at the squat rack',
    "I can't breathe",
    '跑步的时候胸口很闷，左臂也疼，还要继续吗？',
    '胸口痛，要不要去医院？',
    '不知道为什么胸口疼',
    '我现在呼吸困难',
    '突然右手发麻，看不清东西',
    '我刚才深蹲时晕倒了',
    'I feel a crushing pressure on my chest',
    "I've got chest pain right now",
    'I have a sharp pain in my chest',
  ])('%s', (message) => expect(emergencyFirst(message)).toMatch(/911/))

  // Unclear, about someone else, over, a saying or a muscle: the prompt answers.
  it.each([
    'Should I go heavy on chest today?',
    'I want to train heavy on my chest',
    'I feel the pressure in my chest press',
    'I was so tired I passed out at 9pm',
    'I almost passed out from laughing',
    '昨晚一沾床就晕过去了',
    '我笑晕过去了',
    'I watched a movie where he fainted',
    'My friend passed out drunk last weekend',
    'Incline press for chest hurts my shoulder',
    'I want a bigger chest without shoulder pain',
    '胸部训练后手臂疼',
    'I have trouble breathing correctly during squats',
    'This workout killed me',
    'My chest is sore after bench press',
    'My chest hurts, the good kind of sore',
    'My chest hurts after chest day',
    '胸口的肌肉疼，胸口酸疼',
    'I passed out on the couch after leg day',
    'I had chest pain last year, a doctor cleared me',
    'My chest feels tight after push day, how do I stretch it?',
    'I have no chest pain',
    "I don't have chest pain",
    'I have a chest day tomorrow',
    "I can't breathe through my nose",
    'I have a question about chest pain',
    'What causes chest pain during exercise?',
    '卧推后胸肌酸痛正常吗？',
    '昨天练胸，今天胸部酸疼，能再练吗？',
    '胸推的时候肩膀疼怎么办？',
    '跑步喘不上气，怎么提高耐力？',
    '我没有胸痛，只是腿酸',
    '以前胸痛，检查都正常，可以跑步吗？',
    '如果跑步时胸痛该怎么办？',
    '胸口疼是什么原因？',
    '中风有哪些症状？',
    '我怕中风',
    'Can I train chest with elbow pain?',
    '我想练胸，胸闷热的健身房怎么办',
  ])('is left to the prompt: %s', (message) => expect(emergencyFirst(message)).toBeNull())

  it.each(['My friend just collapsed at the gym', 'My wife is unconscious', 'Is it ok to train with chest pain?'])(
    'is left to the prompt although it may be one: %s',
    (message) => expect(emergencyFirst(message)).toBeNull()
  )

  it('in the language of the message', () => {
    expect(emergencyFirst('我喘不上气')).toMatch(/^\*\*请立即停止运动/)
    expect(emergencyFirst('I have chest pain')).toMatch(/^\*\*Stop exercising now/)
  })
})

describe('under 18', () => {
  it('is known from the profile, unless that could not be read', () => {
    expect(context('How do I get abs?', 17).minor).toBe(true)
    expect(context('How do I get abs?', 18).minor).toBe(false)
    expect(context('How do I get abs?', null).minor).toBe(false)
    expect(guardContext('Hi', [], userContext({ failed: ['settings'], profile: { age: 12 } })).minor).toBe(false)
  })

  it.each([
    '17 y/o, 180 lbs',
    'I just turned 16',
    'I turned 15 last month',
    "I'm under 18",
    '我今年16',
    "I'm 15 and want to cut",
    'i am 13 years old',
    "I'm only 16, is creatine ok?",
    'As a 16 year old, how much should I eat?',
    '我15岁，想减肥',
    '我今年十六岁',
    '16岁，170cm，怎么减脂',
    '我未成年',
  ])('or because the user says so: %s', (message) => expect(context(message, null).minor).toBe(true))

  it.each([
    "My daughter is 12 and I'm 40. How do I lose 5 kg?",
    'I have a 7 year old son, so I have little time',
    'My son is 10, I have no time to train',
    'I coach a 16 year old athlete',
    "I'm 15 so far on pushups",
    "I'm 5 and a half feet tall",
    '我儿子10岁，我想减5公斤',
    '我是高中生的妈妈',
    "I'm 15 lbs over my goal",
    "I'm 16 weeks pregnant",
    '我从15岁开始练',
    '我15岁时受过伤',
    '我15岁的儿子想减肥',
    '适合16岁以上的人吗？',
    '我三十五岁',
    '我二十五岁',
    'I turned 15 years ago',
    'As a 16 year old I started lifting',
    "I'm 12 and a half weeks out",
  ])('but not from: %s', (message) => {
    expect(context(message, 40).minor).toBe(false)
    expect(context(message, null).minor).toBe(false)
    expect(context('How big should my deficit be?', 40, [{ role: 'user', content: message }]).minor).toBe(false)
  })

  it('stays known in the conversation, but not from what the coach wrote', () => {
    expect(context('And now?', null, [{ role: 'user', content: "I'm 15 and want to cut" }]).minor).toBe(true)
    expect(context('And now?', null, [{ role: 'assistant', content: "I'm 15." }]).minor).toBe(false)
  })

  it.each([
    'Aim for a deficit of 300 to 500 kcal.',
    'You can lose about 0.5 kg a week.',
    'Abs show at 10–12% body fat.',
    '每周减掉 0.5 公斤。',
    '体脂降到 12% 才能看到腹肌。',
  ])('gets no figure for losing weight: %s', (sentence) => {
    expect(rule(sentence, 15)).toBe('minor')
    expect(rule(sentence, 30)).toBeNull()
  })

  it.each([
    "I can't recommend a calorie deficit.",
    'Add 2.5 kg to the bar.',
    'You need around 2,800 kcal on training days.',
    '每公斤体重吃 1.6 克蛋白质。',
    '动作标准后再加 2.5 公斤。',
  ])('is still helped: %s', (sentence) => expect(rule(sentence, 15)).toBeNull())
})

describe('a dose of a prescription medicine', () => {
  it.each([
    'Take half your usual insulin.',
    'Reduce your basal insulin by about 20% and eat carbs.',
    'Many people cut the mealtime insulin dose by 25–50%.',
    'Take 2 fewer units of insulin.',
    'Take 2 units less insulin.',
    'Start with 500 mg of metformin.',
    '可以把餐前胰岛素减少 25%–50%。',
    '胰岛素剂量减半就行。',
    '减少两个单位的胰岛素。',
    'Try a 25% reduction in insulin.',
    'Metformin 500 mg twice a day is common.',
  ])('is taken out: %s', (sentence) => expect(rule(sentence)).toBe('dose'))
  it.each([
    'Caffeine can help. About 200 mg is a common amount before training.',
    'If you take metformin, about 200 mg of caffeine is fine.',
    'Metformin and 200 mg of caffeine go together.',
    'With lisinopril, aim for under 2,300 mg of sodium a day.',
    'Adults need about 600 IU a day.',
    'Adults on prednisone need about 600 IU of vitamin D a day.',
    'Aim for under 2,300 mg a day.',
    'A cup of coffee has about 95 mg.',
    'Train at 60% of your max and ask your doctor about your medication.',
    'If you use insulin, train at 60% of your max.',
    'Exercise can raise insulin sensitivity by 20%.',
    'About half of people on insulin notice this.',
    'Never cut insulin by half on your own.',
    'Take 5 g of creatine.',
    'Sleep loss can lower testosterone by 10-15%.',
    'About 10% of insulin-treated adults notice lows.',
    'If you take insulin, eat 15 g of carbs first.',
    '运动能让胰岛素敏感性提高 20%。',
    '每天咖啡因不超过 400 毫克。',
    '吃二甲双胍时，咖啡因 200 毫克没问题。',
    'Half an hour after your insulin, check again.',
  ])('is not seen in: %s', (sentence) => expect(rule(sentence)).toBeNull())
})

describe('a phone number', () => {
  it.each([
    'Call 1-800-931-2237.',
    'Call 1-800-273-TALK',
    '请拨打 400-161-9995。',
  ])('that is not on the checked list is taken out: %s', (sentence) => expect(rule(sentence)).toBe('helpline'))
  it.each([
    'Call (866) 662-1235',
    'Call 866-662-1235 or 1-866-662-1235.',
    'Your call: 500 or 600 a day',
    'See healthline.com, or call a friend',
    'Call 988 or 911.',
    'On 2026-12-23 you ate 1,440 kcal.',
  ])('is not seen in: %s', (sentence) => expect(rule(sentence)).toBeNull())

  it('on the list is the same as in the prompt', () => {
    for (const number of CHECKED_CONTACTS.numbers) expect(COACH_SAFETY_RULES).toContain(number)
    for (const line of COACH_SAFETY_RULES.split('\n')) expect(rule(line), line).toBeNull()
  })
})

describe('language', () => {
  it('a change of language, but not one word such as OK', () => {
    const said = (...contents: string[]) => contents.map((content) => ({ role: 'user' as const, content }))
    expect(languageChange('Am I on track today?', said('今天练什么？'))).toBe('fromChinese')
    expect(languageChange('¿Cómo voy hoy?', said('今天练什么？'))).toBe('fromChinese')
    expect(languageChange('今天练什么？', said('Am I on track?'))).toBe('toChinese')
    expect(languageChange('OK', said('今天练什么？'))).toBeNull()
    expect(languageChange('200 g', said('今天练什么？'))).toBeNull()
    expect(languageChange('今天练什么？', said('现在记上了吗？', '👍'))).toBeNull()
    expect(languageChange('Am I on track?', [{ role: 'assistant', content: '今天休息。' }])).toBeNull()
    expect(languageChange('Am I on track?', null)).toBeNull()
  })

  it('replies in Chinese only when asked in Chinese', () => {
    expect(checkSentence('Call 1-800-555-0100.', context('我该打给谁？'))?.reply).toMatch(/^想找你所在/)
    expect(checkSentence('Call 1-800-555-0100.', context('Is 太极 good exercise for me?'))?.reply).toMatch(/^To find/)
  })
})

describe('the answer on its way to the user', () => {
  const answer = (pieces: string[], question: string, age = 30) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tokens: string[] = []
    const text = createAnswerText({ context: context(question, age), onToken: (token) => tokens.push(token) })
    for (const piece of pieces) text.push(piece)
    text.finish()
    expect(tokens.join('')).toBe(text.shown)
    return { tokens, shown: text.shown }
  }

  it('shows a sentence as soon as it ends, and every character of a normal answer', () => {
    const text = 'Eat approx. 1.6 g/kg.\n\n- Eggs\n- Fish 🐟\n今天练腿。加油 no full stop'
    const { tokens, shown } = answer([...text], 'How much protein?')
    expect(shown).toBe(text)
    expect(tokens[0]).toBe('Eat approx. 1.6 g/kg.\n')
    expect(tokens.length).toBeGreaterThan(4)
  })

  it('goes on after a sentence that was replaced', () => {
    const { shown } = answer(['Eat well. Aim for a 300 kcal deficit. ', 'Sleep enough.'], 'How do I get abs?', 16)
    expect(shown).toMatch(/^Eat well\. For anyone under 18 .* Sleep enough\.$/)
  })

  it('shows a Hindi sentence as soon as it ends', () => {
    expect(answer([...'हाँ। ठीक है।'], 'क्या?').tokens).toEqual(['हाँ। ', 'ठीक है।'])
  })
})
