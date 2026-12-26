# A minute with FitCore

Open the [live app](https://fitcore-web-eight.vercel.app/) signed out and choose **Try the demo, no sign-up**. You get a private guest account with three weeks of [sample data](../web/lib/demo/guest-demo-data.ts).

## What to try

Each of the first four uses one of your five AI actions. Live answers vary.

1. **Type a log.** On Today, enter "two eggs and toast, then a 20 minute run". Food and workout appear as separate entries. The yellow mark means that nobody has checked the estimate.
2. **Photograph a meal.** Tap the camera. The meal gets its own page: say how much you ate, take out a food, or tap **Tell the AI** to correct it (a correction is another AI action).
3. **Change the plan.** Tap **Change plan** and write "add 2.5 kg to bench and swap pushdowns for dips". You see what changes, and what was not done and why. Nothing is stored before **Apply plan**, and you can undo it.
4. **Ask the coach** "How much protein do I need to build muscle?" Under **Related research** are the papers that the answer used, and each opens the paper. The coach reads your log and cannot change it.
5. **Without AI:** start the workout, tap a frequent food, or open Trends in Record.

"Remind me to run tomorrow" is worth an action too: the intended result is "Nothing to log", with nothing saved.

## Limits

- Five AI actions for each guest, and 100 for all guests together in 24 hours. When they are used up, everything that needs no AI still works.
- Guest accounts are deleted after three days. Use fictional entries.

## Pictures in the README

The [README pictures](../README.md) and the clip were recorded on December 26, 2026 from the real app, started from the demo button, with a temporary local database and the clock set to Monday, December 21. The AI replies were fixed examples written for the pictures, not model output, and came after short fixed waits. The grey circles in the clip mark taps and are not part of the app. The coach's sources were found by the app's own search over the shipped index; its query vector was the stored one of a passage on protein. The meal photo is by [Daderot on Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Salmon,_tomato,_mashed_potato,_broccoli,_mushrooms,_and_corn_-_Massachusetts.jpg) (CC0).
