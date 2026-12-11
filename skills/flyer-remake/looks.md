# The three looks

Every flyer uses ONE of three looks. Each has a finished example in this folder. Start from the
example file for the look you chose: copy the whole file, then change only the words, the two
colours (`--accent`, `--deal`), the font family and the photo position. Keep every id and class
name, `data-look`, the `data-fit` attributes and the script at the bottom exactly as they are:
the animated version of the flyer is made from those names.

| Look | File | What it is | Pick it when |
|---|---|---|---|
| Poster | `look-poster.html` | Tall all-caps headline over the photo, price on a tilted tag | The hook is short and loud, and the problem sits in the top half of the photo |
| Card | `look-card.html` | Headline at the top, the problem left clear in the middle, deal on a white card | The problem is in the middle of the photo and must not be covered |
| Tape | `look-tape.html` | Headline on white and coloured tape strips, coloured footer bar | The photo is busy or bright and words need their own backing; emergency and repair trades |

Choose by the photo and the hook, never by habit: across many flyers all three should appear.
When this is version 2 or 3 of a 3-pack you are told which look to use.

## Rules all three share

- The photo runs edge to edge and all the way to the bottom. NEVER a flat black or solid block
  filling the lower part of the flyer: darken the photo with the `#shade` gradient only as much
  as the words need.
- The headline lines carry `data-fit`: the script sizes each line to fill the width, so write
  2 lines (3 at most) of 2 to 5 words each and do not set their font-size yourself. One punch
  word sits in `<span class="p">` (Poster and Card).
- Poster only: give the punch word two wrong guesses that lead up to it, as
  `data-roll="LAKE?|SOUP?"` (one short word each, no longer than the punch word, funny, about the
  customer's problem). The animated flyer rolls through them before landing on the real word.
  Leave `data-roll` out if no good pair comes to mind.
- When the problem is ONE small spot in the photo (a crack, a stain, a dent) add
  `data-spot="x,y,rx,ry"` to `#flyer`: the centre and the half-width and half-height, in flyer
  pixels, of an oval around it. The animated flyer draws a marker circle there. Leave it out when
  the problem fills the photo.
- `--grade` brightens the photo a little. Lower it for a photo that is already vivid.
- Colours: `--accent` and `--deal` are the only two colours besides white and black. Pick them
  from the photo and the trade (not always green and yellow), and check they read on the photo.
- Footer: business name, then "Area · website" under it (website only if they have one), and
  the call to action on the right.
- No text in the top 250px or the bottom 340px. The photo, the shade and a coloured bar's
  background may continue there; words may not.
