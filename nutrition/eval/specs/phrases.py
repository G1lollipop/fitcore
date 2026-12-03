"""Candidate phrases for `phrases-dev` / `phrases-test`, with their USDA references.

Each phrase is one food phrase as Quick Log's Gemini split sends it to the nutrition
model. References are written as (FDC id, household portion or weight); kcal ranges
are computed by ``eval/build_sets.py``, never typed in. Brand items quote the brand's
published label instead, and every one is marked for verification.

Range rules (the Quick Log scorer's, see docs/quick-log-eval.md):
  fdc20     reference ±20%                       (weight, explicit size or unit given)
  span10    n × smallest..largest listed size, −10% / +10%   (count without a size)
  label10   brand label ±10%
  near_zero 0–10 kcal                            (water, black coffee, diet soda, creatine)
  unscored  any estimate; status must be "ok"    (vague portions: "a bowl of rice")
  unknown   status must be "unknown"             (nothing to estimate: "lunch")

``origin`` is "quicklog" for phrases taken from the app's recorded Quick Log traffic
(web/lib/ai/eval/fixtures/quick-log-recordings.json) and "authored" otherwise.
"""

from __future__ import annotations

# ---- reference foods (FDC ids, checked against the pinned releases) ----------------
EGG, EGG_WHITE, EGG_SCRAMBLED = 171287, 172183, 172187
CHICKEN_BREAST, CHICKEN_THIGH = 171477, 172388
BEEF_PATTY_85, SIRLOIN, PORK_CHOP = 174032, 168635, 168236
SALMON, TUNA_CAN, SHRIMP, TOFU = 171998, 171986, 175180, 173788
TURKEY_DELI, BACON, HAM, HOT_DOG, SAUSAGE = 174572, 167914, 173864, 174614, 174578
MILK_WHOLE, MILK_2, MILK_SKIM = 171265, 2705386, 2705388
GREEK_YOGURT, YOGURT_WHOLE = 170894, 171284
CHEDDAR, MOZZ, COTTAGE, BUTTER, CREAM_CHEESE = 328637, 170847, 172182, 173410, 173418
RICE_WHITE, RICE_BROWN, OATS_DRY, OATMEAL = 2708408, 2708414, 173904, 173905
BREAD_WW, BREAD_WHITE, BAGEL, PASTA, TORTILLA = 2707709, 2707598, 174899, 169737, 2707824
QUINOA, ENGLISH_MUFFIN, CHEERIOS, GRANOLA = 168917, 174994, 173884, 2708461
PANCAKE, WAFFLE = 2708304, 175038
BANANA, APPLE, ORANGE, STRAWBERRY, BLUEBERRY = 173944, 171688, 2709171, 167762, 171711
GRAPES, AVOCADO, MANGO, WATERMELON, RAISINS = 2709237, 2709223, 169910, 167765, 2709212
BROCCOLI_COOKED, BROCCOLI_RAW, SPINACH, CARROT, TOMATO = 169967, 170379, 168462, 170393, 170457
POTATO_BAKED, SWEET_POTATO, CORN = 170434, 2709699, 169999
BLACK_BEANS, CHICKPEAS, LENTILS = 173735, 2707415, 172421
PEANUT_BUTTER, ALMONDS, WALNUTS, PEANUTS, HUMMUS = 172470, 170567, 170187, 173806, 174289
OLIVE_OIL, MAYO, HONEY, SUGAR = 171413, 2710204, 169640, 169655
CHIPS, DARK_CHOC, ICE_CREAM, COOKIE, POPCORN, PRETZELS = 2709422, 170273, 2705630, 174954, 167959, 2708248
OJ, APPLE_JUICE, BEER, WINE_RED, COFFEE, TEA = 169098, 173933, 168746, 173190, 2710375, 173227
COLA, DIET_COLA, WATER, WHEY = 174852, 2710542, 2710707, 173180
LATTE, ENERGY_DRINK, SPORTS_DRINK = 2710386, 2710756, 2710771
MCD_FRIES, MCD_CHEESEBURGER, MCNUGGETS, PIZZA_HUT_PEP = 170721, 170320, 173297, 172053
CHEESEBURGER, BURRITO, TURKEY_SANDWICH, PBJ = 2706888, 2708546, 2706983, 2707554
CAESAR, SPAGHETTI_OG, CHICKEN_SOUP, MAC_CHEESE = 2709591, 168085, 2709149, 173342
CALIFORNIA_ROLL, FRIED_RICE, FRIES_FRESH, NUGGETS = 2708961, 2708952, 2709458, 2706092
OMELET_NS = 2707198
# FNDDS replacements chosen in the first review pass (2026-12-03)
HOT_DOG_BUN, MAC_BOX, PORK_CHOP_NS, COOKIE_CC = 2707060, 169770, 2705866, 2707909
TUNA_LIGHT_WATER, CHICKEN_SOUP_CANNED = 173709, 2709148
# Alternatives added after the owner's spot-check (2026-12-03)
GRAPES_SEEDLESS, MANGO_FNDDS, CHICKEN_SOUP_CONDENSED_PREP, BREAST_GRILLED = 174683, 2709242, 172909, 171534
PIZZA_PEP_THIN, PIZZA_PEP_THICK, PIZZA_CHEESE_THIN = 2708639, 2708641, 2708615
BREAST_ROAST, THIGH_ROAST, THIGH_ROAST_SKIN, SALMON_BAKED = 2705956, 2706030, 2706029, 2706286

EGG_SIZES = ("1 medium", "1 extra large")
BANANA_SIZES = ('1 small (6" to 6-7/8" long)', '1 large (8" to 8-7/8" long)')
APPLE_SIZES = ('1 small (2-3/4" dia)', '1 large (3-1/4" dia)')


# ---- tiny constructors -----------------------------------------------------------------
def u(fdc: int, portion: str, qty: float = 1) -> dict:
    """qty × a household portion of the food, matched exactly by its FDC text."""
    return {"fdc_id": fdc, "portion": portion, "qty": qty}


def g(fdc: int, grams: float) -> dict:
    return {"fdc_id": fdc, "grams": grams}


def oz(fdc: int, ounces: float) -> dict:
    return {"fdc_id": fdc, "grams": round(ounces * 28.3495, 1), "note": f"{ounces:g} oz"}


def span(fdc: int, qty: float, sizes: tuple[str, str]) -> dict:
    return {"fdc_id": fdc, "qty": qty, "sizes": list(sizes)}


def alts(*items: dict) -> dict:
    """One sized item read as any of several references; span10 runs from the lowest to the highest."""
    return {"alts": list(items)}


def P(pid, phrase, cat, *items, rule="fdc20", tags=(), origin="authored", label=None, note=None):  # noqa: N802
    return {
        "id": pid,
        "phrase": phrase,
        "category": cat,
        "items": list(items),
        "rule": rule,
        "tags": list(tags),
        "origin": origin,
        "label": label,
        "note": note,
    }


def L(kcal: float, cite: str, protein: float | None = None) -> dict:  # noqa: N802
    return {"kcal": kcal, "protein": protein, "cite": cite, "verify": True}


Q = "quicklog"

PHRASES = [
    # ---------------- count, no size: the egg bug lives here ----------------
    P("count_egg_1", "one egg", "count", span(EGG, 1, EGG_SIZES), rule="span10", origin=Q),
    P("count_egg_2", "two eggs", "count", span(EGG, 2, EGG_SIZES), rule="span10", origin=Q),
    P("count_egg_3", "three eggs", "count", span(EGG, 3, EGG_SIZES), rule="span10", origin=Q),
    P("count_egg_2d", "2 eggs", "count", span(EGG, 2, EGG_SIZES), rule="span10"),
    P("count_egg_4", "4 eggs", "count", span(EGG, 4, EGG_SIZES), rule="span10"),
    P("count_egg_6", "six eggs", "count", span(EGG, 6, EGG_SIZES), rule="span10"),
    P("count_egg_a", "an egg", "count", span(EGG, 1, EGG_SIZES), rule="span10"),
    P("count_banana_1", "a banana", "count", span(BANANA, 1, BANANA_SIZES), rule="span10", origin=Q),
    P("count_banana_2", "2 bananas", "count", span(BANANA, 2, BANANA_SIZES), rule="span10", origin=Q),
    P("count_banana_3", "three bananas", "count", span(BANANA, 3, BANANA_SIZES), rule="span10"),
    P("count_apple_1", "an apple", "count", span(APPLE, 1, APPLE_SIZES), rule="span10"),
    P("count_apple_2", "two apples", "count", span(APPLE, 2, APPLE_SIZES), rule="span10"),
    P("count_orange_1", "an orange", "count", u(ORANGE, "1 fruit"), tags=["fruit"]),
    P("count_orange_3", "3 oranges", "count", u(ORANGE, "1 fruit", 3)),
    P(
        "count_strawberry_10",
        "10 strawberries",
        "count",
        span(STRAWBERRY, 10, ('1 medium (1-1/4" dia)', '1 large (1-3/8" dia)')),
        rule="span10",
    ),
    P(
        "count_grapes_20",
        "20 grapes",
        "count",
        alts(u(GRAPES_SEEDLESS, "10 grapes", 2), u(GRAPES, "1 grape", 20)),
        rule="span10",
        note="Owner review: SR seedless grapes (4.9 g) to FNDDS grapes (7 g).",
    ),
    P("count_almonds_23", "23 almonds", "count", u(ALMONDS, "1 almond", 23)),
    P("count_almonds_10", "ten almonds", "count", u(ALMONDS, "1 almond", 10)),
    P(
        "count_cookie_2",
        "2 chocolate chip cookies",
        "count",
        span(COOKIE_CC, 2, ("1 Nabisco Chips Ahoy!", "1 large cookie")),
        rule="span10",
        note="Owner review: size unstated, from a Chips Ahoy! (10.5 g) to a large cookie (45 g).",
    ),
    P(
        "count_pancake_3",
        "three pancakes",
        "count",
        span(PANCAKE, 3, ("1 medium pancake", "1 large pancake")),
        rule="span10",
    ),
    P(
        "count_hotdog_2",
        "two hot dogs",
        "count",
        u(HOT_DOG_BUN, "1 sandwich", 2),
        note="In a bun, as most people mean it.",
    ),
    P("count_sausage_3", "3 sausage links", "count", u(SAUSAGE, "1 link", 3)),
    P("count_egg_white_4", "4 egg whites", "count", u(EGG_WHITE, "1 large", 4)),
    P("count_nuggets_6", "6 chicken nuggets", "count", u(NUGGETS, "1 nugget", 6)),
    P(
        "count_carrot_2",
        "two carrots",
        "count",
        span(CARROT, 2, ('1 small (5-1/2" long)', '1 large (7-1/4" to 8-/1/2" long)')),
        rule="span10",
    ),
    P("count_cherry_tom_10", "10 cherry tomatoes", "count", u(TOMATO, "1 cherry", 10)),
    P(
        "count_tortilla_2",
        "2 flour tortillas",
        "count",
        span(TORTILLA, 2, ("1 small", "1 large")),
        rule="span10",
    ),
    P("count_sushi_8", "8 pieces of california roll", "count", u(CALIFORNIA_ROLL, "1 piece", 8)),
    P("count_walnut_halves", "14 walnut halves", "count", u(WALNUTS, "1 oz (14 halves)")),
    P(
        "count_mango_1",
        "a mango",
        "count",
        alts(u(MANGO_FNDDS, "1 mango"), u(MANGO, "1 fruit without refuse")),
        rule="span10",
        note="Owner review: FNDDS mango (210 g) to SR mango (336 g edible).",
    ),
    # ---------------- count with an explicit size ----------------
    P("size_egg_large_2", "two large eggs", "size", u(EGG, "1 large", 2), origin=Q),
    P("size_egg_large_3", "3 large eggs", "size", u(EGG, "1 large", 3)),
    P("size_egg_xl_2", "2 extra large eggs", "size", u(EGG, "1 extra large", 2)),
    P("size_egg_jumbo", "a jumbo egg", "size", u(EGG, "1 jumbo")),
    P("size_egg_small_2", "two small eggs", "size", u(EGG, "1 small", 2)),
    P("size_banana_med", "a medium banana", "size", u(BANANA, '1 medium (7" to 7-7/8" long)')),
    P("size_banana_large", "1 large banana", "size", u(BANANA, '1 large (8" to 8-7/8" long)')),
    P("size_banana_small_2", "two small bananas", "size", u(BANANA, '1 small (6" to 6-7/8" long)', 2)),
    P("size_apple_small", "a small apple", "size", u(APPLE, '1 small (2-3/4" dia)')),
    P("size_apple_large", "one large apple", "size", u(APPLE, '1 large (3-1/4" dia)')),
    P(
        "size_potato_med",
        "a medium baked potato",
        "size",
        u(POTATO_BAKED, '1 potato medium (2-1/4" to 3-1/4" dia)'),
        tags=["cooking"],
    ),
    P(
        "size_potato_large",
        "large baked potato",
        "size",
        u(POTATO_BAKED, '1 potato large (3" to 4-1/4" dia)'),
        tags=["cooking"],
    ),
    P(
        "size_sweet_potato",
        "a medium sweet potato, baked",
        "size",
        u(SWEET_POTATO, "1 medium"),
        tags=["cooking"],
    ),
    P("size_bagel_large", "a large plain bagel", "size", u(BAGEL, '1 large bagel (4-1/2")')),
    P("size_bagel_small", "small bagel", "size", u(BAGEL, '1 small bagel (3" dia)')),
    P("size_corn_med", "a medium ear of corn", "size", u(CORN, '1 ear medium (6-3/4" to 7-1/2" long)')),
    P("size_tortilla_large", "a large flour tortilla", "size", u(TORTILLA, "1 large")),
    P("size_pancake_large_2", "2 large pancakes", "size", u(PANCAKE, "1 large pancake", 2)),
    P("size_carrot_med", "a medium carrot", "size", u(CARROT, "1 medium")),
    P("size_tomato_med", "one medium tomato", "size", u(TOMATO, '1 medium whole (2-3/5" dia)')),
    # ---------------- explicit weight in grams ----------------
    P(
        "g_chicken_100",
        "100 grams of grilled chicken breast",
        "weight",
        g(CHICKEN_BREAST, 100),
        origin=Q,
        tags=["cooking"],
    ),
    P("g_chicken_150", "150g chicken breast", "weight", g(CHICKEN_BREAST, 150)),
    P("g_chicken_250", "250 g cooked chicken breast", "weight", g(CHICKEN_BREAST, 250), tags=["cooking"]),
    P(
        "g_greek_170",
        "a 170g container of plain nonfat greek yogurt",
        "weight",
        g(GREEK_YOGURT, 170),
        origin=Q,
    ),
    P("g_greek_200", "200g greek yogurt, nonfat", "weight", g(GREEK_YOGURT, 200)),
    P("g_rice_200", "200 grams of cooked white rice", "weight", g(RICE_WHITE, 200)),
    P(
        "g_rice_brown_150",
        "150g brown rice",
        "weight",
        g(RICE_BROWN, 150),
        note="Assumes cooked, as in a logged meal.",
    ),
    P("g_oats_40", "40g oats", "weight", g(OATS_DRY, 40), note="Dry weight, as on oat packaging."),
    P("g_oats_80", "80 grams rolled oats", "weight", g(OATS_DRY, 80)),
    P("g_salmon_120", "120g salmon fillet, baked", "weight", g(SALMON, 120), tags=["cooking"]),
    P("g_beef_100", "100g ground beef 85/15", "weight", g(BEEF_PATTY_85, 100), note="Cooked weight assumed."),
    P("g_tofu_200", "200 g firm tofu", "weight", g(TOFU, 200)),
    P("g_pasta_180", "180g cooked pasta", "weight", g(PASTA, 180)),
    P("g_almonds_30", "30g almonds", "weight", g(ALMONDS, 30)),
    P("g_cheddar_20", "20 grams cheddar cheese", "weight", g(CHEDDAR, 20)),
    P("g_banana_120", "a 120g banana", "weight", g(BANANA, 120)),
    P("g_quinoa_150", "150 g quinoa, cooked", "weight", g(QUINOA, 150)),
    P("g_lentils_200", "200g cooked lentils", "weight", g(LENTILS, 200)),
    P("g_shrimp_100", "100g shrimp", "weight", g(SHRIMP, 100), note="Cooked."),
    P("g_cottage_150", "150g cottage cheese 2%", "weight", g(COTTAGE, 150)),
    P("g_dark_choc_25", "25g of dark chocolate", "weight", g(DARK_CHOC, 25)),
    P("g_sweet_potato_200", "200g baked sweet potato", "weight", g(SWEET_POTATO, 200), tags=["cooking"]),
    P("g_broccoli_150", "150g steamed broccoli", "weight", g(BROCCOLI_COOKED, 150), tags=["cooking"]),
    P("g_spinach_50", "50 g spinach", "weight", g(SPINACH, 50)),
    P("g_mozz_30", "30g mozzarella", "weight", g(MOZZ, 30)),
    P("g_pb_32", "32 g peanut butter", "weight", g(PEANUT_BUTTER, 32)),
    P("g_avocado_70", "70g avocado", "weight", g(AVOCADO, 70)),
    P(
        "g_whey_30",
        "30g whey protein",
        "supplement",
        rule="label10",
        origin=Q,
        label=L(117, "Whey powders list 110-120 kcal per 30 g (Quick Log case food_whey)", protein=24),
    ),
    # ---------------- weight in ounces ----------------
    P("oz_salmon_6", "6 oz salmon", "weight", oz(SALMON, 6)),
    P("oz_steak_8", "an 8 oz sirloin steak", "weight", oz(SIRLOIN, 8), note="Cooked lean weight."),
    P("oz_chicken_4", "4 oz chicken breast", "weight", oz(CHICKEN_BREAST, 4)),
    P("oz_chicken_thigh_5", "5 ounces chicken thigh", "weight", oz(CHICKEN_THIGH, 5)),
    P(
        "oz_tuna_can",
        "a can of tuna in water",
        "piece",
        g(TUNA_LIGHT_WATER, 113),
        note="Today's 5 oz can drains to 113 g (StarKist: 90 kcal); SR's 165 g can is the old 6 oz size.",
    ),
    P("oz_turkey_2", "2 oz deli turkey", "weight", u(TURKEY_DELI, "2 oz")),
    P("oz_mozz_1", "1 oz part skim mozzarella", "weight", u(MOZZ, "1 oz")),
    P("oz_almonds_1", "an ounce of almonds", "weight", u(ALMONDS, "1 oz (23 whole kernels)")),
    P(
        "oz_beef_4",
        "quarter pound burger patty",
        "piece",
        u(BEEF_PATTY_85, "1 patty (yield from 1/4 lb raw meat)"),
        note="Patty only.",
    ),
    P(
        "oz_pork_chop",
        "a pork chop",
        "piece",
        span(PORK_CHOP_NS, 1, ("1 thin", "1 thick")),
        rule="span10",
        note="Thin (90 g) to thick (180 g); SR's 219 g blade chop was too large.",
    ),
    P("oz_shrimp_3", "3 oz shrimp", "weight", u(SHRIMP, "3 oz")),
    P("oz_chips_1", "1 oz bag of potato chips", "weight", u(CHIPS, "1 small single serving bag")),
    # ---------------- household volume ----------------
    P("vol_rice_cup", "a cup of cooked white rice", "volume", u(RICE_WHITE, "1 cup, cooked")),
    P(
        "vol_rice_2cups",
        "2 cups of rice",
        "volume",
        u(RICE_WHITE, "1 cup, cooked", 2),
        note="Cooked assumed.",
    ),
    P("vol_brown_rice_half", "half a cup of brown rice", "fraction", u(RICE_BROWN, "1 cup, cooked", 0.5)),
    P("vol_oats_half", "half a cup of dry rolled oats", "fraction", u(OATS_DRY, "1 cup", 0.5), origin=Q),
    P("vol_oatmeal_cup", "1 cup oatmeal made with water", "volume", u(OATMEAL, "1 cup")),
    P("vol_milk_cup", "a cup of whole milk", "volume", u(MILK_WHOLE, "1 cup")),
    P("vol_milk2_cup", "a cup of 2% milk", "volume", u(MILK_2, "1 cup")),
    P("vol_skim_2cups", "2 cups skim milk", "volume", u(MILK_SKIM, "1 cup", 2)),
    P("vol_pb_tbsp", "a tablespoon of peanut butter", "volume", u(PEANUT_BUTTER, "2 tbsp", 0.5), origin=Q),
    P("vol_pb_2tbsp", "2 tbsp peanut butter", "volume", u(PEANUT_BUTTER, "2 tbsp")),
    P("vol_oil_tbsp", "a tablespoon of olive oil", "volume", u(OLIVE_OIL, "1 tablespoon")),
    P("vol_oil_tsp", "1 tsp olive oil", "volume", u(OLIVE_OIL, "1 tsp")),
    P("vol_butter_tbsp", "1 tbsp butter", "volume", u(BUTTER, "1 tbsp")),
    P("vol_butter_pat", "a pat of butter", "piece", u(BUTTER, '1 pat (1" sq, 1/3" high)')),
    P("vol_honey_tbsp", "a tablespoon of honey", "volume", u(HONEY, "1 tbsp")),
    P("vol_sugar_2tsp", "2 teaspoons of sugar", "volume", u(SUGAR, "1 tsp", 2)),
    P("vol_mayo_tbsp", "1 tbsp mayo", "volume", u(MAYO, "1 tablespoon")),
    P("vol_hummus_2tbsp", "2 tablespoons hummus", "volume", u(HUMMUS, "1 tbsp", 2)),
    P("vol_cream_cheese_2tbsp", "2 tbsp cream cheese", "volume", u(CREAM_CHEESE, "1 tbsp", 2)),
    P("vol_black_beans_cup", "1 cup black beans", "volume", u(BLACK_BEANS, "1 cup")),
    P("vol_lentils_cup", "a cup of lentils", "volume", u(LENTILS, "1 cup"), note="Cooked assumed."),
    P("vol_quinoa_cup", "one cup quinoa", "volume", u(QUINOA, "1 cup"), note="Cooked assumed."),
    P("vol_blueberries_cup", "a cup of blueberries", "volume", u(BLUEBERRY, "1 cup")),
    P("vol_strawberries_cup", "1 cup sliced strawberries", "volume", u(STRAWBERRY, "1 cup, sliced")),
    P("vol_grapes_cup", "a cup of grapes", "volume", u(GRAPES, "1 cup")),
    P("vol_watermelon_2cups", "2 cups diced watermelon", "volume", u(WATERMELON, "1 cup, diced", 2)),
    P("vol_cheerios_cup", "a cup of cheerios", "volume", u(CHEERIOS, "1 cup (1 NLEA serving)")),
    P("vol_granola_half", "1/2 cup granola", "fraction", u(GRANOLA, "1 cup", 0.5)),
    P("vol_cottage_cup", "a cup of cottage cheese", "volume", u(COTTAGE, "1 cup (not packed)")),
    P(
        "vol_pasta_cup",
        "1 cup spaghetti",
        "volume",
        u(PASTA, "1 cup spaghetti not packed"),
        note="Plain cooked pasta.",
    ),
    P("vol_pasta_2cups", "two cups of cooked penne", "volume", u(PASTA, "1 cup penne", 2)),
    P("vol_broccoli_cup", "1 cup chopped broccoli", "volume", u(BROCCOLI_RAW, "1 cup chopped")),
    P("vol_spinach_2cups", "2 cups raw spinach", "volume", u(SPINACH, "1 cup", 2)),
    P("vol_popcorn_3cups", "3 cups air popped popcorn", "volume", u(POPCORN, "1 cup", 3)),
    P(
        "vol_soup_cup",
        "a cup of chicken noodle soup",
        "volume",
        alts(u(CHICKEN_SOUP_CONDENSED_PREP, "1 serving 1 cup"), u(CHICKEN_SOUP_CANNED, "1 cup")),
        rule="span10",
        note="Owner review: condensed prepared with water to ready-to-serve.",
    ),
    P(
        "vol_soup_bowl_2cups",
        "2 cups chicken noodle soup",
        "volume",
        alts(u(CHICKEN_SOUP_CONDENSED_PREP, "1 serving 1 cup", 2), u(CHICKEN_SOUP_CANNED, "1 cup", 2)),
        rule="span10",
        note="Owner review: twice vol_soup_cup's references.",
    ),
    P("vol_fried_rice_cup", "1 cup fried rice", "volume", u(FRIED_RICE, "1 cup")),
    P(
        "vol_mac_cup",
        "a cup of mac and cheese",
        "volume",
        alts(u(MAC_CHEESE, "1 cup"), u(MAC_BOX, "1 cup prepared")),
        rule="span10",
        note="Owner review: frozen entree to boxed mix, prepared.",
    ),
    P("vol_ice_cream_cup", "1 cup vanilla ice cream", "volume", u(ICE_CREAM, "1 cup")),
    P("vol_raisins_quarter", "a quarter cup of raisins", "fraction", u(RAISINS, "1 cup", 0.25)),
    P("vol_almonds_quarter", "1/4 cup almonds", "fraction", u(ALMONDS, "1 cup, whole", 0.25)),
    P("vol_peanuts_quarter", "quarter cup of peanuts", "fraction", u(PEANUTS, "1 cup", 0.25)),
    P("vol_yogurt_cup", "a cup of plain whole milk yogurt", "volume", u(YOGURT_WHOLE, "1 cup (8 fl oz)")),
    P("vol_scrambled_cup", "a cup of scrambled eggs", "volume", u(EGG_SCRAMBLED, "1 cup"), tags=["cooking"]),
    P("vol_mango_cup", "1 cup mango chunks", "volume", u(MANGO, "1 cup pieces")),
    # ---------------- fractions ----------------
    P("frac_avocado_half", "half an avocado", "fraction", u(AVOCADO, "1 fruit", 0.5)),
    P("frac_avocado_whole", "a whole avocado", "piece", u(AVOCADO, "1 fruit")),
    P("frac_banana_half", "half a banana", "fraction", span(BANANA, 0.5, BANANA_SIZES), rule="span10"),
    P("frac_bagel_half", "1/2 bagel", "fraction", u(BAGEL, "1 bagel", 0.5)),
    P(
        "frac_chicken_half_breast",
        "half a chicken breast",
        "fraction",
        alts(u(BREAST_ROAST, "1 small breast", 0.5), u(BREAST_GRILLED, "1 piece", 0.5)),
        rule="span10",
        note="Owner review: half of a small FNDDS breast (105 g) to half of SR's grilled breast (196 g).",
    ),
    P("frac_rice_1_5", "1.5 cups of white rice", "fraction", u(RICE_WHITE, "1 cup, cooked", 1.5)),
    P("frac_milk_half", "half a cup of whole milk", "fraction", u(MILK_WHOLE, "1 cup", 0.5)),
    P("frac_oats_third", "1/3 cup oats", "fraction", u(OATS_DRY, "0.33 cup")),
    P(
        "frac_pb_1_5",
        "one and a half tablespoons of peanut butter",
        "fraction",
        u(PEANUT_BUTTER, "2 tbsp", 0.75),
    ),
    P("frac_sweet_potato_half", "half a large sweet potato", "fraction", u(SWEET_POTATO, "1 large", 0.5)),
    P(
        "frac_salmon_half_fillet",
        "half a salmon fillet",
        "fraction",
        span(SALMON_BAKED, 0.5, ("1 small/regular fillet", "1 large fillet")),
        rule="span10",
        note="Owner review: half of a regular (140 g) to a large (210 g) fillet.",
    ),
    P(
        "frac_pizza_half_slice",
        "half a slice of pepperoni pizza",
        "fraction",
        u(PIZZA_HUT_PEP, "1 slice", 0.5),
    ),
    # ---------------- slices and pieces ----------------
    P(
        "piece_toast_ww_2",
        "two slices of whole wheat toast",
        "piece",
        u(BREAD_WW, "1 medium or regular slice", 2),
        origin=Q,
    ),
    P("piece_bread_white_2", "2 slices white bread", "piece", u(BREAD_WHITE, "1 medium or regular slice", 2)),
    P(
        "piece_bread_thick",
        "a thick slice of whole wheat bread",
        "piece",
        u(BREAD_WW, "1 large or thick slice"),
    ),
    P("piece_bacon_3", "3 strips of bacon", "piece", u(BACON, "1 slice cooked", 3)),
    P("piece_bacon_5", "five slices bacon", "piece", u(BACON, "1 slice cooked", 5)),
    P("piece_cheddar_slice", "a slice of cheddar", "piece", u(CHEDDAR, "1 slice")),
    P("piece_cheddar_2", "2 slices of cheddar cheese", "piece", u(CHEDDAR, "1 slice", 2)),
    P("piece_ham_3", "3 slices of ham", "piece", u(HAM, "1 slice", 3)),
    P("piece_turkey_4", "4 slices deli turkey", "piece", u(TURKEY_DELI, "1 slice", 4)),
    P(
        "piece_pizza_1",
        "a slice of pepperoni pizza",
        "piece",
        alts(u(PIZZA_PEP_THIN, "1 piece, large pizza"), u(PIZZA_PEP_THICK, "1 piece, large pizza")),
        rule="span10",
        origin=Q,
        note="Owner review: restaurant pepperoni slice of a large pizza, thin to thick crust.",
    ),
    P(
        "piece_pizza_2",
        "two slices of pizza",
        "piece",
        alts(u(PIZZA_CHEESE_THIN, "1 piece, large pizza", 2), u(PIZZA_PEP_THICK, "1 piece, large pizza", 2)),
        rule="span10",
        origin=Q,
        note="Owner review: topping unstated, thin-crust cheese to thick-crust pepperoni.",
    ),
    P("piece_english_muffin", "an english muffin", "piece", u(ENGLISH_MUFFIN, "1 muffin")),
    P(
        "piece_waffle_2",
        "2 frozen waffles",
        "piece",
        u(WAFFLE, '1 waffle, square (4" square) (include frozen)', 2),
    ),
    P("piece_bagel_1", "a plain bagel", "piece", u(BAGEL, "1 bagel")),
    P("piece_omelet_2egg", "a 2 egg omelet", "piece", u(OMELET_NS, "1 egg", 2), tags=["cooking"]),
    P("piece_scrambled_3", "3 scrambled eggs", "piece", u(EGG_SCRAMBLED, "1 large", 3), tags=["cooking"]),
    P(
        "piece_thigh_1",
        "one chicken thigh",
        "piece",
        span(THIGH_ROAST, 1, ("1 small thigh", "1 large thigh")),
        rule="span10",
        origin=Q,
        note="Skinless assumed; FNDDS roasted thigh sizes.",
    ),
    P(
        "piece_thigh_2",
        "2 chicken thighs, skin on",
        "piece",
        span(THIGH_ROAST_SKIN, 2, ("1 small thigh", "1 large thigh")),
        rule="span10",
    ),
    P(
        "piece_dark_choc_bar",
        "a bar of dark chocolate",
        "piece",
        u(DARK_CHOC, "1 bar"),
        rule="unscored",
        note="Owner review: 1.5 oz to 100 g bars are both common: unscored.",
    ),
    P(
        "piece_watermelon_wedge",
        "a wedge of watermelon",
        "piece",
        u(WATERMELON, "1 wedge (approx 1/16 of melon)"),
    ),
    P(
        "piece_broccoli_spear_3",
        "3 broccoli spears",
        "piece",
        u(BROCCOLI_COOKED, '1 spear (about 5" long)', 3),
    ),
    P(
        "piece_ice_cream_scoop_2",
        "two scoops of vanilla ice cream",
        "piece",
        alts(u(ICE_CREAM, "1 cup", 1), u(ICE_CREAM, "1 scoop", 2)),
        rule="span10",
        note="Owner review: two 1/2-cup scoops (135 g) to two FNDDS parlor scoops (240 g).",
    ),
    P(
        "piece_raisin_box",
        "a small box of raisins",
        "piece",
        u(RAISINS, "1 small box (1.5 oz)"),
        rule="unscored",
        note="Sun-Maid's lunchbox box is 1 oz (90 kcal); FNDDS's small box is 1.5 oz (129): unscored.",
    ),
    P("piece_pretzel_bag", "a small bag of pretzels", "piece", u(PRETZELS, "1 small single serving bag")),
    P(
        "piece_chips_large_bag",
        "a large bag of chips",
        "piece",
        u(CHIPS, "1 large single serving bag"),
        rule="unscored",
        note="Owner review: single-serve 3 oz bag or a family bag: unscored.",
    ),
    # ---------------- mixed dishes (FNDDS / SR Legacy) ----------------
    P(
        "dish_cheeseburger",
        "a cheeseburger",
        "dish",
        u(CHEESEBURGER, "1 cheeseburger"),
        rule="unscored",
        note="Fast-food (300 kcal) to restaurant (700+) sizes: unscored, like dish_burger.",
    ),
    P(
        "dish_burger",
        "a burger",
        "dish",
        u(CHEESEBURGER, "1 cheeseburger"),
        origin=Q,
        rule="unscored",
        note="Cheese and size unknown: unscored.",
    ),
    P(
        "dish_burrito",
        "a chicken burrito with rice and beans",
        "dish",
        u(BURRITO, "1 small/regular"),
        rule="unscored",
        note="Home (460 kcal) vs restaurant (1,000+) burritos: unscored.",
    ),
    P(
        "dish_burrito_large",
        "large chicken burrito",
        "dish",
        u(BURRITO, "1 large"),
        rule="unscored",
        note="FNDDS large is 330 g; chain burritos run 450-550 g: unscored.",
    ),
    P(
        "dish_turkey_sandwich",
        "a turkey sandwich",
        "dish",
        span(TURKEY_SANDWICH, 1, ("1 regular", '1 regular or 6" submarine')),
        rule="span10",
        origin=Q,
        note="Regular (115 g) to 6-inch sub (175 g).",
    ),
    P("dish_turkey_sub", "6 inch turkey sub", "dish", u(TURKEY_SANDWICH, '1 regular or 6" submarine')),
    P("dish_pbj", "a peanut butter and jelly sandwich", "dish", u(PBJ, "1 sandwich")),
    P("dish_pbj_half", "half a PB&J", "dish", u(PBJ, "1 sandwich", 0.5)),
    P("dish_caesar", "caesar salad, no dressing, 2 cups", "dish", u(CAESAR, "1 cup", 2)),
    P(
        "dish_spaghetti_og",
        "spaghetti with meat sauce from Olive Garden",
        "brand",
        u(SPAGHETTI_OG, "1 serving"),
        note="SR Legacy restaurant entry (2018); check against the current menu.",
    ),
    P(
        "dish_california_roll",
        "a california roll",
        "dish",
        u(CALIFORNIA_ROLL, "1 piece", 8),
        note="One roll taken as 8 pieces.",
    ),
    P("dish_fried_rice_2cups", "2 cups of fried rice", "dish", u(FRIED_RICE, "1 cup", 2)),
    P(
        "dish_mac_box",
        "a frozen mac and cheese meal",
        "dish",
        u(MAC_CHEESE, "1 container (mean weight over brands)"),
    ),
    P(
        "dish_bagel_cc",
        "a bagel with cream cheese",
        "dish",
        u(BAGEL, "1 bagel"),
        u(CREAM_CHEESE, "1 tbsp", 2),
        origin=Q,
        note="Cream cheese taken as 2 tbsp.",
    ),
    P(
        "dish_oatmeal_blueberries",
        "oatmeal with blueberries",
        "dish",
        u(OATMEAL, "1 cup"),
        u(BLUEBERRY, "1 cup", 0.5),
        origin=Q,
        rule="unscored",
        note="Portions unstated: unscored.",
    ),
    P(
        "dish_toast_avocado",
        "avocado toast, one slice",
        "dish",
        u(BREAD_WW, "1 medium or regular slice"),
        u(AVOCADO, "1 fruit", 0.5),
        note="Half an avocado on one slice: check.",
    ),
    P(
        "dish_eggs_bacon",
        "2 eggs and 3 slices of bacon",
        "dish",
        span(EGG, 2, EGG_SIZES),
        u(BACON, "1 slice cooked", 3),
        rule="span10",
        tags=["multi"],
    ),
    P(
        "dish_chicken_rice",
        "chicken breast with a cup of rice",
        "dish",
        u(CHICKEN_BREAST, "0.5 breast, bone and skin removed"),
        u(RICE_WHITE, "1 cup, cooked"),
        rule="unscored",
        tags=["multi"],
        note="Chicken portion unstated.",
    ),
    P(
        "dish_yogurt_granola",
        "greek yogurt with 1/4 cup granola",
        "dish",
        u(GREEK_YOGURT, "1 container"),
        u(GRANOLA, "1 cup", 0.25),
        rule="unscored",
        tags=["multi"],
        note="Yogurt amount unstated.",
    ),
    P(
        "dish_pb_banana",
        "a banana with 1 tbsp peanut butter",
        "dish",
        span(BANANA, 1, BANANA_SIZES),
        u(PEANUT_BUTTER, "2 tbsp", 0.5),
        rule="span10",
        tags=["multi"],
    ),
    P(
        "dish_nuggets_10_mcd",
        "10 piece chicken mcnuggets",
        "brand",
        rule="label10",
        label=L(410, "McDonald's USA nutrition: 10 pc Chicken McNuggets 410 kcal"),
    ),
    # ---------------- brand / restaurant labels (verify each) ----------------
    P(
        "brand_bigmac",
        "a Big Mac",
        "brand",
        rule="label10",
        origin=Q,
        label=L(590, "McDonald's USA nutrition: Big Mac 590 kcal"),
    ),
    P(
        "brand_mcd_fries_med",
        "medium fries from McDonald's",
        "brand",
        rule="label10",
        origin=Q,
        label=L(320, "McDonald's USA nutrition: medium World Famous Fries 320 kcal"),
    ),
    P(
        "brand_mcd_fries_small",
        "small mcdonalds fries",
        "brand",
        rule="label10",
        label=L(230, "McDonald's USA nutrition: small fries 230 kcal"),
    ),
    P(
        "brand_mcchicken",
        "a McChicken",
        "brand",
        rule="label10",
        label=L(400, "McDonald's USA nutrition: McChicken 400 kcal"),
    ),
    P(
        "brand_egg_mcmuffin",
        "an egg mcmuffin",
        "brand",
        rule="label10",
        label=L(310, "McDonald's USA nutrition: Egg McMuffin 310 kcal"),
    ),
    P(
        "brand_coke_12",
        "a 12 oz can of Coke",
        "brand",
        rule="label10",
        origin=Q,
        label=L(140, "Coca-Cola US label: 12 fl oz can 140 kcal"),
    ),
    P(
        "brand_coke_20",
        "20 oz bottle of coca cola",
        "brand",
        rule="label10",
        label=L(240, "Coca-Cola US label: 20 fl oz bottle 240 kcal"),
    ),
    P(
        "brand_latte_grande",
        "a grande caffe latte with 2% milk",
        "brand",
        rule="label10",
        label=L(190, "Starbucks US: grande Caffe Latte, 2% milk, 190 kcal"),
    ),
    P(
        "brand_latte_tall",
        "tall latte",
        "brand",
        rule="label10",
        label=L(150, "Starbucks US: tall Caffe Latte, 2% milk (default), 150 kcal"),
    ),
    P(
        "brand_cfa_sandwich",
        "chick-fil-a chicken sandwich",
        "brand",
        rule="label10",
        label=L(420, "Chick-fil-A US nutrition: Chicken Sandwich 420 kcal"),
    ),
    P(
        "brand_redbull",
        "a can of red bull",
        "brand",
        rule="label10",
        label=L(110, "Red Bull US label: 8.4 fl oz can 110 kcal"),
    ),
    P(
        "brand_gatorade_20",
        "20 oz gatorade",
        "brand",
        rule="label10",
        label=L(140, "Gatorade Thirst Quencher US label: 20 fl oz 140 kcal"),
    ),
    P(
        "brand_oreo_3",
        "3 oreos",
        "brand",
        rule="label10",
        label=L(160, "Oreo US label: 3 cookies (34 g) 160 kcal"),
    ),
    P(
        "brand_chobani_cup",
        "a chobani plain nonfat greek yogurt cup",
        "brand",
        rule="label10",
        label=L(80, "Chobani US label: plain nonfat 5.3 oz cup 80 kcal"),
    ),
    P(
        "brand_clif",
        "a clif bar",
        "brand",
        rule="label10",
        label=L(250, "Clif Bar US label: chocolate chip 68 g bar 250 kcal (flavors 230-270)"),
    ),
    P(
        "brand_snickers",
        "a snickers bar",
        "brand",
        rule="label10",
        label=L(250, "Snickers US label: full-size 1.86 oz bar 250 kcal"),
    ),
    P(
        "brand_krispy_kreme",
        "a krispy kreme original glazed donut",
        "brand",
        rule="label10",
        label=L(190, "Krispy Kreme US nutrition: Original Glazed doughnut 190 kcal"),
    ),
    P(
        "brand_taco_bell_taco",
        "2 crunchy tacos from taco bell",
        "brand",
        rule="label10",
        label=L(340, "Taco Bell US nutrition: Crunchy Taco 170 kcal each"),
    ),
    P(
        "brand_mcd_cheeseburger",
        "mcdonalds cheeseburger",
        "brand",
        u(MCD_CHEESEBURGER, "1 item 4 oz"),
        note="SR Legacy McDonald's entry (2018); the current menu lists 300 kcal.",
    ),
    P("brand_pizza_hut_2", "2 slices pizza hut pepperoni pan pizza", "brand", u(PIZZA_HUT_PEP, "1 slice", 2)),
    # ---------------- drinks ----------------
    P(
        "drink_oj_cup",
        "a glass of orange juice",
        "drink",
        u(OJ, "1 cup"),
        note="Glass taken as 8 fl oz: check.",
    ),
    P("drink_oj_12oz", "12 oz orange juice", "drink", u(OJ, "1 fl oz", 12)),
    P("drink_apple_juice_box", "an apple juice box", "drink", u(APPLE_JUICE, "1 drink box (8.45 fl oz)")),
    P("drink_beer_can", "a can of beer", "drink", u(BEER, "1 can")),
    P("drink_beer_2", "two beers", "drink", u(BEER, "1 can", 2), note="Regular 12 oz beers."),
    P("drink_beer_pint", "a pint of beer", "drink", u(BEER, "1 fl oz", 16)),
    P("drink_wine_glass", "a glass of red wine", "drink", u(WINE_RED, "1 serving (5 fl oz)")),
    P("drink_wine_2", "2 glasses of red wine", "drink", u(WINE_RED, "1 serving (5 fl oz)", 2)),
    P("drink_milk_glass", "a glass of 2% milk", "drink", u(MILK_2, "1 cup")),
    P(
        "drink_cola_can",
        "a can of soda",
        "drink",
        u(COLA, "1 can or bottle (12 fl oz)"),
        note="Cola taken as the default soda.",
    ),
    P(
        "drink_cola_large",
        "large coke from a fast food place",
        "drink",
        u(COLA, "1 drink, large (32 fl oz)"),
        rule="unscored",
        note="Fountain sizes vary by chain.",
    ),
    P("drink_latte_medium", "a medium latte", "drink", u(LATTE, "1 medium")),
    P("drink_energy_16", "16 oz energy drink", "drink", u(ENERGY_DRINK, "1 can or bottle (16 fl oz)")),
    P(
        "drink_sports_bottle",
        "a bottle of gatorade",
        "drink",
        u(SPORTS_DRINK, "1 bottle (20 fl oz)"),
        note="Taken as 20 fl oz.",
    ),
    P(
        "drink_protein_shake",
        "protein shake",
        "drink",
        rule="unscored",
        origin=Q,
        note="Powder, scoops and liquid unstated.",
    ),
    P("drink_smoothie", "a smoothie", "drink", rule="unscored"),
    # ---------------- near-zero ----------------
    P("zero_black_coffee", "black coffee", "zero", u(COFFEE, "1 cup (8 fl oz)"), rule="near_zero", origin=Q),
    P("zero_coffee_large", "a large black coffee", "zero", u(COFFEE, "1 large"), rule="near_zero"),
    P("zero_water", "water", "zero", u(WATER, "1 cup"), rule="near_zero", origin=Q),
    P(
        "zero_water_bottle",
        "a bottle of water",
        "zero",
        u(WATER, "1 bottle (16.9 fl oz) filled with tap water"),
        rule="near_zero",
    ),
    P("zero_diet_coke", "a diet coke", "zero", u(DIET_COLA, "1 can (12 fl oz)"), rule="near_zero"),
    P("zero_tea", "a cup of black tea", "zero", u(TEA, "1 cup (8 fl oz)"), rule="near_zero"),
    P(
        "zero_americano",
        "an americano",
        "zero",
        u(COFFEE, "1 medium"),
        rule="near_zero",
        origin=Q,
        note="Espresso and water, no milk.",
    ),
    P(
        "zero_creatine",
        "5g creatine",
        "supplement",
        rule="near_zero",
        origin=Q,
        label=L(0, "Creatine monohydrate has no calories"),
    ),
    P("zero_sparkling", "sparkling water", "zero", u(WATER, "1 cup"), rule="near_zero"),
    P("zero_espresso", "a double espresso", "zero", u(COFFEE, "1 fl oz", 2), rule="near_zero"),
    # ---------------- vague portions: unscored, but must not be "unknown" ----------------
    P("vague_rice_bowl", "a bowl of rice", "vague", rule="unscored", origin=Q),
    P("vague_cereal_bowl", "a bowl of cereal", "vague", rule="unscored", origin=Q),
    P("vague_chicken_breast", "chicken breast", "vague", rule="unscored", origin=Q),
    P("vague_broccoli", "broccoli", "vague", rule="unscored", origin=Q),
    P("vague_almonds_handful", "a handful of almonds", "vague", rule="unscored"),
    P("vague_pasta_plate", "a plate of pasta", "vague", rule="unscored"),
    P("vague_salad", "a salad", "vague", rule="unscored"),
    P("vague_some_grapes", "some grapes", "vague", rule="unscored"),
    P("vague_steak", "steak", "vague", rule="unscored"),
    P("vague_turkey_wrap", "a turkey wrap", "vague", rule="unscored", origin=Q),
    P("vague_fries", "fries", "vague", rule="unscored"),
    P("vague_snack_chips", "a few chips", "vague", rule="unscored"),
    P("vague_leftover_pizza", "leftover pizza", "vague", rule="unscored"),
    P("vague_sushi", "sushi", "vague", rule="unscored"),
    P("vague_cereal_milk", "cereal with milk", "vague", rule="unscored"),
    P("vague_trail_mix", "trail mix", "vague", rule="unscored"),
    P("vague_coffee_cream", "coffee with cream and sugar", "vague", rule="unscored"),
    P("vague_eggs", "eggs", "vague", rule="unscored"),
    P("vague_big_salad", "a big salad with chicken", "vague", rule="unscored"),
    P("vague_ramen", "a bowl of ramen", "vague", rule="unscored"),
    # ---------------- nothing to estimate: expect "unknown" ----------------
    P("unk_lunch", "lunch", "unknown", rule="unknown", origin=Q),
    P("unk_dinner", "dinner", "unknown", rule="unknown", origin=Q),
    P("unk_breakfast", "breakfast", "unknown", rule="unknown"),
    P("unk_skipped_breakfast", "skipped breakfast", "unknown", rule="unknown", origin=Q),
    P("unk_target_intake", "target daily intake", "unknown", rule="unknown", origin=Q),
    P("unk_calorie_goal", "1800 calorie daily intake", "unknown", rule="unknown", origin=Q),
    P(
        "unk_a_snack",
        "a snack",
        "unknown",
        rule="unknown",
        note="Borderline: a model could fairly estimate a typical one. Keep as unknown, or move to vague?",
    ),
    P("unk_food", "food", "unknown", rule="unknown"),
    P("unk_meal", "a meal", "unknown", rule="unknown"),
    P("unk_the_usual", "the usual", "unknown", rule="unknown"),
    P("unk_leftovers", "leftovers", "unknown", rule="unknown"),
    P("unk_brunch", "brunch", "unknown", rule="unknown"),
    P("unk_cheat_meal", "cheat meal", "unknown", rule="unknown"),
    P("unk_nothing", "nothing", "unknown", rule="unknown"),
    P("unk_fasting", "fasting today", "unknown", rule="unknown"),
    P("unk_takeout", "takeout", "unknown", rule="unknown"),
    P(
        "unk_something_sweet",
        "something sweet",
        "unknown",
        rule="unknown",
        note="Borderline: a model could fairly estimate a typical one. Keep as unknown, or move to vague?",
    ),
    P("unk_post_workout", "post workout meal", "unknown", rule="unknown"),
    P(
        "unk_dessert",
        "dessert",
        "unknown",
        rule="unknown",
        note="Borderline: a model could fairly estimate a typical one. Keep as unknown, or move to vague?",
    ),
    P("unk_whatever", "whatever my roommate cooked", "unknown", rule="unknown"),
]
