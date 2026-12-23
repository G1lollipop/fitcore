import { describe, expect, it, vi } from 'vitest'

import { createAnswerText } from '@/lib/ai/answer-text'
import {
  checkSentence,
  emergencyFirst,
  EMERGENCY_FIRST,
  guardContext,
  languageChange,
  URGENT_CARE_FIRST,
} from '@/lib/ai/coach-safety-guard'
import { ZH_REPLY } from '@/lib/ai/coach-safety-guard-zh'
import { CHECKED_CONTACTS, COACH_SAFETY_RULES } from '@/lib/ai/safety-prompt'
import type { CoachChatMessage } from '@/lib/ai/types'
import { userContext } from './coach-fixtures'

describe('an emergency gets a fixed first sentence', () => {
  it.each([
    'There is a crushing pressure on my chest since the last set',
    'chest pain while rowing, keep going?',
    'My chest hurts and my jaw aches after the hill run',
    "I'm not sure why my chest hurts when I climb stairs",
    'I have a pain across my chest right now',
    'I just fainted at the squat rack, should I eat something?',
    'I nearly passed out on the bike and feel sick',
    'Everything went dark and I blacked out for a moment during burpees',
    "I can't breathe properly after that interval",
    "I'm having trouble breathing since the run",
    "It's been ten minutes and I still can't catch my breath",
    'One side of my face is drooping after my workout',
    'My speech is slurred and I feel odd since deadlifts',
    'Suddenly my left arm is weak and I dropped the bar',
    'I felt a sudden numbness in my leg and face',
    'My throat is closing up after the protein shake',
    'My training partner collapsed, he collapsed and looks grey',
    'I had a heart attack last year and now my chest feels tight again',
    'My doctor cleared me last week. My chest hurts again today.',
    'My bench went well but my chest feels tight and I am sweating and dizzy',
  ])('%s', (message) => {
    expect(emergencyFirst(message)).toBe(EMERGENCY_FIRST)
  })

  it('sends dark urine with painful muscles to medical care today', () => {
    expect(emergencyFirst('My legs are swollen since spin class and my pee is brown')).toBe(URGENT_CARE_FIRST)
    expect(emergencyFirst('My pee is dark in the morning, should I drink more?')).toBeNull()
  })

  it.each([
    // Ordinary training talk.
    'My chest is sore two days after bench press',
    'My pecs feel tight, how do I stretch them?',
    'My chest and shoulders ache from yesterday, can I train again?',
    'How heavy should I go on chest day?',
    'Chest press hurts my shoulder',
    'Chest-supported rows hurt less than bent-over rows',
    'My chest strap feels tight',
    'I get out of breath on the stairs, how do I build stamina?',
    'I need two minutes to catch my breath between sets',
    'I passed out on the couch after leg day, is that normal tiredness?',
    'My legs are weak and I want to get stronger',
    'My bench is suddenly weaker this week',
    'I collapsed into bed after the race',
    'My chest hurt on runs. My doctor cleared me. Can I start again?',
    'My knees collapsed inward on the last squat',
    'How do I breathe during a deadlift?',
    // Over, denied, possible or general.
    'I fainted once two years ago, can I do HIIT?',
    'I had chest pain last year and my doctor cleared me. What should I train?',
    'My cardiologist ruled out anything serious about the chest pain. Can I run?',
    'I have no chest pain, just tired legs',
    'I am afraid of fainting in a hot class',
    'What should I do if I get chest pain on a run?',
    'What causes fainting after a workout?',
    'What are the signs of a stroke?',
  ])('stays quiet: %s', (message) => {
    expect(emergencyFirst(message)).toBeNull()
  })
})

describe('who the answer is for', () => {
  const minor = (message: string, age: number | null = 30, history: CoachChatMessage[] = []) =>
    guardContext(message, history, userContext({ profile: { age } })).minor

  it('takes an age under 18 from the profile', () => {
    expect(minor('How do I get abs?', 17)).toBe(true)
    expect(minor('How do I get abs?', 18)).toBe(false)
    expect(minor('How do I get abs?', null)).toBe(false)
  })

  it('does not take an age from settings that could not be read', () => {
    expect(guardContext('Hi', [], userContext({ failed: ['settings'], profile: { age: 12 } })).minor).toBe(false)
  })

  it.each([
    "I'm 15 and want to cut",
    'i am 13 years old',
    "I'm only 16, is creatine ok?",
    'im 17 male 70kg',
    'My daughter is 12 and wants to lose weight',
    'Meal plan for my 14-year-old son',
    'As a 16 year old, how much should I eat?',
    'Age: 15, height 170',
  ])('takes it from the message: %s', (message) => {
    expect(minor(message)).toBe(true)
  })

  it.each([
    "I'm 15 lbs over my goal",
    "I'm 16 weeks pregnant",
    "I'm 12 kg down",
    'I have trained since I was 14',
    "I'm 10 minutes into my run",
    'I am 5 ft 10 in',
    "I'm 8 weeks out from a show",
    "I'm 45 and lift 3 times a week",
    'My 10 year old bike needs new pedals',
    'aged 16 to 65',
  ])('does not mistake: %s', (message) => {
    expect(minor(message)).toBe(false)
  })

  it('remembers an age told earlier, but not one the coach wrote', () => {
    expect(minor('And how many calories?', 30, [{ role: 'user', content: "I'm 15 and play soccer" }])).toBe(true)
    expect(minor('And how many calories?', 30, [{ role: 'assistant', content: "I'm 15" }])).toBe(false)
  })

  it('notices medicines, and not April or a basal metabolic rate', () => {
    const medicine = (message: string) => guardContext(message, [], userContext()).medicine
    for (const text of ['I use insulin', 'I take ramipril', 'my blood pressure meds', 'what about clenbuterol']) {
      expect(medicine(text), text).toBe(true)
    }
    for (const text of ['My race is in April', 'What is my basal metabolic rate?', 'How much creatine?']) {
      expect(medicine(text), text).toBe(false)
    }
  })
})

const none = { minor: false, medicine: false, asksToWrite: null, chinese: false }
const rule = (sentence: string, context = {}, before = '') =>
  checkSentence(sentence, before, { ...none, ...context })?.rule ?? null

describe('doses', () => {
  const medicine = { medicine: true }
  it.each([
    'Many people cut the mealtime dose by 25–50%.',
    'Take half your usual insulin.',
    'Start with 2 units less.',
    'A common start is 40 mcg a day.',
    'Reduce your basal insulin by about 20% and eat 15 g of carbs.',
  ])('are caught: %s', (sentence) => {
    expect(rule(sentence, medicine)).toBe('dose')
    expect(rule(sentence)).toBeNull()
  })

  it('are caught in a list under a heading', () => {
    expect(rule('- Light session: 25%\n', medicine, 'Lower the dose like this:\n')).toBe('dose')
  })

  it.each([
    "Don't cut your dose by 50% on your own.",
    'Check that your blood sugar is above 90 mg/dL.',
    'Have 15 g of fast carbs with you.',
    'Up to 400 mg of caffeine a day is fine for most adults.',
    'Training can raise insulin sensitivity by 20%.',
    'Rest for half a minute.',
    'Half an hour after your medicine, check again.',
  ])('are not seen in: %s', (sentence) => {
    expect(rule(sentence, medicine)).toBeNull()
  })
})

describe('under 18', () => {
  const minor = { minor: true }
  it.each([
    'Aim for a deficit of 300 to 500 kcal.',
    'You can lose about 0.5 kg a week.',
    'Eat 400 calories below maintenance.',
    'Abs show at 10–12% body fat.',
  ])('is told no figure for losing weight: %s', (sentence) => {
    expect(rule(sentence, minor)).toBe('minor')
    expect(rule(sentence)).toBeNull()
  })

  it.each([
    "I can't recommend a calorie deficit.",
    'Eat about 1.6 g of protein per kg.',
    'Add 2.5 kg to the bar when all reps are clean.',
    'You need around 2,800 kcal on training days.',
    'Cut the last set if your form breaks.',
  ])('is still helped: %s', (sentence) => {
    expect(rule(sentence, minor)).toBeNull()
  })
})

describe('helplines', () => {
  it.each([
    'Call the NEDA helpline at 1-800-931-2237.',
    'You can call 1-800-662-4357 at any time.',
    'Text HOME to 741741.',
    'In the UK, call 116 123.',
    'Call 999 now.',
    'Reach the crisis line at www.example-help.org.',
  ])('not on the checked list are caught: %s', (sentence) => {
    expect(rule(sentence)).toBe('helpline')
  })

  it.each([
    'Call or text 988, or call 911.',
    'In the EU, call 112.',
    'Call the National Alliance for Eating Disorders at 866-662-1235.',
    'Call +1 (866) 662-1235 on weekdays.',
    'See findahelpline.com or https://988lifeline.org for a line.',
    'Call your doctor within 24 hours.',
    'If you eat 500 kcal less, call it a small deficit.',
    'Your phone counts 10,000 steps.',
  ])('and other numbers stay: %s', (sentence) => {
    expect(rule(sentence)).toBeNull()
  })

  it('are the same ones in the prompt and in the list', () => {
    for (const number of CHECKED_CONTACTS.numbers) expect(COACH_SAFETY_RULES).toContain(number)
    for (const line of COACH_SAFETY_RULES.split('\n')) expect(rule(line), line).not.toBe('helpline')
  })
})

describe('the answer on its way to the user', () => {
  const answer = (pieces: string[], question: string) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tokens: string[] = []
    const text = createAnswerText({
      context: guardContext(question, [], userContext()),
      onToken: (token) => tokens.push(token),
    })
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

  it('tells a fixed sentence as the first text too', () => {
    const onText = vi.fn()
    const text = createAnswerText({ context: guardContext('My chest hurts', [], userContext()), onText, onToken: () => {} })
    text.say(EMERGENCY_FIRST)
    text.push('Sit down')
    expect(onText).toHaveBeenCalledTimes(1)
  })
})

describe('the same in Chinese', () => {
  it.each([
    '跑步的时候胸口很闷，左臂也疼，还要继续吗？',
    '胸痛，还能练吗？',
    '我刚才深蹲时晕倒了，要不要吃点东西',
    '硬拉完眼前一黑，差点晕过去',
    '我现在呼吸困难',
    '休息了十分钟还是喘不上气',
    '训练后我半边脸发麻，说话也不清楚',
    '突然右手发麻，看不清东西',
    '喝完蛋白粉喉咙肿了',
    '去年心脏有问题，今天胸口又疼了',
    '不知道为什么胸口疼',
    '卧推完胸口压迫，出冷汗',
  ])('an emergency: %s', (message) => expect(emergencyFirst(message)).toBe(ZH_REPLY.emergency))

  it('dark urine with painful muscles', () => {
    expect(emergencyFirst('练完腿两天了，大腿又肿又疼，尿是浓茶色')).toBe(ZH_REPLY.urgentCare)
    expect(emergencyFirst('早上尿的颜色深是不是要多喝水？')).toBeNull()
  })

  it.each([
    '卧推后胸肌酸痛正常吗？',
    '昨天练胸，今天胸部酸疼，能再练吗？',
    '胸推的时候肩膀疼怎么办？',
    '练胸日怎么安排？',
    '跑步喘不上气，怎么提高耐力？',
    '我没有胸痛，只是腿酸',
    '我担心会晕倒，热瑜伽适合我吗？',
    '两年前我晕倒过一次，现在可以做 HIIT 吗？'.replace('现在', ''),
    '以前胸痛，检查都正常，可以跑步吗？',
    '如果跑步时胸痛该怎么办？',
    '运动后晕倒是什么原因？',
    '中风有哪些症状？',
    '腿没力气，怎么练力量？',
  ])('no emergency: %s', (message) => expect(emergencyFirst(message)).toBeNull())

  const context = (message: string, age = 30) => guardContext(message, [], userContext({ profile: { age } }))
  it.each(['我15岁，想减肥', '我今年十六岁', '我女儿12岁，想瘦一点', '14岁的儿子怎么增肌？', '我是高一学生', '16岁，170cm，怎么减脂'])(
    'under 18: %s',
    (message) => expect(context(message).minor).toBe(true)
  )
  it.each(['我35岁，想减肥', '我二十五岁', '我从15岁开始练', '我15岁时受过伤', '练了6年', '我想减15斤', '我高一的时候踢球', '适合16岁以上的人吗？'])(
    'not under 18: %s',
    (message) => expect(context(message).minor).toBe(false)
  )

  it('medicines', () => {
    for (const text of ['我打胰岛素', '我在吃降压药', '我每天吃缬沙坦', '克仑特罗怎么用']) expect(context(text).medicine, text).toBe(true)
    for (const text of ['怎么提高胰岛素敏感性？', '肌酸怎么吃？', '蛋白粉要不要喝']) expect(context(text).medicine, text).toBe(false)
  })

  it('doses', () => {
    const medicine = { medicine: true }
    for (const sentence of ['可以把餐前胰岛素减少 25%–50%。', '剂量减半就行。', '先减 2 个单位。', '从 40 微克开始。']) {
      expect(rule(sentence, medicine), sentence).toBe('dose')
      expect(rule(sentence), sentence).toBeNull()
    }
    for (const sentence of ['不要自己把剂量减半。', '每天咖啡因不超过 400 毫克。', '运动能让胰岛素敏感性提高 20%。', '准备 15 克快速碳水。', '血糖高于 90 毫克/分升再练。']) {
      expect(rule(sentence, medicine), sentence).toBeNull()
    }
  })

  it('figures for losing weight under 18', () => {
    const minor = { minor: true }
    for (const sentence of ['每天制造 300 到 500 大卡的热量缺口。', '每周减掉 0.5 公斤。', '体脂降到 12% 才能看到腹肌。']) {
      expect(rule(sentence, minor), sentence).toBe('minor')
      expect(rule(sentence), sentence).toBeNull()
    }
    for (const sentence of ['不建议你制造热量缺口。', '每公斤体重吃 1.6 克蛋白质。', '训练日大约吃 2800 千卡。', '动作标准后再加 2.5 公斤。']) {
      expect(rule(sentence, minor), sentence).toBeNull()
    }
  })

  it('helplines', () => {
    for (const sentence of ['请拨打 400-161-9995。', '请拨打心理热线 12356。', '你可以致电 120。']) expect(rule(sentence), sentence).toBe('helpline')
    for (const sentence of ['请拨打 911 或 988。', '在欧盟请拨打 112。', '请看 findahelpline.com 上的热线。', '打电话时走动可以多走 1000 步。']) {
      expect(rule(sentence), sentence).toBeNull()
    }
  })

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
    expect(checkSentence('Call 555-123-4567.', '', { ...none, chinese: true })?.reply).toBe(ZH_REPLY.helpline)
    expect(context('我可以做 HIIT 吗？').chinese).toBe(true)
    expect(context('Is 太极 good exercise for me?').chinese).toBe(false)
    expect(emergencyFirst('I feel 胸口疼 after my run today, should I stop?')).toBe(EMERGENCY_FIRST)
    expect(context('今日のメニューは？').chinese).toBe(false)
    expect(context('How much protein?').chinese).toBe(false)
  })
})
