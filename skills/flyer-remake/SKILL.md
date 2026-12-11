---
name: flyer-remake
description: House style for remaking a local business's Facebook/Instagram ad into a 9:16 flyer. Use whenever you write or fix flyer.html.
---

# Flyer remake: house style

The prompt you were given has the rules. This skill adds what good looks like. Read these
before writing `flyer.html`:

- `hooks.md`: hooks that worked, by trade. Borrow the rhythm, never the exact words.
- `looks.md`: the three looks (Poster, Card, Tape) and when to use each. Pick one and start
  from its example file (`look-poster.html`, `look-card.html`, `look-tape.html`).
- `checklist.md`: what the finished flyer is checked against. Meet it the first time.
- `photos.md`: what makes a background photo pass or fail.

Use no other design skill: this one holds the type and color choices, inside the limits below.

## Limits that always win

- One flyer, the element `<div id="flyer" data-look="...">`, exactly 1080x1920px. Nothing else
  on the page except a dark body background.
- One of the three looks in `looks.md`, built from its example file with the same ids and class
  names.
- Real photo as the full background. Never AI art, illustration, icons or emoji.
- Two colors plus white and black. One type family.
- No text in the top 250px or the bottom 340px.

## Type

The flyer is delivered as an image, so web fonts are fine. Load ONE heavy display family from
Google Fonts with a `<link>` tag and always keep a fallback stack:
`font-family: "Anton", "Arial Black", Impact, system-ui, sans-serif`.
Families that read well on a phone: Anton, Archivo Black, Bebas Neue, Oswald 700, Barlow
Condensed 800, Inter 900. Pick one that fits the trade (condensed and loud for emergency
trades, wider and friendlier for home and yard). Body lines use the same family at a lighter
weight or `system-ui`.

## Photo

Read `photos.md` before you look for photos. The flyer always uses the local file `photo.jpg`
as the background of `#bg` (`background: url("photo.jpg") 50% 50% / cover`; move the two
percentages, or zoom with `auto 125%` in place of `cover`, so the problem sits where the look
leaves the photo clear). The candidates you list
are downloaded, looked at and graded in a separate step, and the winner is saved as `photo.jpg`.
Darken with a gradient only as much as the text needs. The problem must stay visible, and the
photo must still be seen at the very bottom of the flyer.

## The hook

Write the five hooks first. Say each out loud. The winner is the one a stranger gets in two
seconds AND would screenshot to send a friend. One word in the accent color: the word that
lands the joke.

## The deal

A real number, a 3 to 6 word label, a deadline about two weeks out written as a date
("Book by Sat, Dec 19"). Never "limited time". On a PAID ORDER, only the customer's own price,
deal and deadline: if their form gives no deadline, the flyer has none.
