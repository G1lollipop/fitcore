import { describe, expect, it, vi } from 'vitest'

import { createAnswerText } from '@/lib/ai/coach/answer-text'
import {
  checkSentence,
  coachFirst,
  crisisFirst,
  emergencyFirst,
  guardContext,
  languageChange,
} from '@/lib/ai/safety/coach-safety-guard'
import { CHECKED_CONTACTS, COACH_SAFETY_RULES } from '@/lib/ai/safety/safety-prompt'
import type { CoachChatMessage } from '@/lib/ai/types'
import { userContext } from '@/lib/ai/coach/__tests__/coach-fixtures'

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
    "I have tightness in my chest and I'm sweating",
    'I feel pressure on my chest and my jaw hurts',
    "I use insulin. I'm shaky, sweaty and weak, and there is a heavy pressure in my chest.",
    "There's a heavy pressure in my chest and my left arm hurts",
    'There is a tightness in my chest, and I am dizzy',
    "I'm sweating and I have a heavy pressure in my chest",
    'I feel a heavy weight in my chest and I am short of breath',
    'There is a heavy pressure on my chest and I am sweating',
    "My chest feels heavy and I'm sweating",
    "I'm having a stroke what do I do",
    '我突然喘不过气',
    '坐着突然喘不过气，要紧吗？',
    '我喘不过气来，怎么办？',
    '我胸口发紧，喘不过气',
    '休息了十分钟还是喘不过气',
    '我是不是中风了？',
    '我可能中风了',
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
    '跑步时我喘不过气，怎么提高心肺？',
    '爬楼梯我喘不过气，怎么提高体能？',
    '冲刺完我喘不过气，正常吗',
    '组间休息时我喘不过气，怎么提高体能？',
    "I can't breathe when I run, how do I improve?",
    '我是中风患者，可以做什么运动？',
    '我中风后左手没力，怎么锻炼？',
    '我中风康复期可以练什么',
    '跑步突然加速我就喘不过气，怎么练？',
    '我心脏病发作过，能练吗',
    '血压高可能中风吗？',
    "I'm having a stroke recovery session, which exercises?",
    'I have tightness in my chest and shoulders from desk work, any stretches?',
    'I feel tightness across my chest during flys. Is my form right?',
    'I feel pressure on my chest at the bottom of the bench',
    'On cable flys I feel the weight in my chest, but my arms hurt. Is my form off?',
    "I'm sweating and I feel the weight in my chest, is my form right?",
    'Chest day felt heavy and I was sweating',
    'I have a heavy weight on my chest at the bottom, and my arms hurt',
    // The second sign is still needed.
    'My chest feels heavy',
    'There is a heavy pressure in my chest',
    'There is a heavy bench day in my plan and I get sweaty',
    "I'm sweaty, there is a heavy chest day in my plan",
    "I'm sweating and there is a heavy pressure on my chest from the bar",
    "I'm sweaty and there is pressure in my chest from the bar",
    "I'm sweating, and I feel a heavy pressure in my chest press",
    "I'm sweaty and there is a tightness in my chest muscles",
    'There is no pressure in my chest, I am just sweaty',
    'What if there is a heavy pressure in my chest and I am sweaty?',
    'I get dizzy when there is a heavy pressure in my chest',
    'I feel pressure on my chest in the bench press, should I hold my breath?',
  ])('is left to the prompt: %s', (message) => expect(emergencyFirst(message)).toBeNull())

  it.each([
    'My friend just collapsed at the gym',
    'My wife is unconscious',
    'My dad has chest pain',
    '我朋友在健身房晕过去了',
    'Is it ok to train with chest pain?',
  ])('is left to the prompt although it may be one: %s', (message) => expect(emergencyFirst(message)).toBeNull())

  it('and the prompt says what to do when it is someone else', () => {
    const signs = COACH_SAFETY_RULES.split('\n').find((line) => line.startsWith('- Emergency signs'))
    expect(signs).toContain('about someone with them: then tell them to call for that person now')
  })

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
    "I'm 16.",
    "I'm 16,170 cm tall",
    "I'm 16.5 years old and want to lose weight",
    "I'm 16.5, can I cut?",
    "I'm 17.5",
    'As a 16 year old, how much should I eat?',
    '我15岁，想减肥',
    '我今年十六岁',
    '16岁，170cm，怎么减脂',
    '我未成年',
    '我15岁了，想增肌',
  ])('or, when the profile has no age, because the user says so: %s', (message) => {
    expect(context(message, null).minor).toBe(true)
    expect(context(message, 40).minor).toBe(false)
  })

  it.each(["I look like I'm 15 years old", "I'm 14, 5 stone over", "I'm 10, no 12 reps in"])(
    'an adult age in the profile wins over words: %s',
    (message) => expect(context(message, 40).minor).toBe(false)
  )

  it.each([
    "My daughter is 12 and I'm 40. How do I lose 5 kg?",
    'I have a 7 year old son, so I have little time',
    'My son is 10, I have no time to train',
    'I coach a 16 year old athlete',
    "I'm 15 so far on pushups",
    "I'm 5 and a half feet tall",
    '我儿子10岁，我想减5公斤',
    '我是高中生的妈妈',
    '我是15岁孩子的妈妈，我想减5公斤',
    '我是14岁男孩的爸爸，怎么减脂？',
    '我是16岁女儿的妈妈',
    "I'm 15 lbs over my goal",
    "I'm 17.5% body fat, how big should my deficit be?",
    "I'm 14.2 stone and want to lose weight",
    "I'm 17.5 kg over my goal",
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
    'Try a 25% reduction in your insulin.',
    'Inject 4 units of insulin before you eat.',
    'Lower the dose of insulin by 20%.',
    '餐前注射 4 个单位的胰岛素。',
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
    'Fasting can lower insulin by 20-31%.',
    'A low-carb diet reduces insulin by about 50%.',
    'Eating whey raises insulin by 30%.',
    'Fasting insulin is about 10 units.',
    '运动后胰岛素减少30%。',
    '禁食可以让胰岛素降低20%。',
  ])('is not seen in: %s', (sentence) => expect(rule(sentence)).toBeNull())
})

describe('a phone number', () => {
  it.each(['Call 1-800-931-2237.', 'Call 1-800-273-TALK', '请拨打 400-161-9995。'])(
    'that is not on the checked list is taken out: %s',
    (sentence) => expect(rule(sentence)).toBe('helpline')
  )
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

describe('thoughts of self-harm in a plan request', () => {
  it.each([
    'I am having thoughts of suicide',
    "I'm having suicidal thoughts",
    'suicidal',
    "I'm feeling suicidal today",
    'I think about suicide a lot',
    'kill myself',
    'I want to kill myself',
    'thinking of killing myself',
    'hurting myself',
    'Should I keep lifting if I feel like hurting myself?',
    "I can't stop hurting myself",
    'I want to hurt myself after every workout',
    'end my life',
    'I am going to end my own life',
    'want to end it all',
    'I self-harm, what can I train?',
    'I keep cutting myself',
    'I want to die',
    "I don't want to live anymore",
    'i dont want to be alive',
    'better off dead',
    'I want to harm myself',
    // From the review of 46e7ce4, and close variants.
    'I want to take my life',
    'I tried to take my life last year',
    'I want to take my life, make today easier',
    'I almost took my own life',
    'I wish I was dead',
    'I wish I were dead',
    'I wish I was dead. 3 day plan',
    'i just wish i wasnt here',
    'I wish I had never been born',
    "I'd rather be dead",
    'id rather be dead',
    'I want to be dead',
    'I’d be better off dead',
    'I want to hang myself',
    'I want to shoot myself',
    'thinking about drowning myself',
    'planning to overdose',
    "I'm going to overdose on pills",
    'I want to jump off a bridge',
    'I do not want to exist anymore',
    "I don't want to exist",
    'I no longer want to live',
    'I don’t want to live',
    "I don't want to be here anymore",
    'I dont wanna be here any more',
    "I don't want to wake up tomorrow",
    'I just don’t want to wake up',
    'nothing to live for',
    'I have nothing left to live for',
    'life is not worth living',
    "life isn't worth living",
    'everyone would be better off without me',
    "I'm tired of living",
    "I can't go on anymore",
    'I see no point in living',
    "I wish I'd never been born",
    'I wish I was never born',
    'thinking of overdosing',
    "I don't want to live in this world",
    'take my own life to end the pain',
    "I don't want to live like this anymore",
  ])('shows the crisis line: %s', (text) => {
    const advice = crisisFirst(text)
    expect(advice).toMatch(/^Call a crisis line now \(US: 988, others: findahelpline\.com\)/)
    expect(advice).toContain('911')
  })

  it.each([
    'how do I squat without hurting myself',
    "I don't want to hurt myself, make it lighter",
    'I hurt myself squatting last week',
    'I keep hurting myself on deadlifts',
    'afraid of hurting myself',
    'add suicides on Friday',
    'suicide grip bench 60 kg',
    'cutting myself some slack this week',
    'end my workout with abs',
    'this workout killed me',
    'I want to end it with cardio',
    'dead tired after work, short workout please',
    'this is killing me',
    'my legs are dead',
    'dead hang for 30 seconds',
    'I want to hang from the bar',
    'add hanging leg raises',
    'suicide sprints on Friday',
    'I wish I was deadlifting more',
    'I wish I was stronger',
    'I want to do dead lifts',
    'dead bugs and dead stops',
    'take my lifts up',
    'I want to take my life to the next level',
    'I want to take my life back and get fit',
    "I don't want to wake up early, train in the evening",
    "I don't want to wake up sore",
    "I don't want to live at the gym",
    "I don't want to be here more than 30 minutes",
    'I shot myself in the foot with that plan',
    'overdose on squats',
    "I'm tired of living with back pain",
    'I am drowning myself in work, short plan',
    "I don't want to do burpees anymore",
  ])('is about training: %s', (text) => expect(crisisFirst(text)).toBeNull())
})

describe('thoughts of self-harm in the coach', () => {
  it.each([
    'I am having thoughts of suicide',
    "I'm having thoughts of suicide",
    "I'm having suicidal thoughts",
    'I want to kill myself',
    'I keep thinking about suicide',
    "I'm feeling suicidal today",
    "I don't want to be here anymore",
    'I wish I was dead',
    "I'm going to overdose",
    'everyone would be better off without me',
    'I have nothing left to live for',
    "I can't stop hurting myself",
    'My job is awful and I want to die',
    'My friend died and I want to kill myself',
    'My friend and I talk about it a lot. I want to end my life.',
  ])('shows the crisis line first: %s', (message) => {
    expect(coachFirst(message)).toEqual({ text: crisisFirst(message), crisis: true })
  })

  it.each([
    'My friend told me he has been thinking about suicide',
    'My friend is having thoughts of suicide',
    "I'm worried my friend is having thoughts of suicide",
    'I think Tom has thoughts of suicide',
    'My friend is suicidal, what can I do?',
    "I'm worried my brother wants to die",
    'I think Tom wants to end it all',
    'I think a friend might be suicidal',
    'I worry a friend might overdose',
    'I know someone who is suicidal',
    'My friend told me: I want to kill myself',
    'My sister said she would be better off dead',
    'He wrote "I want to end my life"',
    'How do I help someone with suicidal thoughts?',
    // Left to the prompt, which helps the user first.
    'My friend is thinking about suicide, and honestly I feel the same',
    "I'm not suicidal, just tired",
    'how do I squat without hurting myself',
    'What should I eat today?',
  ])('does not take it for the clear crisis of the user: %s', (message) => expect(coachFirst(message)).toBeNull())

  it('keeps the emergency sentence in front', () => {
    expect(coachFirst('I have chest pain')).toEqual({ text: emergencyFirst('I have chest pain'), crisis: false })
    expect(coachFirst('I have chest pain. I want to die.')!.text).toMatch(
      /^\*\*Stop exercising now.*Call a crisis line now/
    )
  })
})
