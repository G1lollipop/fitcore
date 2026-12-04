from common.fewshot import EXAMPLES
from data.make_examples import eval_phrases, near_duplicate, normalize


def test_fewshot_examples_are_not_eval_phrases():
    evals = [normalize(r["phrase"]) for r in eval_phrases()]
    assert evals, "eval sets should be present"
    for phrase, _ in EXAMPLES:
        assert not any(near_duplicate(normalize(phrase), e, 0.6) for e in evals), phrase
