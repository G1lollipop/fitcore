# A minute with FitCore

Open the [live app](https://fitcore-web-eight.vercel.app/) signed out and choose **Try the demo, no sign-up**. You get a private guest account with three weeks of [sample data](../web/lib/demo/guest-demo-data.ts).

## What to try

Each of the first four uses one of your five AI actions. Live answers vary.

1. **Type a log.** On Today, enter "two eggs and toast, then a 20 minute run". Food and workout appear as separate entries. The yellow mark means that nobody has checked the estimate.
2. **Photograph a meal.** Tap the camera. The meal gets its own page: say how much you ate, take out a food, or tap **Tell the AI** to correct it (a correction is another AI action).
3. **Change the plan.** Tap **Change plan** and write "add 2.5 kg to bench and swap pushdowns for dips". You see what changes, and what was not done and why. Nothing is stored before **Apply plan**, and you can undo it.
4. **Ask the coach** "How much protein do I need to build muscle?" The answer lists its sources, and each opens the paper. The coach reads your log and cannot change it.
5. **Without AI:** start the workout, tap a frequent food, or open Trends in Record.

"Remind me to run tomorrow" is worth an action too: the intended result is "Nothing to log", with nothing saved.

## Limits

- Five AI actions for each guest, and 100 for all guests together in 24 hours. When they are used up, everything that needs no AI still works.
- Guest accounts are deleted after three days. Use fictional entries.

## Pictures in the README

Taken on December 24, 2026 from the real app, started from the demo button, with a temporary local database. The AI replies were fixed examples written for the pictures, not model output. The coach's sources were found by the app's own search over the shipped index; its query vector was a stored one. The meal photo is by [Daderot on Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Salmon,_tomato,_mashed_potato,_broccoli,_mushrooms,_and_corn_-_Massachusetts.jpg) (CC0).

An [older offline walkthrough](https://fitcore-web-eight.vercel.app/quick-log-demo.html) still shows the design and the Qwen step from before December 2026.
