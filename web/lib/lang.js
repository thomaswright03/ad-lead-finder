// Which language a text is in, so the fixed texts (and the bot) can answer a Spanish speaker in Spanish.
// Only English and Spanish matter here. When it is not clearly Spanish, the answer is English.

/** @param {string} list */
const accentless = (list) => list.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const SPANISH = new Set(
  accentless(
    'hola buenas buenos dias tardes noches si sí claro dale gracias por favor quiero queremos necesito necesitamos cuanto cuánto cuesta cuestan precio mande mándame mandame envie envíe envíame mensaje mensajes texto textos anuncio anuncios volante volantes negocio empresa trabajo trabajos servicio servicios que qué como cómo cuando cuándo donde dónde para con sin pero porque también tambien muy mas más esto eso este esta ese esa me te nos le les mi mis su sus tu tus el la los las un una unos unas es son soy estoy estamos tengo tenemos puedo pueden puede ya no estoy aqui aquí ahora hoy mañana manana bueno buena bien mucho muchas nuevo nueva ejemplos ejemplo gusta quiere quieren hablo español espanol de del desde hacemos hacer limpieza basura remocion remoción reparacion reparación instalacion instalación jardin jardín patio patios techo techos plomeria plomería pintura cerca cercas piscina piscinas alberca llame llamenos llámenos cotizacion cotización presupuesto precios ofrecemos servicios profesionales calidad rapido rápido',
  ).split(/\s+/),
);
const ENGLISH = new Set(
  'the and you your yes yeah yep sure ok okay thanks thank please what how when where who why is are was this that with for have has can could would will not dont do does just want need price cost much send text texts message ad ads flyer flyers business hello hi hey sounds good great interested call me my our we it its an of to in on at'.split(
    /\s+/,
  ),
);

/**
 * True when the text is clearly Spanish: Spanish-only marks (¿ ¡ ñ) or more Spanish words than English ones.
 * @param {string | null | undefined} text
 */
export function isSpanish(text) {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return false;
  if (/[¿¡ñ]/.test(raw)) return true;
  const t = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = t.split(/[^\p{L}]+/u).filter(Boolean);
  let es = 0;
  let en = 0;
  for (const w of words) {
    if (SPANISH.has(w)) es += 1;
    if (ENGLISH.has(w)) en += 1;
  }
  // A message that is only "Si", no accent, does not switch the chat to Spanish (bot audit, item 25); "sí"
  // still does, and so does "Si" with other Spanish beside it ("Si dígame?", Perfectbrows).
  // "si", "no", "me", "es", "a" overlap other words, so a single hit is not enough unless nothing is English.
  return es > en && (es >= 2 || (es === 1 && en === 0 && /\b(?:hola|si|claro|gracias|dale|buenas)\b/.test(t) && (words.join(' ') !== 'si' || raw.includes('sí'))));
}
