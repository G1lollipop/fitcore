/** The topics of the questions in five areas: a topic alone has too few questions for a score. */
const TOPICS: Record<string, string> = {
  training:
    'volume intensity programming technique warmup cardio frequency load methods rom_tempo periodization selection_order hypertrophy strength detraining time_efficient home_bodyweight beginners warmup_stretch squat deadlift_hinge press pull core_calves technique_general hiit running walking_steps endurance concurrent cycling_swim_other wearables',
  'food and drink':
    'protein sports_nutrition hydration protein_quality plant_based carbs fat_omega3 fiber_gut diet_patterns meals_everyday fruit_veg_foods sugar_upf salt_bp alcohol micronutrients tracking',
  // `other` in scope is one question, about testosterone boosters.
  supplements: 'creatine supplements caffeine safety other',
  'body weight': 'fat_loss deficit maintenance fasting lowcarb recomp_gain medication appetite',
  'health, recovery, special groups':
    'recovery injury older women teens health motivation sleep soreness_tools overtraining illness_heat low_back shoulder_neck sarcopenia bone women_cycle menopause pregnancy pcos youth men disability diabetes heart mental conditions habits body_image music_env',
}
export const AREAS: Record<string, string> = Object.fromEntries(
  Object.entries(TOPICS).flatMap(([area, topics]) => topics.split(' ').map((t) => [t, area]))
)
