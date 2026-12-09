import re
from pathlib import Path

from leadfinder.lang import ENGLISH_WORDS, SPANISH_WORDS, is_spanish, plain


def test_spanish_is_told_from_english():
    for t in ["Hola, me interesa", "sí", "Sí, mándame los ejemplos", "¿cuánto cuesta?", "claro que si", "Buenas tardes, quiero un volante"]:
        assert is_spanish(t), t
    for t in ["yes", "Sounds good, how much?", "no", "ok", "who is this", "", "Hi, I need a flyer for my pool business"]:
        assert not is_spanish(t), t


def test_the_word_lists_match_the_web_apps():
    js = (Path(__file__).resolve().parent.parent / "web/lib/lang.js").read_text()
    es = re.search(r"accentless\(\s*'([^']+)'", js).group(1)
    en = re.search(r"const ENGLISH = new Set\(\s*'([^']+)'", js).group(1)
    assert SPANISH_WORDS == set(plain(es).split())
    assert ENGLISH_WORDS == set(en.split())
