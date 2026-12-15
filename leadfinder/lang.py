# ruff: noqa: E501
"""Which language a text is in (English or Spanish), so fixed texts can answer in the lead's language.
Same word lists and rule as web/lib/lang.js; tests/test_lang.py checks the lists match."""

import re
import unicodedata


def plain(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))


SPANISH_WORDS = set(
    plain(
        "hola buenas buenos dias tardes noches si sí claro dale gracias por favor quiero queremos necesito necesitamos cuanto cuánto cuesta cuestan precio mande mándame mandame envie envíe envíame mensaje mensajes texto textos anuncio anuncios volante volantes negocio empresa trabajo trabajos servicio servicios que qué como cómo cuando cuándo donde dónde para con sin pero porque también tambien muy mas más esto eso este esta ese esa me te nos le les mi mis su sus tu tus el la los las un una unos unas es son soy estoy estamos tengo tenemos puedo pueden puede ya no estoy aqui aquí ahora hoy mañana manana bueno buena bien mucho muchas nuevo nueva ejemplos ejemplo gusta quiere quieren hablo español espanol de del desde hacemos hacer limpieza basura remocion remoción reparacion reparación instalacion instalación jardin jardín patio patios techo techos plomeria plomería pintura cerca cercas piscina piscinas alberca llame llamenos llámenos cotizacion cotización presupuesto precios ofrecemos servicios profesionales calidad rapido rápido"
    ).split()
)
ENGLISH_WORDS = set(
    "the and you your yes yeah yep sure ok okay thanks thank please what how when where who why is are was this that with for have has can could would will not dont do does just want need price cost much send text texts message ad ads flyer flyers business hello hi hey sounds good great interested call me my our we it its an of to in on at".split()
)


def is_spanish(text: str | None) -> bool:
    raw = (text or "").lower()
    if not raw.strip():
        return False
    if re.search("[¿¡ñ]", raw):
        return True
    # A message that is only "Si", with no accent, is too often an English speaker's typo or joke to switch
    # the whole chat to Spanish (bot audit, item 25). "Sí" with its accent still does, and so does "Si"
    # with other Spanish beside it ("Si dígame?", Perfectbrows).
    t = plain(raw)
    words = [w for w in re.split(r"[^a-z]+", t) if w]
    es = sum(w in SPANISH_WORDS for w in words)
    en = sum(w in ENGLISH_WORDS for w in words)
    return es > en and (es >= 2 or (es == 1 and en == 0 and bool(re.search(r"\b(?:hola|si|claro|gracias|dale|buenas)\b", t)) and (words != ["si"] or "sí" in raw)))
