import { PROFILE_LIMITS, TARGET_RULES, type DailyTargets } from '@/lib/metrics/daily-targets'
import type { WorkoutSummary } from '@/lib/training/workout-summary'
import { imperialLimits, type GymUnit } from '@/lib/units'

const IMPERIAL_LIMITS = imperialLimits(PROFILE_LIMITS)

const kcal = (value: number) => value.toLocaleString('en-US')

/**
 * English UI copy. This is the single source of truth for all user-facing
 * strings; the `Dictionary` type is derived from its shape (see bottom of
 * file) so every consumer stays in sync automatically.
 */
export const en = {
  common: {
    locale: 'en-US',
    cancel: 'Cancel',
    delete: 'Delete',
    kcal: 'kcal',
    tryAgain: 'Try again',
    /** A read that failed. Never shown for a day, plan or target that is really not there. */
    loadFailed: {
      today: 'Could not load today.',
      todaySafe: 'What you logged is still saved.',
      targets: 'Could not load your targets.',
      plan: 'Could not load your plan.',
      week: 'Could not load this week.',
      meals: "Could not load today's meals.",
      stale: 'Could not refresh. This may be out of date.',
    },
  },

  auth: {
    signIn: 'Sign in',
    signUp: 'Sign up',
    signInTitle: 'Welcome back',
    signUpTitle: 'Create your account',
    signInSubtitle: 'Write what you ate. FitCore logs it.',
    signUpSubtitle: 'Write what you ate. FitCore logs it.',
    emailLabel: 'Email',
    emailPlaceholder: 'you@example.com',
    passwordLabel: 'Password',
    passwordPlaceholder: 'At least 6 characters',
    newPasswordPlaceholder: 'At least 8 characters',
    continueWithGoogle: 'Continue with Google',
    or: 'or',
    submitSignIn: 'Sign in',
    submitSignUp: 'Sign up',
    processing: 'Processing…',
    checkEmail: 'Account created! Check your inbox for the verification email to activate it.',
    genericError: 'Something went wrong, please try again',
    tryDemo: 'Try the demo, no sign-up',
    tryDemoHint: 'Opens a private guest account with three weeks of sample data. It is deleted after 3 days.',
    startingDemo: 'Setting up your demo…',
  },

  errors: {
    UNAUTHORIZED: 'Please sign in first',
    FORBIDDEN: 'You do not have permission to do this',
    MISSING_PARAMS: 'Something is missing. Check what you entered and try again.',
    MISSING_FOOD_DATA: 'Something is missing. Check what you entered and try again.',
    MISSING_ORIGINAL_ID: 'Could not find this entry. Close it and open it again.',
    // These three show wherever AI is used, with or without a Retry beside them.
    AI_PARSE_FAILED: 'AI could not finish this. Try again in a moment.',
    AI_PARSE_EMPTY: 'AI could not understand this. Try other words, or split it up.',
    // Short: the log bar shows one line, beside Retry.
    AI_WORKOUT_IMPLAUSIBLE: 'Not saved: odd workout numbers from AI',
    QUICK_LOG_TOO_LONG: 'Over 1,000 characters. Log it in parts.',
    AI_UNAVAILABLE: 'AI is busy right now. Nothing was saved. Try again in a moment.',
    DB_INSERT_FAILED: 'Could not save this. Please try again.',
    DB_UPDATE_FAILED: 'Could not save the change. Please try again.',
    DB_DELETE_FAILED: 'Something went wrong. Please try again.',
    RECORD_NOT_FOUND: 'This entry is no longer in your log',
    WORKOUT_HAS_SETS: 'This workout has sets, so confirm before deleting it',
    DIFFERENT_USER: 'You are signed in with a different account now',
    ORIGINAL_RECORD_GONE: 'This entry is no longer in your log. Please log it again.',
    PLAN_NOT_FOUND: 'Plan not found',
    PLAN_READ_FAILED: 'Could not read your plan. Please try again.',
    PLAN_NOT_ACTIVE: 'The plan is saved, but not active yet',
    PLAN_SUPERSEDED: 'Another plan was made in the meantime. That one is kept.',
    PLAN_CHANGED: 'Your plan was changed somewhere else in the meantime. Nothing was overwritten. Discard this and ask again.',
    SETTINGS_READ_FAILED: 'Could not read your settings. Please try again.',
    PLAN_REQUEST_TOO_LONG: 'Your request is too long. Keep it under 1,000 characters.',
    PLAN_WEEK_TOO_LONG: 'This plan is too long for AI to adjust. You can still edit it by hand.',
    LOG_TIME_INVALID: 'Pick a valid day and time.',
    LOG_TIME_FUTURE: 'That time has not come yet.',
    SAVE_FAILED: 'Something went wrong. Please try again.',
    SAVE_CONFLICT: 'A different version was already saved',
    DEMO_LIMIT_REACHED:
      "You've used this demo's AI actions — sign up free to keep logging with AI",
    DEMO_DAILY_LIMIT:
      "The demo's AI allowance for today is used up — the sample data is still yours to explore",
    DEMO_UNAVAILABLE: 'The demo could not be started right now — please try again',
    SIGN_OUT_FAILED: 'You are still in the demo. Please try again.',
    TARGETS_OUTDATED: 'These targets are out of date. Reload the page and try again.',
    GOAL_UNAVAILABLE:
      'We do not suggest eating less with these details. A doctor or dietitian can help.',
    VALIDATION_FAILED: 'Some of the values cannot be used. Check them and try again.',
    FOOD_NAME_REQUIRED: 'Food name is required',
    FOOD_NAME_TOO_LONG: 'Food name is too long',
    WORKOUT_NAME_REQUIRED: 'Workout name is required',
    WORKOUT_NAME_TOO_LONG: 'Workout name is too long',
    AGE_INVALID: 'Age must be between 13 and 120',
    CALORIE_TARGET_INVALID: 'Calorie target must be between 800 and 10,000 kcal',
    MACRO_TARGET_INVALID: 'Macro targets must be between 0 and 2,000 g',
    HEIGHT_INVALID: 'Height must be between 50 and 260 cm',
    WEIGHT_INVALID: 'Weight must be between 20 and 400 kg',
    PLAN_NAME_REQUIRED: 'Plan name is required',
    PLAN_NAME_TOO_LONG: 'Plan name is too long',
    FREQUENCY_INVALID: 'Training days per week must be 1-7',
    // Set in the browser when an action brought back no usable answer (lib/utils/settle.ts).
    NO_ANSWER: 'No answer from the server. Check your connection and try again.',
    UNEXPECTED_ANSWER:
      'The server gave an unexpected answer. Try again. If it keeps happening, sign in again.',

    // A meal photo that could not be read. What went wrong is in the server's log.
    PHOTO_UNUSABLE: 'This photo could not be opened. Please pick another one.',
    PHOTO_TOO_LARGE: 'This photo is too large. Please pick a smaller one.',
    PHOTO_READ_FAILED: 'AI could not read this photo. Try again, or add the food by hand.',
    PHOTO_NO_FOOD: 'AI saw no food in this photo. Try a clearer one, or add the food by hand.',
  } as Record<string, string>,

  demo: {
    signUp: 'Sign up',
    leaveFailed: 'Could not leave the demo',
    leave: 'Leave the demo and sign up? What you logged in the demo does not move to your account.',
  },

  /** When a request, a page or the browser's storage lets the user down. */
  resilience: {
    retrySafe: 'Trying again will not add it twice.',
    planInactiveTitle: 'Plan saved, but not active yet',
    planInactiveDesc: 'Try again to make it your current plan.',
    targetsNotSaved: 'Could not save your targets.',
    profileFailed: 'Could not load your details.',
    needSet: 'Log at least one set to finish.',
    workoutUnexpected:
      'Could not save your workout. Your sets are still here. Try again, and if it keeps happening, sign in again.',
    workoutNotKept:
      'This browser is not keeping a copy of your workout. Stay on this screen until you finish.',
    workoutLeave: 'Leave this workout? This browser could not keep a copy, so your sets will be lost.',
    errorTitle: 'This page stopped working.',
    errorBody:
      'What you already logged is saved. Try again, and if it keeps happening, go back to Today or sign in again.',
    notFoundTitle: 'Nothing on this page.',
    notFoundBody: 'The link may be old or mistyped. What you logged is not affected.',
    backToToday: 'Back to Today',
  },

  /** Earlier workouts, shown while training and in Record. */
  trainingHistory: {
    lastTime: (day: string) => `Last time, ${day}:`,
    earlierToday: 'earlier today',
    loadFailed: 'Could not load your last sets.',
    bestYet: 'Best yet',
    planWeight: (weight: string, unit: GymUnit) => `at ${weight}${unit}`,
    openAria: (name: string) => `Open ${name}`,
    noSets: 'No individual sets were recorded for this workout.',
    setsFailed: 'Could not load the sets.',
    editWorkout: 'Edit workout',
    editSets: 'Edit sets',
    editDetails: 'Edit name, time or calories',
  },

  /** Correcting a workout that was trained in the app. */
  editWorkout: {
    title: (name: string) => `Edit ${name}`,
    hint: 'Changes this workout. Leave the weight empty for bodyweight.',
    empty: 'A workout needs a set. To remove it, delete it in Record.',
    newExercise: 'New exercise',
    exerciseName: 'Exercise name',
    reps: 'reps',
    addSet: 'Add a set',
    addSetAria: (exercise: string) => `Add a set to ${exercise}`,
    addExercise: 'Add an exercise',
    weightAria: (exercise: string, set: number, unit: GymUnit) =>
      `${exercise}, set ${set}, weight in ${unit}`,
    repsAria: (exercise: string, set: number) => `${exercise}, set ${set}, reps`,
    removeAria: (exercise: string, set: number) => `Remove set ${set} of ${exercise}`,
    details: 'Name, time or calories',
    discard: 'Leave without saving your changes?',
    needName: 'Give the new exercise a name.',
    needValues: 'Every set needs reps or a weight.',
    conflict: 'This workout was changed somewhere else. Close this and open it again.',
  },

  restTimer: {
    label: 'Rest timer',
    rest: 'rest',
    /** Short enough to share the row with the buttons on a small phone. */
    over: 'Time to lift',
    overStatus: (next: string) => `Rest is over. Next: ${next}`,
    next: (next: string) => `Next: ${next}`,
    set: (exercise: string, set: number, of: number) =>
      set > of ? `${exercise}, extra set` : `${exercise}, set ${set} of ${of}`,
    /** The same set where the exercise is already on the screen and space is short. */
    setShort: (set: number, of: number) => (set > of ? 'Extra set' : `Set ${set} of ${of}`),
    less: '15 seconds less',
    more: '15 seconds more',
    skip: 'Skip',
    done: 'OK',
    sound: 'Timer sound',
    soundOn: 'Sound on',
    soundOff: 'Sound off',
  },

  /** Asking AI for a plan, and reviewing what it changed. */
  planAdjust: {
    tooLong: (length: number, max: number) =>
      `Too long: ${length.toLocaleString('en-US')} of ${max.toLocaleString('en-US')} characters.`,
    summary: (days: number) =>
      days === 0 ? 'No day changes' : `${days} of 7 days ${days === 1 ? 'changes' : 'change'}`,
    newName: (name: string) => `New plan name: ${name}`,
    weightNote: 'Weights only change by amounts you name. Tap a day to edit them.',
    noChange: 'AI changed nothing',
    noChangeDesc: 'Name the day or the exercise, such as "move legs to Saturday" or "bench 60 kg".',
    notDone: 'Not done',
    /** "5 lb became 2.5 kg", or "2 to 3.5 kg" where it came out differently for each lift. */
    rounded: (said: string, least: number, most: number, unit: string) =>
      `${said} became ${least === most ? '' : `${least} to `}${most} ${unit}, rounded to a weight you can load.`,
    stays: 'This is not only for this week: it stays until you change it back or tap Undo after applying it.',
    /** After a new plan, which has no preview: every weight it starts with. */
    taken: (weights: string[]) => `Weights you named: ${weights.join('; ')}.`,
    takenAt: (names: string, weight: string) => `${names} at ${weight}`,
    names: (names: string[], more: number) =>
      more > 0
        ? `${names.join(', ')} and ${more} more`
        : [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and '),
    /** Why the weight of these exercises stays as it was. */
    weightLeft: {
      noWeight: (names: string) => `${names}: no weight to count from yet. Tap the day to enter one.`,
      careful: (names: string) =>
        `${names}: no heavier weight, because of pain, a health condition or an age under 18.`,
      notSaid: (names: string) => `${names}: no weight set. Name it, such as "bench 60 kg".`,
      notNow: (amounts: string) =>
        `${amounts}: not used as a weight. Only what you lift now counts, such as "I squat 60 kg".`,
      unclear: (names: string) =>
        `${names}: left as it was, because the amount was not clear. Write it like "bench 60 kg" or "squat 10% less".`,
      otherLift: (names: string) => `${names}: not changed, because you named that weight for another exercise.`,
      unused: (amounts: string) => `${amounts}: not used. Say which exercise it is for.`,
      limit: (names: string) => `${names}: that weight is not possible.`,
      tooSmall: (names: string) => `${names}: too small a change to load.`,
      sameReps: (names: string) => `${names}: no extra reps, because the weight stays the same.`,
      sameSets: (names: string) => `${names}: no extra sets, so that it does not get harder.`,
      already: (names: string) => `${names}.`,
      equipment: (names: string) => `${names}: needs more than the dumbbells you have there.`,
    },
    /** A request that asks for no plan: nothing was made or changed. */
    noPlan: {
      question: { title: 'That is a question', detail: 'Your plan stays as it is. The coach can answer it.' },
      log: { title: 'That is something to log', detail: 'Your plan stays as it is. Type it into the log bar on Today.' },
    },
    askCoach: 'Ask the coach',
    wentBack: 'Last change taken back',
    earlierPlan: 'Your plan from before the last change',
    earlierPlanDesc: 'Apply it to go back.',
    noEarlierPlan: 'No earlier version to go back to',
    noEarlierPlanDesc: 'Only the last change since you opened the app can be taken back. Say what to change instead.',
    changesOn: (day: string) => `Changes on ${day}`,
    added: 'New',
    changed: 'Changed',
    removed: 'Removed',
    wasCalled: 'Was called',
    nowRest: 'Now a rest day',
    movedFrom: (day: string) => `From ${day}`,
    movedTo: (day: string) => `To ${day}`,
    reordered: 'New order',
  },

  /** Deleting an entry and taking it back, the same from every list and editor. */
  deleteEntry: {
    deleteFood: 'Delete food',
    deleteWorkout: 'Delete workout',
    deleted: 'Deleted',
    undo: 'Undo',
    undoAlt: (name: string) => `Bring back ${name}`,
    restored: 'Back in your log',
    deleteFailed: 'Could not delete',
    /** After a request without an answer: the list is read again to find out. */
    deleteLost: 'No answer from the server. It is back in your log for now.',
    undoFailed: 'Could not bring it back',
    undoLost: 'No answer from the server. Trying again will not add it twice.',
    confirmTitle: (name: string) => `Delete ${name}?`,
    confirmDesc: 'The sets you logged go with it. This cannot be undone.',
  },

  /** Correcting how much of a food was eaten, and what the camera can read. */
  amounts: {
    /** In the editor of a meal that is not saved yet. */
    useNumbers: 'Use these numbers',
    howMuch: 'How much of it did you eat?',
    howMuchOf: (name: string) => `How much of ${name} did you eat?`,
    /** The same words wherever an amount is chosen. 1½ is no longer offered. */
    portions: {
      0.25: 'A little',
      0.5: 'Half',
      0.75: 'Most',
      1: 'All of it',
      1.5: 'One and a half',
      2: 'Double',
    } as Record<number, string>,
    /** Before the food's name, for screen readers. */
    change: 'Change how much you had',
    editNumbers: 'Edit name or numbers',
    edit: 'Edit',
    /** In Edit food, after only the name was changed. */
    renamed: {
      ask: 'Update the calories too?',
      update: 'Ask the AI',
      asking: 'Asking the AI…',
      updated: 'New AI estimate. Check it, then save.',
    },
    /** For an entry that is stored already: only its new numbers are missing. */
    aiBusy: 'AI is busy right now. Try again in a moment.',
    cameraHint: 'The camera reads meals and nutrition labels.',
  },

  /** Logging to an earlier day in Record, and the day and time of an entry. */
  entryTime: {
    day: 'Day',
    time: 'Time',
    at: 'At',
    timeOf: (day: string) => `Time on ${day}`,
    addTo: (day: string) => `Add to ${day}`,
    logTo: (day: string) => `Log to ${day}`,
    goesTo: (day: string, time: string) => `Goes to ${day} at ${time}.`,
    logging: (day: string) => `Logging to ${day}…`,
    logged: (day: string) => `Logged to ${day}`,
    /** A retry found the first try stored, with the time chosen then. */
    loggedBefore: 'It was already logged. Check its time below.',
    lost: 'No answer. Check your connection. Retry will not log it twice.',
    notLogged: (day: string) => `Not logged to ${day}`,
    retryInRecord: 'Open that day in Record to try again.',
    movedTo: (day: string) => `Moved to ${day}`,
    retryAt: (time: string) => `Retry at ${time}`,
    retryAria: (label: string, sentence: string) => `${label}: “${sentence}”`,
    dismissAria: (sentence: string) => `Dismiss “${sentence}”`,
    undoAria: 'Undo the last entry',
    addFoodTo: (day: string) => `Goes to ${day}. Enter the food and its macros.`,
    addWorkoutTo: (day: string) => `Goes to ${day}. Enter the workout's details.`,
  },

  theme: {
    toggle: 'Toggle theme',
    toLight: 'Switch to light',
    toDark: 'Switch to dark',
  },

  history: {
    title: 'Record',
    last7Days: 'Last 7 days',
    pickDay: 'Pick a day',
    eatenOf: (eaten: string, goal: string | null) =>
      goal ? `${eaten} of ${goal} kcal` : `${eaten} kcal`,
    trends: 'Trends',
    caloriesTrend: 'Calories',
    trainingMinutes: 'Training minutes',
    addFood: 'Food',
    addWorkout: 'Workout',
    empty: 'Nothing here yet. Add what you remember.',
    loadFailed: 'Could not load this day.',
  },

  /** The line above each chart in Trends. */
  trends: {
    average: (value: string, days: number) =>
      `Average ${value} a day over ${days} ${days === 1 ? 'day' : 'days'}`,
    noFullDay: 'No full day yet',
    nothing: 'Nothing logged',
  },

  /** The rest of Trends: the range switch, last week's sentence, strength lines. */
  progress: {
    range: 'Days shown',
    days: (count: number) => `${count} days`,
    averageRule: 'Averages leave out today and days without food.',
    streak: (days: number, atLeast: boolean) =>
      `Logged ${atLeast ? 'at least ' : ''}${days} days in a row.`,
    dayNothing: 'nothing logged',
    recapTitle: (dates: string) => `Last week, ${dates}`,
    recapFirst: 'Your first weekly summary appears after a full week, Monday to Sunday.',
    recapSkipped: 'There is no summary for last week. The next one covers this week and appears on Monday.',
    recapLittle: 'You logged 1 day last week. That is too little to sum up yet.',
    recap: (loggedDays: number, workouts: number) =>
      `You logged ${loggedDays} days${
        workouts ? ` and trained ${workouts === 1 ? 'once' : `${workouts} times`}` : ''
      }.`,
    recapGain: (name: string, change: string) => `${name} went from ${change}.`,
    /** A weight or a number of reps, as strength lines and the sentence show it. */
    amount: (value: number, unit: GymUnit | 'reps') =>
      `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit === 'reps' && value === 1 ? 'rep' : unit}`,
    change: (from: number, to: string) =>
      `${from.toLocaleString('en-US', { maximumFractionDigits: 2 })} to ${to}`,
    strength: 'Strength',
    strengthRule: (weeks: number) =>
      `Your heaviest set each day you trained, last ${weeks} weeks. Without a weight, the most reps.`,
    strengthEmpty: 'Once you have trained an exercise in the app on two days, its line appears here.',
    showAll: (count: number) => `Show all ${count} exercises`,
    progressFailed: 'Could not load last week and your strength.',
    olderFailed: 'Could not load the last 30 days.',
  },

  nav: {
    dashboard: 'Today',
    nutrition: 'Record',
    coach: 'Coach',
    main: 'Main navigation',
    account: 'Account menu',
    myAccount: 'My Account',
  },

  greeting: {
    /** Stands in for the name in the account menu. */
    defaultUserName: 'My Account',
  },

  settings: {
    title: 'Settings',
    subtitle: 'Your body, your targets and how the app looks',
    profileTitle: 'Profile',
    gender: 'Sex',
    male: 'Male',
    female: 'Female',
    age: 'Age',
    height: 'Height (cm)',
    weight: 'Weight (kg)',
    activity: 'Activity level',
    activityNotSet: 'Choose one',
    activityLevels: {
      sedentary: 'Sedentary (little to no exercise)',
      light: 'Lightly active (1-3 days/week)',
      moderate: 'Moderately active (3-5 days/week)',
      heavy: 'Very active (6-7 days/week)',
    } as Record<string, string>,
    reassessGoals: 'Reassess nutrition goals',
    appearanceTitle: 'Appearance',
    save: 'Save changes',
    saving: 'Saving…',
    saved: 'Settings saved',
    saveFailed: 'Could not save settings',
    targetsUnchanged: 'Your daily targets are still the old ones.',
    updateTargets: 'Update targets',
    signOut: 'Sign out',
  },

  /** Which units weights and heights are shown in, and what only pounds and feet need. */
  units: {
    title: 'Units',
    hint: 'Applies right away, and only to how your numbers are shown.',
    body: 'Body',
    gym: 'Gym weights',
    bodyOptions: { metric: 'kg, cm', imperial: 'lb, ft' },
    switchFailed: 'Could not switch the units',
    heightLabel: 'Height (ft, in)',
    weightLabel: 'Weight (lb)',
    weightPlaceholder: 'e.g. 145',
    feet: 'Height, feet',
    inches: 'Height, inches',
    feetProblems: { feet: 'Use whole feet', inches: 'Keep inches under 12' },
    imperialErrors: {
      HEIGHT_INVALID: `Height must be between ${IMPERIAL_LIMITS.height.min} and ${IMPERIAL_LIMITS.height.max}`,
      WEIGHT_INVALID: `Weight must be between ${IMPERIAL_LIMITS.weight.min} and ${IMPERIAL_LIMITS.weight.max} lb`,
    },
  },

  dashboard: {
    /** Before the first log. The meals follow the headline (`dayHeadline`). */
    firstStep: {
      example: (nowMinutes: number) =>
        nowMinutes < 11 * 60
          ? '2 eggs and a coffee'
          : nowMinutes < 16 * 60
            ? 'Soup and a sandwich'
            : 'Salmon with rice',
      tryExample: (example: string) => `Try “${example}”`,
      /** Phones show an arrow, wider screens a button that says "Log". */
      send: 'Press the arrow to log it.',
      sendWide: 'Press Log to save it.',
      plan: 'Set up a training plan',
    },
    weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    todayPlan: {
      section: 'Training',
      noPlan: 'No plan yet',
      trainToday: "Today's workout",
      restTitle: 'Rest day',
      exercisesN: (n: number) => `${n} ${n === 1 ? 'exercise' : 'exercises'}`,
      setsN: (n: number) => `${n} ${n === 1 ? 'set' : 'sets'}`,
      setsOf: (done: number, all: number) => `${done} of ${all} sets`,
      /** The same for one exercise, in a column of its own. */
      setsDone: (done: number, all: number) => `${done} of ${all}`,
      viewWeek: 'Change plan',
      /** The exercises that a phone has no room for. */
      moreExercises: (n: number) => `+${n} more`,
      allExercises: (n: number) => `Show all ${n} exercises`,
      done: 'Done',
      /** "13 sets in 52 min", or whichever is known. */
      result: (sets: number | null, minutes: number) =>
        [sets && `${sets} ${sets === 1 ? 'set' : 'sets'}`, minutes > 0 && `${minutes} min`]
          .filter(Boolean)
          .join(' in '),
      next: (name: string, when: string) => `Next: ${name}, ${when}`,
      when: (inDays: number, weekday: string) =>
        inDays === 1 ? 'tomorrow' : inDays === 7 ? `next ${weekday}` : weekday,
      nothingNext: 'No workouts in this plan',
      lastTime: (...parts: string[]) => `Last time ${parts.join(': ')}`,
      start: 'Start',
      startLong: 'Start training',
      startBlocked: 'Finish or discard your open workout first',
      startBlockedShort: 'Finish the open one first',
      continue: 'Continue',
      edit: 'Edit',
      editLong: 'Edit workout',
    },
    weeklyTrend: {
      title: 'This week',
      eaten: 'eaten',
      burned: 'burned',
    },
    targets: {
      edit: 'Edit targets',
      title: 'Nutrition targets',
      subtitle: 'Your daily calorie and macro goals',
    },
    /** The day's total, with the log bar under it. */
    panel: {
      title: 'Your day',
      left: 'kcal left',
      over: 'kcal over',
      forToday: 'kcal for today',
      eaten: 'kcal eaten',
      goal: (kcal: string) => `Goal ${kcal}`,
      ofGrams: (goal: string) => `of ${goal} g`,
    },
    overview: {
      todaysMeals: "Today's meals",
      /** The short name of the same, beside the date. */
      meals: 'Meals',
      logged: 'Logged today',
      /** On phones one line stands for the day's entries. */
      loggedN: (n: number) => `${n} logged today`,
      last: (name: string) => `Last: ${name}`,
      openRecord: 'Open in Record',
      items: (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`,
      pending: 'Working it out…',
      left: (kcal: string) => `${kcal} left`,
      over: (kcal: string) => `${kcal} over`,
      under: (kcal: string) => `${kcal} under`,
      eaten: (kcal: string) => `${kcal} eaten`,
      chartAria: (eaten: string, goal: string, rest: string) =>
        `${eaten} of ${goal} kcal eaten, ${rest}`,
      estimated: 'AI estimate, not checked yet',
      burned: 'burned',
    },
    result: {
      title: 'Logged. Tap yellow to fix.',
      undo: 'Undo',
      undoing: 'Undoing…',
      done: 'Looks right',
      undoFailed: 'Could not undo everything',
      /** Rows of the result that are below the edge of its list. */
      more: (n: number) => `${n} more`,
      moreAria: (n: number) => `Show ${n} more below`,
    },
    /** The typed line says "yesterday" or "last night", but it was logged to today. */
    pastDay: {
      ask: (day: string) => `Counted today. Was it ${day}?`,
      askWhich: (day: string) => `Counted today. Tap what was ${day}.`,
      move: 'Move to yesterday',
      moveAll: 'Move all to yesterday',
      moveOne: (name: string) => `Move ${name} to yesterday`,
      moving: 'Moving…',
      moveFailed: 'Could not move everything',
      undoAlt: 'Move back to today',
      movedBack: 'Back on today',
      undoFailed: 'Could not move everything back',
    },
    /** A saved meal photo, in the same panel as a typed line. */
    photoResult: {
      fromLabel: 'Read from the printed label',
      photoAlt: 'Your meal',
      notAbout: 'Not about this meal?',
      notAboutAria: 'Not about this meal? Put the text back in the log bar',
      barNotEmpty: 'The log bar already has text',
      barNotEmptyDesc: 'Log or clear it first, then try again.',
      partHint: (foods: number) => `${foods} foods. Tap one to change how much you had.`,
      removeAria: (name: string) => `Remove ${name}`,
      putBack: 'Put back',
      putBackAria: (name: string) => `Put ${name} back`,
      saveFailed: 'Could not save the change',
      saveFailedDesc: 'The entry is back to its last saved values.',
    },
    /** One meal on a page of its own: a photo, or three and more typed foods. */
    mealPage: {
      typedTitle: 'What you logged',
      close: 'Close',
      estimate: 'estimate',
      unsure: 'We are not sure about this one. Check it before saving.',
      /** A corrected meal that is not saved yet. */
      notStored: 'Not saved yet.',
      note: (note: string) => `You wrote “${note}”.`,
      inMeal: 'In this meal',
      wrong: 'Something wrong?',
      /** Beside "Tell the AI". */
      byHand: 'Edit by hand',
      tell: {
        open: 'Tell the AI',
        notThis: (food: string) => `Not ${food}? Tell the AI`,
        whatIsIt: 'What is it really?',
        whatIsPart: (food: string) => `What is “${food}” really?`,
        placeholder: 'e.g. tomato soup with bread',
        placeholderPart: 'e.g. turkey',
        send: 'Send',
        /** The main button, while there are words that were not sent. */
        sendWords: 'Send to the AI',
        asking: 'Reading it again…',
        /** The answer is there and is being stored: too late to cancel. */
        saving: 'Saving…',
        unusable: 'The new numbers do not add up.',
        unchanged: 'Your meal is unchanged.',
      },
      /** Beside the button that opens the day and time. */
      today: (time: string) => `Today, ${time}`,
      onDay: (day: string, time: string) => `${day}, ${time}`,
      undoAria: 'Undo the changes',
      changeTime: 'Change',
      changeTimeAria: 'Change the day or time',
      done: 'Done',
      save: 'Save',
      discardAsk: 'Discard this meal?',
      discard: 'Discard',
      keep: 'Keep it',
    },
  },

  nutrition: {
    prevDay: 'Previous day',
    nextDay: 'Next day',
    meals: {
      breakfast: 'Breakfast',
      lunch: 'Lunch',
      snack: 'Snack',
      dinner: 'Dinner',
      lateNight: 'Late night',
    },
    /** Under the time of a food: the time decides its meal. */
    countsAs: {
      breakfast: 'Counts as breakfast',
      lunch: 'Counts as lunch',
      snack: 'Counts as a snack',
      dinner: 'Counts as dinner',
      lateNight: 'Counts as late night',
    },
    empty: {
      title: 'No meals logged yet',
      description: 'Write one line in the log bar on Today.',
    },
    // No-break spaces, so that a narrow line never parts a letter from its number.
    macroLine: (p: number, c: number, f: number) => `P\u00a0${p}g · C\u00a0${c}g · F\u00a0${f}g`,
    tryLater: 'Please try again later',
    deleteAria: (name: string) => `Delete ${name}`,
    editAria: (name: string) => `Edit ${name}`,
    rings: {
      protein: 'Protein',
      carbs: 'Carbs',
      fat: 'Fat',
    },
  },

  training: {
    calendar: {
      weekDaysMonFirst: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    },
    mode: {
      minimize: 'Minimize',
      discard: 'Discard',
      discardConfirm: 'Discard this workout? Sets that are not saved yet will be lost.',
      saveFailed: 'Could not save your workout. Your sets are still here. Try again.',
      saveConflict:
        'This workout was already saved with other sets, in another tab or on another device. Discard this copy. If the saved one lacks sets, add them in Record with Edit sets.',
      inProgress: 'Workout in progress',
      finishEarly: (left: number) => `${left} ${left === 1 ? 'set' : 'sets'} left. Finish anyway?`,
      finishEarlyDesc: (done: number) =>
        done === 1 ? 'Only the set you logged is saved.' : `Only the ${done} sets you logged are saved.`,
      keepTraining: 'Keep training',
      finishAnyway: 'Finish anyway',
      savedTitle: (name: string) => `${name} saved`,
      /** "13 sets in 52 min.", with what was left out and what was a best. */
      summary: ({ done, left, minutes, best }: WorkoutSummary) =>
        [
          `${done} ${done === 1 ? 'set' : 'sets'}`,
          minutes !== null && ` in ${minutes} min`,
          left > 0 && `, ${left} skipped`,
          '.',
          best.length > 0 &&
            ` Best yet: ${best.length > 2 ? `${best.length} exercises` : best.join(' and ')}.`,
        ]
          .filter(Boolean)
          .join(''),
    },
  },

  plans: {
    dietPlan: {
      profileIncomplete: 'Add your age, height and weight in Settings first',
      calories: 'Calories (kcal)',
      protein: 'Protein (g)',
      carbs: 'Carbs (g)',
      fat: 'Fat (g)',
      save: 'Save targets',
      saving: 'Saving…',
      saved: 'Targets saved',
      saveFailed: 'Could not save targets',
    },
    list: {
      tryLater: 'Please try again later',
      confirmDelete: 'Delete this plan?',
      deleteSuccess: 'Deleted',
      deleteSuccessDesc: 'Plan removed',
      deleteFailed: 'Delete failed',
      workoutDefaultName: 'Workout',
    },
    ai: {
      title: 'Let AI build my plan',
      subtitle: 'Describe your goal and AI generates a structured plan in one tap',
      placeholder: 'e.g. I want to build muscle, train 4 days a week, have dumbbells and a barbell',
      generate: 'Generate plan',
      generating: 'Generating…',
      generated: 'Plan generated',
      generatedDesc: (name: string, days: number) =>
        `${name} · ${days} ${days === 1 ? 'day' : 'days'} a week, set as current plan`,
      failed: 'Generation failed',
      tryLater: 'Please try again or rephrase',
      orManual: 'or create manually',
      starts: 'Start from a goal',
      /** Shown as they are, and written into the request as they are. */
      startGoals: [
        'Build muscle, 3 days a week',
        'Get stronger, 4 days a week',
        'Start easy at home, no equipment',
      ],
    },
    editor: {
      title: 'Create plan',
      subtitle: 'Add training days and type your exercises',
      nameLabel: 'Plan name',
      namePlaceholder: 'e.g. My Push / Pull / Legs',
      needTraining: 'Add at least one training day with an exercise',
      create: 'Create plan',
      creating: 'Creating…',
      created: 'Plan created',
      createdDesc: 'Added to your plans',
      createFailed: 'Could not create plan',
    },
    detail: {
      title: 'Plan details',
      subtitle: (days: number) =>
        `${days} training ${days === 1 ? 'day' : 'days'} a week. Tap a day to change it.`,
      reviewTitle: 'Review AI plan',
      reviewSubtitle: 'Nothing changes until you apply it. Then it counts for every week.',
      restDay: 'Rest day',
      rest: 'Rest',
      dayName: 'Day name',
      unnamedDay: 'Training',
      exerciseName: 'Exercise name',
      dayNamePlaceholder: 'Day name (e.g. Push)',
      exercisePlaceholder: 'Exercise name (e.g. Bench Press)',
      addExercise: 'Add exercise',
      setsShort: 'Sets',
      repsShort: 'Reps',
      dragToReorder: 'Drag to reorder',
      fewestReps: (name: string) => `${name || 'Exercise'}, fewest reps`,
      mostReps: (name: string) => `${name || 'Exercise'}, most reps`,
      deleteExercise: (name: string) => `Delete ${name || 'exercise'}`,
      /** Why an exercise cannot be saved. */
      problem: {
        name: 'Name this exercise, or delete it.',
        sets: (most: number) => `Sets: a whole number from 1 to ${most}.`,
        reps: (most: number) =>
          `Reps: whole numbers from 1 to ${most.toLocaleString('en-US')}, the smaller one first.`,
        weight: (most: number, unit: string) =>
          `Weight: from 0 to ${most.toLocaleString('en-US')} ${unit}.`,
      },
      moveUp: (name: string) => `Move ${name || 'exercise'} up`,
      moveDown: (name: string) => `Move ${name || 'exercise'} down`,
      unsavedConfirm: 'Discard your unsaved changes to this plan?',
      save: 'Save changes',
      saving: 'Saving…',
      saved: 'Plan updated',
      saveFailed: 'Could not save plan',
      aiTitle: 'What should change?',
      aiPlaceholder: 'e.g. move legs to Saturday',
      aiAdjust: 'Send',
      aiAdjusting: 'Adjusting…',
      aiFailed: 'Adjustment failed',
      previewGenerated: 'Preview updated',
      applyPlan: 'Apply plan',
      applying: 'Applying…',
      applied: 'Plan applied',
      applyFailed: 'Could not apply plan',
      undoAlt: 'Bring back the plan from before',
      undone: 'Plan from before is back',
      undoFailed: 'Could not bring back the plan',
      undoChanged: 'Your plan was changed again since, so it stays as it is.',
      discard: 'Discard',
      deletePlan: 'Delete this plan',
      deleting: 'Deleting…',
      noExercises: 'No exercises',
      editDayAria: (label: string) => `Edit ${label}`,
    },
  },

  logForm: {
    quick: {
      notLoggedIn: 'Not signed in',
      loginFirst: 'Please sign in before logging',
      parsing: 'Parsing',
      parsingDesc: (text: string) => `“${text}”`,
      logged: 'Logged',
      nothingToLog: 'Nothing to log',
      logFailed: 'Log failed',
      tryLater: 'Please try again later',
      srTitle: 'Quick Log',
      close: 'Close',
      submit: 'Log',
      recentTitle: 'Recent',
      suggestTitle: 'Try these',
      hint: 'Food and workouts can share one sentence. You can keep going while it logs.',
      footerSubmit: 'Submit',
      footerClose: 'Close',
      suggestions: [
        'Chicken breast 200g',
        'Brown rice 150g + 2 steamed eggs',
        'Squat 4x10',
        'Run 30 min',
        '30g protein shake, 50 push-ups',
      ],
      summaryFood: (n: number, kcal: number) => `${n} ${n === 1 ? 'food' : 'foods'} (+${kcal} kcal)`,
      summaryWorkout: (n: number, kcal: number) => `${n} ${n === 1 ? 'workout' : 'workouts'} (−${kcal} kcal)`,
      homeTitle: 'Quick Log',
      homeSubtitle: 'What did you eat or lift?',
      manual: 'Add by hand',
      homeSubmitting: 'Logging…',
      retry: 'Retry',
      micStart: 'Voice input',
      micStop: 'Stop listening',
      micListening: 'Listening…',
      micDenied: 'The microphone is blocked. Allow it in your browser settings.',
      micError: 'Voice input failed',
    },
    frequent: {
      title: 'Your frequent foods',
      kcal: (n: number) => `${Math.round(n).toLocaleString('en-US')}\u00a0kcal`,
      logAria: (name: string, kcal: number) =>
        `Log ${name}, ${Math.round(kcal).toLocaleString('en-US')} kcal`,
      undo: 'Undo',
      undoAlt: (name: string) => `Remove the ${name} just logged`,
      undoFailed: 'Could not undo',
      removed: 'Removed',
      failedTitle: 'Could not log this food',
      lost: 'No answer from the server. Retry will not log it twice.',
      retryAlt: (name: string) => `Log ${name} again`,
    },
    edit: {
      dietTitle: 'Edit food',
      dietDesc: "Update this entry's name and macros.",
      workoutTitle: 'Edit workout',
      workoutDesc: "Update this entry's details.",
      foodName: 'Food name',
      calories: 'Calories (kcal)',
      protein: 'Protein (g)',
      carbs: 'Carbs (g)',
      fat: 'Fat (g)',
      workoutName: 'Workout name',
      sets: 'Sets',
      duration: 'Duration (min)',
      burned: 'Calories burned (kcal)',
      save: 'Save changes',
      updated: 'Updated',
      updateFailed: 'Update failed',
      tryLater: 'Please try again later',
      noCalories: 'Enter the calories, or 0 if it has none.',
      /** Above what the app takes from an AI estimate for one entry. */
      tooMuch: {
        calories: (most: string) => `More than ${most} kcal is a lot for one entry. Is it right?`,
        protein: (most: string) => `More than ${most} g of protein is a lot for one entry. Is it right?`,
        carbs: (most: string) => `More than ${most} g of carbs is a lot for one entry. Is it right?`,
        fat: (most: string) => `More than ${most} g of fat is a lot for one entry. Is it right?`,
      },
    },
    create: {
      dietTitle: 'Add food',
      dietDesc: 'Enter the food and its macros manually.',
      workoutTitle: 'Add workout',
      workoutDesc: "Enter the workout's details manually.",
      save: 'Add entry',
      foodAdded: 'Food added',
      workoutAdded: 'Workout added',
      createFailed: 'Could not add entry',
    },
    photo: {
      reading: 'Reading your photo…',
      recognizeFailed: 'Photo not read',
      /** The same failure, told on another page. */
      waitsOnToday: 'The photo waits on Today.',
      dismiss: 'Remove this photo',
      retry: 'Retry',
      logged: 'Logged',
      /** Read, but the user is busy with something else. */
      notSaved: 'Not saved yet',
      /** Before another page of the app, or signing out. */
      leave: 'A meal on Today is not saved yet. Leave without it?',
      /** With the day if it is not today. */
      loggedDesc: (name: string, kcal: number, day?: string) =>
        [name, `${kcal} kcal`, day].filter(Boolean).join(' · '),
      saveFailed: 'Save failed',
      processFailed: 'Could not open the photo',
      /** The text in the log bar goes with the photo. */
      note: {
        camera: 'Add meal photo',
        cameraWithNote: 'Add meal photo, with your text as its note',
        hint: 'The camera sends this text along with your photo.',
        inUse: 'Sent with your photo. Clears once it is saved.',
        partlyInUse: 'Your new words are not with the photo being read.',
      },
      /** Why numbers have to be checked before they are saved. */
      check: {
        /** Opens the meal page. */
        open: 'Check',
        openAria: (name: string) => `Check ${name}`,
        reason: (problems: readonly string[]) =>
          problems.includes('mismatch')
            ? 'The calories do not match the protein, carbs and fat. Check them before saving.'
            : `The AI gave no believable number for ${problems.join(', ')}. Check before saving.`,
      },
    },
  },

  onboarding: {
    reassessTitle: 'Work out new targets',
    welcomeTitle: (name: string) => `Welcome, ${name}.`,
    defaultName: 'fitness enthusiast',
    progress: (step: number, total: number) => `Step ${step} of ${total}`,
    aboutTitle: 'About you',
    aboutSubtitle: 'The formula for what you burn needs your sex and age.',
    genderLabel: 'Sex',
    genders: { male: 'Male', female: 'Female' },
    ageLabel: 'Age',
    agePlaceholder: 'e.g. 25',
    bodyTitle: 'Your body and your week',
    bodySubtitle: 'These set how much you burn.',
    heightLabel: 'Height (cm)',
    heightPlaceholder: 'e.g. 170',
    weightLabel: 'Weight (kg)',
    weightPlaceholder: 'e.g. 65',
    activityTitle: 'Activity level',
    activities: {
      sedentary: { label: 'Sedentary', description: 'Little to no exercise' },
      light: { label: 'Lightly active', description: 'Exercise 1–3 days a week' },
      moderate: { label: 'Moderately active', description: 'Exercise 3–5 days a week' },
      heavy: { label: 'Very active', description: 'Exercise 6–7 days a week' },
    } as Record<string, { label: string; description: string }>,
    targetsTitle: 'Your daily target',
    saveFailed: 'Could not save your targets. Please try again.',
    perDay: 'kcal a day',
    protein: 'Protein',
    carbs: 'Carbs',
    fat: 'Fat',
    back: 'Back',
    next: 'Next',
    saving: 'Saving…',
    saveUpdate: 'Save targets',
    startJourney: 'Start',
  },

  /** The goal behind the daily targets (`lib/metrics/daily-targets.ts`). */
  goals: {
    label: 'Weight goal',
    notSet: 'Weight goal (not set)',
    ask: 'What would you like to do?',
    options: {
      lose: { label: 'Lose weight', short: 'Lose', description: 'Eat a little less than you burn' },
      maintain: { label: 'Keep my weight', short: 'Keep', description: 'Eat about what you burn' },
      gain: { label: 'Gain weight', short: 'Gain', description: 'Eat a little more than you burn' },
    },
    health:
      'Pregnant, breastfeeding, or managing a health condition or eating disorder? Choose to keep your weight, and ask your doctor or dietitian for your numbers.',
    /** Why someone is not offered a deficit. */
    noDeficit: {
      under18:
        "We don't set weight-loss targets for people under 18. A doctor or dietitian can help.",
      lowWeight:
        "At your height and weight we don't suggest eating less. A doctor or dietitian can help.",
    },
    /** How the calories came about. */
    how: ({
      goal,
      basis,
      maintenance,
      calories,
    }: Pick<DailyTargets, 'goal' | 'basis' | 'maintenance' | 'calories'>) => {
      const needs = `your estimated maintenance of ${kcal(maintenance)}`
      const side = goal === 'gain' ? 'above' : 'below'
      const rule = TARGET_RULES[goal === 'gain' ? 'gain' : 'lose']
      switch (basis) {
        case 'maintenance':
          return goal ? `About ${needs}.` : `No goal is set, so this is about ${needs}.`
        case 'percent':
          return `About ${rule.percent}% ${side} ${needs}.`
        case 'cap':
          return `About ${rule.maxKcal} kcal ${side} ${needs}. We suggest no more than that.`
        case 'floor':
          return `We stopped at ${kcal(calories)} kcal, ${kcal(maintenance - calories)} below ${needs}. Below that it is hard to get enough nutrients without professional help.`
        case 'floorAboveMaintenance':
          return `Your estimated needs are already low (${kcal(maintenance)} kcal), so we suggest keeping your calories steady. More activity or a dietitian can help.`
        case 'under18':
        case 'lowWeight':
          return `This target keeps your weight steady, at about ${needs}.`
      }
    },
    /** Details for which the formula gives less than can be saved. */
    noSuggestion:
      "We can't suggest a daily target for these details. A doctor or dietitian can help you find the right numbers.",
    typeOwn: 'If you have your numbers, type them here. You can change them any time.',
    /** Settings, before there can be a suggestion or a save. */
    chooseFirst: 'Choose your sex and activity level first.',
    exercise: "Exercise is already included, so workouts don't add calories.",
    estimate: 'This is an estimate, not medical advice. Adjust it any time.',
    offer: {
      title: 'Daily targets',
      hint: 'Your new details give a new suggestion.',
      keep: 'Keep mine',
      update: 'Update',
      now: (value: string) => `now ${value}`,
      saved: 'Settings and targets saved',
    },
    custom: 'Custom',
    customHint: 'You typed these numbers yourself.',
    useSuggested: 'Use suggested',
    /** A typed target below what the app would suggest to anyone. */
    belowFloor: (floor: number) =>
      `This is below ${kcal(floor)} kcal. Only go this low with a doctor or dietitian.`,
    /** Under targets typed by hand, when the two clearly do not fit. */
    macrosAddUp: (calories: number) => `These macros add up to ${kcal(calories)} kcal.`,
    saveAnyway: 'Save anyway',
    adjust: 'Adjust',
    undoAdjust: 'Back to suggested',
    tip: {
      get: 'Get a tip from AI',
      loading: 'Writing a tip…',
      failed: 'No tip right now.',
    },
  },

  coachSafety: {
    notMedicalAdvice: 'General guidance, not medical advice.',
    tooLong: (length: number, max: number) =>
      `Too long: ${length.toLocaleString('en-US')} of ${max.toLocaleString('en-US')} characters.`,
  },

  aiChat: {
    coach: 'AI Coach',
    switchSession: (title: string) => `Switch conversation: ${title}`,
    conversations: 'Conversations',
    conversationsHint: 'Pick a conversation to open it.',
    untitled: 'Untitled conversation',
    newSession: 'New conversation',
    loading: 'Loading conversations…',
    clearSession: 'Clear this conversation',
    closeChat: 'Close chat',
    confirmClear: 'Clear all messages in this conversation?',
    welcome: 'What do you want to know?',
    thinking: 'Thinking…',
    cleared: 'This conversation has been cleared. What would you like to ask next?',
    loadFailed: 'Could not load this conversation.',
    clearFailed: 'Could not clear this conversation',
    streamError: 'Something went wrong. Please ask again.',
    busy: 'The coach is busy right now. Please ask again in a minute.',
    interrupted: 'The answer was cut off. Please ask again.',
    /** The question did not get an answer of any kind. */
    noConnection: 'Could not reach the coach. Check your connection and ask again.',
    timeout: 'The coach took too long to answer. Please ask again.',
    stopped: 'You stopped this answer.',
    /** What the coach is doing before the first word. */
    step: {
      planning: 'Reading your question…',
      searching: 'Searching the research…',
      writing: 'Writing the answer…',
    },
    researchUnavailable: 'The research could not be searched for this answer.',
    citations: 'Related research',
    opensInNewTab: '(opens in a new tab)',
    /** Research gets no label: the list only says what is related, not what is proven. */
    modeLabel: {
      knowledge: 'General answer',
      personal: 'From your log',
      hybrid: 'From your log',
      direct: 'General answer',
    } as Record<string, string>,
    feedback: {
      helpful: 'Helpful',
      notHelpful: 'Not helpful',
      thanks: 'Thanks for the feedback',
    },
    /** Questions the coach answers from the user's own numbers. Today shows the first two. */
    suggested: [
      'How did my last 7 days go?',
      'Are my lifts going up?',
      'Am I getting enough protein?',
      'How many calories should I eat?',
    ],
    home: {
      title: 'Ask the coach',
    },
    inputPlaceholder: 'Ask a fitness question',
    followUpPlaceholder: 'Ask a follow-up',
    send: 'Send',
    stop: 'Stop',
  },
}

export type Dictionary = typeof en
