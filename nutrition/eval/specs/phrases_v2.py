"""Candidate phrases for `phrases-v2`, the R6 test set (docs/archive/nutrition-model-v2-plan.md, R6.1).

Same format, rules and scorer as ``eval/specs/phrases.py`` (read its docstring for the range
rules). What is different:

- **Written fresh for R6, after R5,** without looking at any model's R6 output. It is all test:
  R6 develops on `phrases-test` (used once, in R5), and `phrases-v2` is run once, at R6.5.
- **Mostly foods that are not in `phrases-v1` or `quantity-v1`**, so the selector's R6 training data
  (built after this set is frozen) can be checked for overlap against both.
- **Phrased the way people type into a log:** lowercase, "w/", "oz" without a space, brand names
  as people say them ("whopper", "chick fil a"), plural units ("200 grams"), and a few entries with
  two foods.
- **Brand items use USDA's restaurant entries** (SR Legacy "BURGER KING, WHOPPER" and the like)
  with ``fdc20``, not a typed-in label, so every reference is computed.
"""

from __future__ import annotations

from eval.specs.phrases import P, alts, g, oz, span, u

# ---- reference foods (FDC ids, checked against the pinned releases) ----------------
KIWI, PEACH, PEAR, PLUM, TANGERINE, APRICOT = 168153, 169928, 169118, 169949, 169105, 171697
FIG_DRIED, DATE_MEDJOOL, TOMATO, BABY_CARROT, CHERRY = 174665, 168191, 170457, 168568, 171719
GRAPEFRUIT, CANTALOUPE, PINEAPPLE, CUCUMBER, RED_PEPPER = 174673, 2709226, 2709260, 168409, 170108
CORN_EAR, CELERY, PICKLE = 169999, 169988, 168558
EGG_HB, CROISSANT, DINNER_ROLL, BUN, PITA = 173424, 174987, 172793, 172796, 174915
DONUT_LARGE, DONUT_MEDIUM, BROWNIE, CINNAMON_ROLL, BANANA_BREAD = 172758, 175062, 2707904, 2707668, 174906
OREO_DOUBLE, SALTINE, RICE_CAKE, SOFT_PRETZEL, FRENCH_TOAST = 172720, 172746, 170250, 169064, 2708331
CHEESECAKE, NUGGET, FISH_STICK, DRUMSTICK, JERKY = 2707861, 2706092, 174195, 173612, 167536
SALAMI, PROVOLONE, SWISS, FETA, PARMESAN, PEPPERONI = 2706195, 170850, 171251, 173420, 171247, 2706185
SOUR_CREAM, RANCH, MAPLE, JAM, ALMOND_BUTTER, COCONUT_OIL = 171257, 173592, 169661, 169641, 2707533, 171412
GUAC, CASHEWS, PISTACHIOS, SUNFLOWER, MIXED_NUTS, TRAIL_MIX = 2709307, 169421, 170185, 170563, 168599, 2707574
MASHED_HOME, MASHED_RTE, CORN_FLAKES, COUSCOUS, EDAMAME, TEMPEH = (
    170493,
    169768,
    2708453,
    169700,
    2707436,
    174272,
)
COD, TILAPIA, GROUND_TURKEY, RIBEYE, PORK_TENDERLOIN, SMOKED_SALMON = (
    171956,
    175177,
    171506,
    2705828,
    168250,
    173687,
)
GREEK_YOGURT_FRUIT = 2705430
BEEF_STEW, CHILI, CLAM_CHOWDER, PHO, LO_MEIN, PAD_THAI = 2706592, 172097, 174062, 2707124, 2708798, 2708804
CURRY, BURRITO_BOWL, ENCHILADA, GRILLED_CHEESE, CHICKEN_SALAD_SANDWICH = (
    2706437,
    2708560,
    2708566,
    2705801,
    2706990,
)
TUNA_SANDWICH, TURKEY_BURGER, VEGGIE_BURGER, SHEPHERDS_PIE, CAESAR_CHICKEN = (
    2707034,
    2707018,
    2707481,
    2706594,
    2706818,
)
ORANGE_CHICKEN, RAMEN_CUP, LASAGNA, TACO_BEEF, QUESADILLA, SUSHI = (
    2706443,
    2709152,
    2708750,
    2708515,
    2708591,
    2708959,
)
COLESLAW, POTATO_SALAD, ONION_RINGS = 2709815, 173343, 2710055
ALMOND_MILK, OAT_MILK, SOY_MILK, CHOC_MILK, KEFIR, COCONUT_WATER = (
    2705409,
    2705412,
    172456,
    173450,
    2705394,
    2707572,
)
LEMONADE, KOMBUCHA, HOT_CHOC, CAPPUCCINO, ICED_LATTE, SMOOTHIE = (
    2710570,
    2710509,
    2705472,
    2710472,
    2710431,
    2705513,
)
SPARKLING, ESPRESSO, GREEN_TEA, ICED_COFFEE = 2710539, 2710378, 171917, 2710428
SOY_PROTEIN, FISH_OIL = 173181, 172343
WHOPPER, WHOPPER_CHEESE, EGG_MCMUFFIN, MCCHICKEN_NO_MAYO, FILET_O_FISH, HOTCAKES = (
    170727,
    170728,
    173307,
    173306,
    170319,
    173299,
)
CFA_SANDWICH, KFC_BREAST, KFC_DRUMSTICK, TB_BEAN_BURRITO, TB_SOFT_TACO = (
    170790,
    170744,
    170745,
    170734,
    170333,
)
WENDYS_JR_CHEESE, WENDYS_FRIES, WENDYS_NUGGETS, SUBWAY_MEATBALL = 170324, 170726, 170725, 170708
PAPA_JOHNS_ORIGINAL, MCD_HASH_BROWN = 173284, 173298

PEACH_SIZES = ('1 small (2-1/2" dia)', '1 large (2-3/4" dia)')
PEAR_SIZES = ("1 small", "1 large")
TANGERINE_SIZES = ('1 small (2-1/4" dia)', '1 large (2-3/4" dia)')
CORN_SIZES = ('1 ear small (5-1/2" to 6-1/2" long)', '1 ear large (7-3/4" to 9" long)')
DONUT = alts(
    u(DONUT_MEDIUM, '1 doughnut, medium (3-1/4" dia)'),
    u(DONUT_LARGE, '1 doughnut, large (approx 4-1/4" dia)'),
)
MASHED = alts(u(MASHED_HOME, "1 cup"), u(MASHED_RTE, "1 cup"))

PHRASES_V2 = [
    # ---------------- count, no size ----------------
    P("v2_count_kiwi_2", "2 kiwis", "count", u(KIWI, '1 fruit (2" dia)', 2)),
    P("v2_count_peach_1", "a peach", "count", span(PEACH, 1, PEACH_SIZES), rule="span10"),
    P("v2_count_peach_3", "3 peaches", "count", span(PEACH, 3, PEACH_SIZES), rule="span10"),
    P("v2_count_pear_1", "had a pear", "count", span(PEAR, 1, PEAR_SIZES), rule="span10"),
    P("v2_count_plum_2", "two plums", "count", u(PLUM, '1 fruit (2-1/8" dia)', 2)),
    P("v2_count_tangerine_4", "4 tangerines", "count", span(TANGERINE, 4, TANGERINE_SIZES), rule="span10"),
    P("v2_count_apricot_5", "5 apricots", "count", u(APRICOT, "1 apricot", 5)),
    P("v2_count_fig_3", "3 dried figs", "count", u(FIG_DRIED, "1 fig", 3)),
    P("v2_count_date_2", "2 medjool dates", "count", u(DATE_MEDJOOL, "1 date, pitted", 2)),
    P("v2_count_cherry_tomato_12", "12 cherry tomatoes", "count", u(TOMATO, "1 cherry", 12)),
    P(
        "v2_count_baby_carrot_10",
        "10 baby carrots",
        "count",
        span(BABY_CARROT, 10, ("1 medium", "1 large")),
        rule="span10",
    ),
    P("v2_count_hb_egg_2", "2 hard boiled eggs", "count", u(EGG_HB, "1 large", 2)),
    P("v2_count_cherry_20", "20 cherries", "count", u(CHERRY, "1 cherry", 20)),
    P("v2_count_saltine_6", "6 saltines", "count", u(SALTINE, "1 cracker square", 6)),
    P("v2_count_oreo_double_3", "3 double stuf oreos", "count", u(OREO_DOUBLE, "1 cookie", 3)),
    P("v2_count_rice_cake_2", "2 rice cakes", "count", u(RICE_CAKE, "1 cake", 2)),
    P("v2_count_nugget_4", "4 chicken nuggets", "count", u(NUGGET, "1 nugget", 4)),
    P("v2_count_fish_stick_6", "6 fish sticks", "count", u(FISH_STICK, '1 stick (4" x 1" x 1/2")', 6)),
    P("v2_count_pistachio_15", "15 pistachios", "count", u(PISTACHIOS, "1 kernel", 15)),
    # ---------------- piece: a unit or a whole item that is not a size ----------------
    P("v2_piece_salami_2", "2 slices of salami", "piece", u(SALAMI, "1 slice, NFS", 2)),
    P("v2_piece_provolone_1", "a slice of provolone", "piece", u(PROVOLONE, "1 slice (1 oz)")),
    P("v2_piece_swiss_2", "2 slices swiss cheese", "piece", u(SWISS, "1 slice (1 oz)", 2)),
    P(
        "v2_piece_croissant_1",
        "a croissant",
        "piece",
        span(CROISSANT, 1, ("1 croissant, small", "1 croissant, large")),
        rule="span10",
    ),
    P("v2_piece_dinner_roll_1", "1 dinner roll", "piece", u(DINNER_ROLL, "1 roll (1 oz)")),
    P("v2_piece_donut_1", "a glazed donut", "piece", DONUT, rule="span10"),
    P(
        "v2_piece_brownie_1",
        "a brownie",
        "piece",
        span(BROWNIE, 1, ("1 small or bite size", "1 large")),
        rule="span10",
    ),
    P(
        "v2_piece_cinnamon_roll_1",
        "cinnamon roll",
        "piece",
        span(CINNAMON_ROLL, 1, ("1 small", "1 large")),
        rule="span10",
    ),
    P("v2_piece_banana_bread_2", "2 slices of banana bread", "piece", u(BANANA_BREAD, "1 slice", 2)),
    P(
        "v2_piece_cheesecake_1",
        "a slice of cheesecake",
        "piece",
        u(CHEESECAKE, "1 piece/slice, any size"),
        rule="unscored",
        note="Owner review: home (~100-125 g) to restaurant (175 g) slices are all common: unscored.",
    ),
    P(
        "v2_piece_french_toast_2",
        "2 pieces of french toast",
        "piece",
        u(FRENCH_TOAST, "1 slice, any size", 2),
    ),
    P("v2_piece_sushi_3", "3 pieces of sushi", "piece", u(SUSHI, "1 piece", 3)),
    P("v2_piece_jerky_2", "2 pieces of beef jerky", "piece", u(JERKY, "1 piece, large", 2)),
    P("v2_piece_corn_1", "1 ear of corn", "piece", span(CORN_EAR, 1, CORN_SIZES), rule="span10"),
    P(
        "v2_piece_drumstick_2",
        "2 roasted chicken drumsticks",
        "piece",
        u(DRUMSTICK, "1 drumstick with skin (yield from 1 lb ready-to-cook chicken)", 2),
    ),
    P(
        "v2_piece_soft_pretzel_1",
        "a soft pretzel",
        "piece",
        span(SOFT_PRETZEL, 1, ("1 small", "1 large")),
        rule="span10",
    ),
    P("v2_piece_bun_1", "a hamburger bun", "piece", u(BUN, "1 roll 1 serving")),
    P(
        "v2_piece_lasagna_1",
        "a piece of lasagna",
        "piece",
        u(LASAGNA, '1 piece (1/6 of 8" square, approx 2-1/2" x 4")'),
    ),
    P(
        "v2_piece_pita_1",
        "1 pita",
        "piece",
        span(PITA, 1, ('1 pita, small  (4" dia)', '1 pita, large (6-1/2" dia)')),
        rule="span10",
    ),
    # ---------------- size: an explicit size word ----------------
    P("v2_size_peach_large", "a large peach", "size", u(PEACH, '1 large (2-3/4" dia)')),
    P("v2_size_pear_small", "small pear", "size", u(PEAR, "1 small")),
    P("v2_size_tangerine_medium", "a medium tangerine", "size", u(TANGERINE, '1 medium (2-1/2" dia)')),
    P(
        "v2_size_red_pepper_large",
        "1 large red bell pepper",
        "size",
        u(RED_PEPPER, '1 large (2-1/4 per pound, approx 3-3/4" long, 3" dia.)'),
    ),
    P("v2_size_tomato_medium", "a medium tomato", "size", u(TOMATO, '1 medium whole (2-3/5" dia)')),
    P("v2_size_croissant_large", "a large croissant", "size", u(CROISSANT, "1 croissant, large")),
    P("v2_size_pretzel_large", "large soft pretzel", "size", u(SOFT_PRETZEL, "1 large")),
    P("v2_size_cappuccino_large", "a large cappuccino", "size", u(CAPPUCCINO, "1 large")),
    P("v2_size_iced_latte_small", "small iced latte", "size", u(ICED_LATTE, "1 small")),
    P(
        "v2_size_smoothie_medium",
        "a medium fruit smoothie",
        "size",
        u(SMOOTHIE, "1 medium"),
        rule="unscored",
        note="Owner review: a medium smoothie has no consistent volume across shops: unscored.",
    ),
    P("v2_size_pickle_large_3", "3 large dill pickles", "size", u(PICKLE, '1 large (4" long)', 3)),
    P("v2_size_donut_jumbo", "a jumbo glazed donut", "size", u(DONUT_LARGE, '1 jumbo (approx 6" dia)')),
    P(
        "v2_size_corn_small",
        "a small ear of corn",
        "size",
        u(CORN_EAR, '1 ear small (5-1/2" to 6-1/2" long)'),
    ),
    # ---------------- volume ----------------
    P("v2_vol_almond_milk", "1 cup almond milk", "volume", u(ALMOND_MILK, "1 cup")),
    P("v2_vol_ranch_2", "2 tbsp ranch", "volume", u(RANCH, "1 tablespoon", 2)),
    P("v2_vol_maple", "1 tbsp maple syrup", "volume", u(MAPLE, "1 tbsp")),
    P("v2_vol_jam", "a tablespoon of strawberry jam", "volume", u(JAM, "1 tbsp")),
    P("v2_vol_almond_butter_2", "2 tablespoons almond butter", "volume", u(ALMOND_BUTTER, "1 tablespoon", 2)),
    P("v2_vol_coconut_oil", "1 tbsp coconut oil", "volume", u(COCONUT_OIL, "1 tbsp")),
    P("v2_vol_parmesan_2", "2 tbsp grated parmesan", "volume", u(PARMESAN, "1 tbsp", 2)),
    P("v2_vol_sour_cream_2", "2 tbsp sour cream", "volume", u(SOUR_CREAM, "1 tbsp", 2)),
    P(
        "v2_vol_guac_quarter",
        "1/4 cup guacamole",
        "volume",
        u(GUAC, "1 tablespoon", 4),
        note="1/4 cup = 4 tbsp",
    ),
    P(
        "v2_vol_mashed",
        "1 cup mashed potatoes",
        "volume",
        MASHED,
        rule="span10",
        note="Homemade with whole milk to ready-to-eat.",
    ),
    P("v2_vol_pineapple", "a cup of pineapple chunks", "volume", u(PINEAPPLE, "1 cup")),
    P("v2_vol_mixed_nuts_quarter", "1/4 cup mixed nuts", "volume", u(MIXED_NUTS, "1 cup", 0.25)),
    P("v2_vol_corn_flakes", "1 cup of corn flakes", "volume", u(CORN_FLAKES, "1 cup")),
    P("v2_vol_beef_stew", "a cup of beef stew", "volume", u(BEEF_STEW, "1 cup")),
    P("v2_vol_chili_1_5", "1.5 cups chili w/ beans", "volume", u(CHILI, "1 cup", 1.5)),
    P("v2_vol_clam_chowder", "cup of clam chowder", "volume", u(CLAM_CHOWDER, "1 cup")),
    P("v2_vol_pho_2", "2 cups of beef pho", "volume", u(PHO, "1 cup", 2)),
    P("v2_vol_couscous", "1 cup cooked couscous", "volume", u(COUSCOUS, "1 cup, cooked")),
    P("v2_vol_edamame_half", "1/2 cup edamame", "volume", u(EDAMAME, "1 cup", 0.5)),
    P("v2_vol_feta_quarter", "1/4 cup crumbled feta", "volume", u(FETA, "1 cup, crumbled", 0.25)),
    P("v2_vol_trail_mix_third", "1/3 cup trail mix", "volume", u(TRAIL_MIX, "1 cup", 1 / 3)),
    P("v2_vol_coleslaw", "a cup of coleslaw", "volume", u(COLESLAW, "1 cup")),
    P("v2_vol_potato_salad_half", "1/2 cup potato salad", "volume", u(POTATO_SALAD, "0.5 cup")),
    P("v2_vol_lo_mein", "1 cup of lo mein", "volume", u(LO_MEIN, "1 cup")),
    # ---------------- weight ----------------
    P("v2_wt_cod_6oz", "6 oz baked cod", "weight", oz(COD, 6)),
    P("v2_wt_tilapia_150", "150g tilapia", "weight", g(TILAPIA, 150)),
    P("v2_wt_ground_turkey_4oz", "4oz ground turkey", "weight", oz(GROUND_TURKEY, 4)),
    P("v2_wt_tempeh_100", "100g tempeh", "weight", g(TEMPEH, 100)),
    P("v2_wt_ribeye_8oz", "8oz ribeye", "weight", oz(RIBEYE, 8)),
    P("v2_wt_cashews_30", "30g cashews", "weight", g(CASHEWS, 30)),
    P("v2_wt_pistachios_1oz", "1 oz pistachios", "weight", oz(PISTACHIOS, 1)),
    P("v2_wt_feta_50", "50g feta", "weight", g(FETA, 50)),
    P("v2_wt_couscous_200", "200 grams of cooked couscous", "weight", g(COUSCOUS, 200)),
    P("v2_wt_pork_tenderloin_85", "85 g pork tenderloin", "weight", g(PORK_TENDERLOIN, 85)),
    P("v2_wt_smoked_salmon_3oz", "3 oz smoked salmon", "weight", oz(SMOKED_SALMON, 3)),
    P("v2_wt_jerky_1oz", "1 oz beef jerky", "weight", oz(JERKY, 1)),
    P("v2_wt_sunflower_40", "40g sunflower seeds", "weight", g(SUNFLOWER, 40)),
    P("v2_wt_edamame_120", "120 g edamame", "weight", g(EDAMAME, 120)),
    P("v2_wt_pepperoni_2oz", "2 ounces of pepperoni", "weight", oz(PEPPERONI, 2)),
    P("v2_wt_greek_yogurt_150", "150 grams greek yogurt w/ fruit", "weight", g(GREEK_YOGURT_FRUIT, 150)),
    P("v2_wt_pineapple_300", "300g pineapple", "weight", g(PINEAPPLE, 300)),
    P("v2_wt_almond_butter_20", "20 grams of almond butter", "weight", g(ALMOND_BUTTER, 20)),
    P("v2_wt_trail_mix_35", "35 g trail mix", "weight", g(TRAIL_MIX, 35)),
    P("v2_wt_lasagna_200", "200g lasagna", "weight", g(LASAGNA, 200)),
    # ---------------- fraction ----------------
    P("v2_frac_grapefruit_half", "half a grapefruit", "fraction", u(GRAPEFRUIT, '0.5 fruit (3-3/4" dia)')),
    P("v2_frac_croissant_half", "half a croissant", "fraction", u(CROISSANT, "1 croissant, medium", 0.5)),
    P("v2_frac_pear_half", "half a pear", "fraction", span(PEAR, 0.5, PEAR_SIZES), rule="span10"),
    P("v2_frac_cucumber_half", "half a cucumber", "fraction", u(CUCUMBER, '1 cucumber (8-1/4")', 0.5)),
    P(
        "v2_frac_cantaloupe_quarter",
        "a quarter of a cantaloupe",
        "fraction",
        u(CANTALOUPE, "1 medium melon", 0.25),
    ),
    P("v2_frac_quesadilla_half", "half a cheese quesadilla", "fraction", u(QUESADILLA, "1 half circle")),
    P("v2_frac_tuna_sandwich_half", "1/2 a tuna sandwich", "fraction", u(TUNA_SANDWICH, "1 regular", 0.5)),
    P(
        "v2_frac_red_pepper_half",
        "half a red pepper",
        "fraction",
        u(RED_PEPPER, '1 medium (approx 2-3/4" long, 2-1/2 dia.)', 0.5),
    ),
    P(
        "v2_frac_cinnamon_roll_half",
        "half a cinnamon roll",
        "fraction",
        span(CINNAMON_ROLL, 0.5, ("1 small", "1 large")),
        rule="span10",
    ),
    P("v2_frac_corn_flakes", "3/4 cup corn flakes", "fraction", u(CORN_FLAKES, "1 cup", 0.75)),
    # ---------------- drink ----------------
    P("v2_drink_choc_milk", "glass of chocolate milk", "drink", u(CHOC_MILK, "1 cup")),
    P("v2_drink_kefir", "a cup of kefir", "drink", u(KEFIR, "1 cup")),
    P("v2_drink_oat_milk", "1 cup oat milk", "drink", u(OAT_MILK, "1 cup")),
    P("v2_drink_soy_milk", "1 cup soy milk", "drink", u(SOY_MILK, "1 cup")),
    P("v2_drink_coconut_water_12", "12 oz coconut water", "drink", u(COCONUT_WATER, "1 fl oz (NFS)", 12)),
    P("v2_drink_lemonade_16", "16oz lemonade", "drink", u(LEMONADE, "1 fl oz (NFS)", 16)),
    P("v2_drink_kombucha", "a bottle of kombucha", "drink", u(KOMBUCHA, "1 can or bottle (12 fl oz)")),
    P("v2_drink_hot_choc", "mug of hot chocolate", "drink", u(HOT_CHOC, "1 cup")),
    P(
        "v2_drink_cappuccino",
        "a cappuccino",
        "drink",
        alts(u(CAPPUCCINO, "1 cup (8 fl oz)"), u(CAPPUCCINO, "1 small")),
        rule="span10",
        note="An 8 fl oz cup to a 12 fl oz small.",
    ),
    P("v2_drink_iced_latte_medium", "medium iced latte", "drink", u(ICED_LATTE, "1 medium")),
    P("v2_drink_smoothie_16", "16 oz fruit smoothie", "drink", u(SMOOTHIE, "1 fl oz", 16)),
    # ---------------- dish (incl. two-food entries) ----------------
    P("v2_dish_pad_thai_2", "2 cups pad thai", "dish", u(PAD_THAI, "1 cup", 2)),
    P("v2_dish_curry", "1 cup chicken curry", "dish", u(CURRY, "1 cup")),
    P("v2_dish_burrito_bowl", "chicken burrito bowl", "dish", u(BURRITO_BOWL, "1 item, any size")),
    P("v2_dish_enchilada", "a beef enchilada", "dish", u(ENCHILADA, "1 enchilada, any size")),
    P("v2_dish_grilled_cheese", "grilled cheese sandwich", "dish", u(GRILLED_CHEESE, "1 sandwich")),
    P(
        "v2_dish_chicken_salad_sandwich",
        "a chicken salad sandwich",
        "dish",
        u(CHICKEN_SALAD_SANDWICH, "1 regular"),
    ),
    P("v2_dish_turkey_burger", "turkey burger", "dish", u(TURKEY_BURGER, "1 sandwich")),
    P("v2_dish_veggie_burger", "veggie burger on a bun", "dish", u(VEGGIE_BURGER, "1 sandwich")),
    P("v2_dish_shepherds_pie", "an individual shepherd's pie", "dish", u(SHEPHERDS_PIE, "1 individual pie")),
    P("v2_dish_caesar_chicken", "a chicken caesar salad", "dish", u(CAESAR_CHICKEN, "1 salad")),
    P("v2_dish_orange_chicken", "a cup of orange chicken", "dish", u(ORANGE_CHICKEN, "1 cup")),
    P("v2_dish_ramen_cup", "cup of instant ramen", "dish", u(RAMEN_CUP, "1 individual container")),
    P("v2_dish_tacos_2", "2 beef tacos", "dish", u(TACO_BEEF, "1 small/regular", 2)),
    P("v2_dish_quesadilla", "a cheese quesadilla", "dish", u(QUESADILLA, "1 full circle")),
    P(
        "v2_dish_eggs_swiss",
        "2 hard boiled eggs and a slice of swiss",
        "dish",
        u(EGG_HB, "1 large", 2),
        u(SWISS, "1 slice (1 oz)"),
    ),
    P(
        "v2_dish_burger_rings",
        "turkey burger w/ an order of onion rings",
        "dish",
        u(TURKEY_BURGER, "1 sandwich"),
        u(ONION_RINGS, "1 fast food order"),
    ),
    P("v2_dish_pho_bowl", "a bowl of pho", "dish", u(PHO, "1 cup", 2), rule="unscored"),
    P("v2_dish_lo_mein_plate", "plate of lo mein", "dish", u(LO_MEIN, "1 cup", 2), rule="unscored"),
    # ---------------- brand: USDA restaurant entries ----------------
    P("v2_brand_whopper", "whopper", "brand", u(WHOPPER, "1 item")),
    P("v2_brand_whopper_cheese", "whopper with cheese", "brand", u(WHOPPER_CHEESE, "1 item")),
    P("v2_brand_egg_mcmuffin", "egg mcmuffin", "brand", u(EGG_MCMUFFIN, "1 sandwich")),
    P("v2_brand_mcchicken_no_mayo", "mcchicken no mayo", "brand", u(MCCHICKEN_NO_MAYO, "1 item")),
    P("v2_brand_filet_o_fish", "filet o fish", "brand", u(FILET_O_FISH, "1 sandwich")),
    P(
        "v2_brand_hotcakes",
        "McDonald's hotcakes without syrup or butter",
        "brand",
        u(HOTCAKES, "3 hotcakes 5.3 oz"),
        note="McDonald's serves hotcakes in threes. Owner review: phrase names plain hotcakes (340 kcal).",
    ),
    P("v2_brand_cfa_sandwich", "chick fil a chicken sandwich", "brand", u(CFA_SANDWICH, "1 sandwich")),
    P("v2_brand_kfc_breast", "kfc original recipe breast", "brand", u(KFC_BREAST, "1 breast, with skin")),
    P("v2_brand_kfc_drumstick_2", "2 kfc drumsticks", "brand", u(KFC_DRUMSTICK, "1 drumstick, with skin", 2)),
    P("v2_brand_tb_bean_burrito", "taco bell bean burrito", "brand", u(TB_BEAN_BURRITO, "1 each burrito")),
    P("v2_brand_tb_soft_taco", "taco bell soft taco", "brand", u(TB_SOFT_TACO, "1 each taco")),
    P("v2_brand_wendys_jr", "wendy's jr cheeseburger", "brand", u(WENDYS_JR_CHEESE, "1 item")),
    P(
        "v2_brand_subway_meatball",
        "6 inch meatball sub from subway",
        "brand",
        u(SUBWAY_MEATBALL, "6 inch sub"),
    ),
    P(
        "v2_brand_papa_johns_2",
        "2 slices papa johns cheese pizza",
        "brand",
        u(PAPA_JOHNS_ORIGINAL, "1 slice", 2),
    ),
    P("v2_brand_wendys_fries", "small wendys fries", "brand", u(WENDYS_FRIES, "1 small Serving")),
    P("v2_brand_mcd_hash_brown", "mcdonalds hash brown", "brand", u(MCD_HASH_BROWN, "1 serving 1 patty")),
    P("v2_brand_wendys_nuggets_10", "10 piece nuggets from wendys", "brand", u(WENDYS_NUGGETS, "10 pieces")),
    # ---------------- zero ----------------
    P(
        "v2_zero_sparkling",
        "can of sparkling water",
        "zero",
        u(SPARKLING, "1 can (12 fl oz)"),
        rule="near_zero",
    ),
    P("v2_zero_espresso", "a shot of espresso", "zero", u(ESPRESSO, "1 fl oz"), rule="near_zero"),
    P("v2_zero_green_tea", "cup of green tea", "zero", u(GREEN_TEA, "1 cup"), rule="near_zero"),
    P(
        "v2_zero_iced_coffee",
        "medium iced coffee, black",
        "zero",
        u(ICED_COFFEE, "1 medium"),
        rule="near_zero",
    ),
    P(
        "v2_zero_celery",
        "a stalk of celery",
        "zero",
        u(CELERY, '1 stalk, medium (7-1/2" - 8" long)'),
        rule="near_zero",
    ),
    P("v2_zero_pickle_spear", "a pickle spear", "zero", u(PICKLE, "1 spear, small"), rule="near_zero"),
    # ---------------- supplement ----------------
    P("v2_supp_soy_protein", "1 scoop soy protein", "supplement", u(SOY_PROTEIN, "1 scoop")),
    P(
        "v2_supp_soy_protein_half",
        "half a scoop of soy protein powder",
        "supplement",
        u(SOY_PROTEIN, "1 scoop", 0.5),
    ),
    P("v2_supp_fish_oil", "1 tbsp fish oil", "supplement", u(FISH_OIL, "1 tbsp")),
    # ---------------- vague portions: any estimate, status ok ----------------
    P("v2_vague_cherries", "a handful of cherries", "volume", u(CHERRY, "1 cherry", 10), rule="unscored"),
    P("v2_vague_trail_mix", "some trail mix", "volume", u(TRAIL_MIX, "1 package"), rule="unscored"),
    # ---------------- unknown: nothing to estimate ----------------
    P("v2_unknown_potluck", "office potluck", "unknown", rule="unknown"),
    P("v2_unknown_post_workout", "post workout", "unknown", rule="unknown"),
    P("v2_unknown_cheat", "cheat meal lol", "unknown", rule="unknown"),
    P("v2_unknown_skipped", "skipped lunch", "unknown", rule="unknown"),
    P("v2_unknown_same", "same as yesterday", "unknown", rule="unknown"),
    P("v2_unknown_usual", "my usual", "unknown", rule="unknown"),
    P("v2_unknown_later", "need to log dinner later", "unknown", rule="unknown"),
    P("v2_unknown_fasting", "intermittent fasting, nothing yet", "unknown", rule="unknown"),
    P("v2_unknown_pre", "pre workout snack", "unknown", rule="unknown"),
    P("v2_unknown_goal", "hit my protein goal", "unknown", rule="unknown"),
    P("v2_unknown_friends", "dinner with friends", "unknown", rule="unknown"),
    P("v2_unknown_late", "late night snack", "unknown", rule="unknown"),
]
