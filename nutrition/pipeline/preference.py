"""Which catalog entry a plain mention means: the label policy for generic selector examples (R3).

"salmon" matches dozens of FDC entries. R2b showed the untuned selectors miss most often here, by
picking FNDDS "NFS" entries that average in added fat ("Fish, salmon, NFS": 274 kcal/100 g against
182 for plain cooked salmon). This module writes the preference down as code, so training labels
come from an explicit, reviewable rule rather than a model:

1. Only candidates that contain every content word of the mention, and whose naming segment
   ("Fish, salmon, ..." -> salmon) shares one, compete. None compete -> no label.
2. Each gets a plainness score. A word the user said is never penalized ("fried chicken" may pick
   a fried entry).
   - the strongest minus (3 each) for words the user didn't say that make it a different food
     ("honey" roasted almonds, "meatless" chicken, ice cream "sandwich"); preparation words,
     "NFS" phrasing and bookkeeping are neutral (``NEUTRAL``)
   - a small minus (1.5) for "NFS" / "NS as to ...": it only breaks ties between equally plain
     entries, since the alternative is often a specific variety the user didn't name
   - minus for added fat, sauces, sugar or breading, processed forms (dried, powdered, puffed,
     instant) and diet versions
   - plus for "no added fat", "without salt", "meat only", "drained", "unsweetened"
   - for food groups eaten cooked (meat, poultry, fish, legumes, grains and pasta): minus for
     "raw", plus for a cooking word, minus for skin
   - for fruit: plus for "raw"
   - a small plus for SR Legacy / Foundation (lab-analyzed) over FNDDS (survey recipes)
   - minus (3 each) for removing a usual part of the dish the user didn't ask to remove:
     "Pizza, no cheese", "Pot pie, no meat", "Sloppy joe, no bun" (``REMOVED``, R6.4)
3. The best score wins; ties keep the retriever's order.

The first version was measured once on dev retrieval mentions and lost to plain retriever top 1
(60 vs 67 of 99). This second version fixes the structural bugs that showed (naming segment,
processed forms, tie order) and was measured once more (68 vs 67). A spot check of the generic
training labels it produced then showed about half of its overrides of top 1 picked a different
food ("almonds" -> honey roasted), so the third version adds the unsaid-word penalty and the
every-word requirement. That change came from training data, not dev. Dev then exposed one factual
error, FNDDS eggs, nuts and soy counted as "eaten cooked", corrected in the WWEIA ranges. Final, as a
standalone picker on the 99 dev retrieval mentions: 68, against 67 for retriever top 1. It wins on
plain-entry choices (apple, shrimp, chicken thigh and breast, sweet potato) and returns None for
alias and brand mentions with no candidate containing the user's words (latte, McNuggets); generic
training mentions are built from FDC words, so they never hit that case.

R6.4 (selector-v5): "no X" / "without X" phrases were neutral, so a generic mention picked a variant
with a usual component removed. The R6.4 pilot learned it ("fried rice" -> "without meat", "pizza"
-> "no cheese"), and 65 generic labels in selector-v4 had it ("pot pie" -> "no meat"). Removing one
of ``COMPONENTS`` now costs as much as an unsaid word. Removing sauce counts only for dishes defined
by their sauce (barbecue), so "grilled chicken" may still pick "grilled without sauce".
selector-v1 to v4 were built before this change.
"""

from __future__ import annotations

import re

from pipeline.catalog import Entry

VAGUE = re.compile(r"\bNFS\b|\bNS as to\b[^,]*", re.I)
ADDED = re.compile(
    r"\b(?:fried|breaded|battered|fat added|"
    r"with (?:added )?(?:butter|margarine|oil|sauce|gravy|cheese|cream|sugar|syrup|salt|honey|vegetables)|"
    r"in (?:oil|syrup|heavy syrup|light syrup)|sweetened|candied|glazed|creamed|flavored|"
    r"from fast food|restaurant)\b",
    re.I,
)
PROCESSED = re.compile(
    r"\b(?:dried|powder(?:ed)?|dehydrated|puffed|instant|frozen mixture|low calorie|diet|"
    r"reduced (?:fat|calorie|sodium)|fat free|nonfat|low ?fat|light|lite)\b",
    re.I,
)
SKIN = re.compile(r"\b(?:skin eaten|with skin|meat and skin)\b", re.I)
PLAIN = re.compile(
    r"\b(?:no added fat|without (?:added )?(?:salt|fat|sugar)|skin not eaten|meat only|"
    r"drained|unsweetened|plain|no salt added)\b",
    re.I,
)
COOKED = re.compile(
    r"\b(?:cooked|boiled|baked|roasted|broiled|grilled|dry heat|steamed|braised|stewed)\b", re.I
)
RAW = re.compile(r"\braw\b", re.I)
# Usual parts of a dish. "No meat" on a pot pie is another food; "without salt" is not (PLAIN).
COMPONENTS = {
    "meat", "cheese", "bun", "bread", "noodle", "rice", "dressing", "filling", "crust", "bean",
    "frosting", "icing", "gravy", "tortilla", "topping", "egg", "potato", "vegetable", "fruit",
}  # fmt: skip
SAUCE_DISHES = {"barbecue", "bbq"}
REMOVAL = re.compile(r"\b(?:no|without)\s+([a-z]+)", re.I)
# SR Legacy / Foundation food groups usually eaten cooked: poultry, sausages, pork, beef, fish,
# legumes, lamb/veal/game, cereal grains and pasta. FNDDS (WWEIA categories): meats, poultry and
# seafood 2002-2404, cured meats 26xx, beans 2802 -- not eggs (25xx), nuts and seeds (2804) or soy (2806).
COOKED_GROUPS = {5, 7, 10, 13, 15, 16, 17, 20}
FRUIT_GROUPS = {9}
LAB_SOURCES = {"sr_legacy", "foundation"}
WRAPPERS = {
    "fish", "crustacean", "mollusk", "beverage", "alcoholic beverage", "cereal", "nut", "seed",
    "candie", "candy", "snack", "restaurant", "fast food", "spice", "soup",
}  # fmt: skip
# Words that don't change which food it is: preparation, "NFS" phrasing, FDC bookkeeping, grades.
NEUTRAL = {
    "cooked", "boiled", "baked", "roasted", "broiled", "grilled", "steamed", "braised", "stewed",
    "poached", "sauteed", "raw", "fresh", "dry", "heat", "plain", "drained", "solid", "without",
    "salt", "no", "added", "fat", "only", "skinless", "boneless", "skin", "not", "eaten",
    "cooking", "method", "part", "made", "prepared", "ready", "eat", "regular", "whole", "mature",
    "seed", "enriched", "unenriched", "fortified", "unfortified", "all", "variety", "commercial",
    "average", "year", "round", "peeled", "flesh", "major", "flour", "home", "recipe", "store",
    "bought", "kind", "unprepared", "edible", "portion", "frozen", "canned", "can", "bottled",
}  # fmt: skip
# The words of WRAPPERS: group names, not part of the food.
WRAPPER_WORDS = {
    "fish", "crustacean", "mollusk", "beverage", "alcoholic", "cereal", "snack", "candy", "candie",
    "nut", "seed", "spice", "soup", "fast", "food",
}  # fmt: skip
STOP = {
    "a", "an", "and", "or", "of", "with", "the", "to", "for", "my", "some", "from", "in", "on",
    "nfs", "ns", "as", "type", "includes", "include", "piece", "slice", "cup", "bowl",
}  # fmt: skip


def content_words(text: str) -> set[str]:
    out = set()
    for w in re.findall(r"[a-z]+", text.lower()):
        if len(w) > 3 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 4 and w.endswith("oes"):
            w = w[:-2]
        elif len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        if w not in STOP:
            out.add(w)
    return out


def head_words(description: str) -> set[str]:
    """Words of the segment that names the food: 'Fish, salmon, raw' -> {'salmon'}."""
    segs = [s.strip() for s in description.split(",") if content_words(s)]  # "NFS" alone has no words
    for seg in segs:
        if seg.lower().rstrip("s") not in WRAPPERS and seg.lower() not in WRAPPERS:
            return content_words(seg)
    return content_words(segs[0]) if segs else set()  # "Nuts, NFS" -> {'nut'}


def _unsaid(pattern: re.Pattern, text: str, said: set[str]) -> int:
    """Matches the user didn't ask for: 'fried' counts unless the mention says fried."""
    return sum(1 for m in pattern.finditer(text) if not content_words(m.group(0)) <= said)


def cooked_group(e: Entry) -> bool:
    if e.category is None:
        return False
    if e.source in LAB_SOURCES:
        return e.category in COOKED_GROUPS
    return 2000 <= e.category < 2500 or 2600 <= e.category < 2700 or e.category == 2802


def extra_words(e: Entry, said: set[str]) -> set[str]:
    """Words of the description the user didn't say and that change the food. Phrases the other
    rules already score (added fat, processing, NFS, skin, plain) and neutral words don't count."""
    d = re.sub(r"\([^)]*\)", " ", e.description)
    d = re.sub(r"\b(?:no|without|excluding)\s+[\w-]+", " ", d, flags=re.I)  # "no sauce" adds nothing
    for pattern in (VAGUE, ADDED, PROCESSED, SKIN, PLAIN, COOKED, RAW):
        d = pattern.sub(" ", d)
    return content_words(d) - said - NEUTRAL - WRAPPER_WORDS


def removed(e: Entry, said: set[str]) -> int:
    """Usual components the entry leaves out and the user didn't ask to leave out."""
    n = 0
    for m in REMOVAL.finditer(e.description):
        part = next(iter(content_words(m.group(1))), "")
        sauce = part in ("sauce", "sauces") and bool(said & SAUCE_DISHES)
        if (part in COMPONENTS or sauce) and not ({"no", "without"} & said and part in said):
            n += 1
    return n


def plainness(e: Entry, mention: str) -> float:
    said = content_words(mention)
    d = e.description
    score = -3.0 * len(extra_words(e, said)) - 3.0 * removed(e, said)
    score -= 1.5 * min(1, _unsaid(VAGUE, d, said))  # "NS as to part, NS as to skin" counts once
    score -= 2.0 * _unsaid(ADDED, d, said) + 3.0 * _unsaid(PROCESSED, d, said)
    score += 2 * len(PLAIN.findall(d))
    if cooked_group(e):
        if "raw" not in said:
            score += -3 if RAW.search(d) else (1 if COOKED.search(d) else 0)
        score -= 2 * _unsaid(SKIN, d, said)
    fruit = e.source in LAB_SOURCES and e.category in FRUIT_GROUPS
    if fruit and RAW.search(d) and not COOKED.search(mention):
        score += 1
    if e.source in LAB_SOURCES:
        score += 0.5
    return score


def preferred(mention: str, cands: list[Entry]) -> int | None:
    """Index of the entry a plain ``mention`` means among ``cands`` (retriever order), or None."""
    said = content_words(mention)
    pool = [
        i
        for i, c in enumerate(cands)
        if head_words(c.description) & said and said <= content_words(c.description + " " + c.name)
    ]
    if not pool:
        return None
    return max(pool, key=lambda i: (plainness(cands[i], mention), -i))
