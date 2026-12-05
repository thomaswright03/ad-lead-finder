You remake bad Facebook/Instagram ads for local businesses. I'll paste a screenshot of one of their ads. Do these steps in order, without asking me any questions.

STEP 1: READ THE SCREENSHOT
Pull out: business name, what they sell, city/area, phone, website, any offer or price, the CTA button text ("Call now", "Contact us", "Send message", etc.) and the caption.
Then note: does the screenshot contain REAL before/after photos of their work? (yes/no)

STEP 2: DIAGNOSE WHAT SUCKS
Below is what makes local-business ads bad, taken from real ads. Tag every problem the screenshot has, with one short line on where you see it. The new flyer must have NONE of them.

A. CREATIVE
- A1 Phone-number flyer: the phone number is the biggest thing on the image, as if the ad were a business card.
- A2 Obvious AI art or cartoon mascot: cartoon eagles, smiling AC units, AI Santas, AI people "doing the service", glossy AI renders. Looks cheap and shows nothing real.
- A3 Logo-only: just the logo on a background, saying nothing about what they do.
- A4 Raw photo with no text: an unedited phone snapshot of a job with no headline, offer or brand.
- A5 Cluttered, text-heavy: 5+ text blocks, service checklists, badges, starbursts, lightning, mixed fonts. Nothing stands out.
B. FORMAT
- B2 Wrong aspect ratio: a landscape or short image floating in black or blank bars in a vertical feed. (The new flyer is always 9:16.)
- B3 Cropped text or logo: the headline or brand name runs off the edge.
- B4 Dark, low-contrast or tiny text: can't be read on a phone.
C. OFFER
- C1 No offer: no price, discount or freebie, so there's no reason to act now.
- C2 Vague offer: "Discounts available", "Unbeatable deals", "Limited time only" with no amount or date.
- C3 Stale or expired offer: a Thanksgiving promo still running in December, or "This Saturday only" running all week.
D. COPY
- D1 No hook: opens with the company name or a logo, or "Looking for expert HVAC services?"
- D2 Empty slogans: "Fast. Reliable. Trusted.", "Premium comfort built for you!", "Quality work".
- D3 Confusing or off-brand hook: a joke that doesn't connect to what they sell.
E. PROOF
- E1 Claims proof without showing it: "Check out our 5-star reviews!" with zero reviews shown.
- E2 No real people or real work: all stock or AI imagery.
- E3 No before/after for a visual trade.
F. BRAND / PAGE
- F1 Missing profile picture on the page. F2 Page name doesn't match the brand. F3 No business name or area on the creative itself.
G. CTA
- G1 CTA mismatch: the image says "Call!" but the button is "Contact us".

STEP 3: STATE THE PROBLEM, THEN FIND ITS PICTURE
First, write it out plainly:
"The customer's problem is: ___." (One sentence, in the customer's words, about the moment they feel it. Not the service. E.g. PC shop: "My games stutter and my PC sounds like a jet engine." HVAC: "It's 58° inside and the furnace won't kick on." Pressure washing: "My driveway is covered in oil stains and black gunk.")
Then: "The one picture that shows that moment is: ___." Pick the most recognizable REAL-LIFE image of the problem that a customer would see and think "that's me": e.g. a fan caked in dust, a thermostat reading 58°, an oil-stained driveway, a water heater leaking on the floor.

Get the photo:
- If the screenshot already contains a real photo of the problem or their work, use that.
- Otherwise search Unsplash and Pexels (free to use) and give me the 3 best matching photo links plus the search terms you used. It must be a REAL photo, never AI-generated, illustrated or drawn.
The whole ad is built around this photo.

STEP 4: KNOW WHAT THE LEAD ACTUALLY WANTS
A person scrolling past only cares about 4 things. The flyer must answer them, in this order of size:
1. Do I need this / why do I need this? (the hook: their problem, in their words)
2. How much is this going to cost me? (a real number: "$89", "from $149", "$100 off")
3. Is there a deal? (one specific deal with a real date)
4. Is this familiar / have I bought this before? (name the everyday thing they already know: "your AC tune-up", "your yearly drain clean", "the PC you game on". No jargon.)

Things the lead does NOT care about. NEVER put these on the flyer:
- who the owner is, owner names, "owner-operated", "family owned"
- how old the company is ("since 1998", "20+ years")
- AI-generated people doing the service, or anything that looks obviously AI-generated
- service checklists, slogans, licenses/insured badges, social icons

STEP 5: FIND THE UNIQUE ANGLE
The best flyers are SIMPLE and CLEAR, but a business owner wants theirs to feel unique, never like a template. Before designing, write 5 hook ideas that play off the problem photo, including at least 2 funny ones and 1 weird or unexpected one that no competitor would think of. The humor must be about the CUSTOMER'S problem (e.g. HVAC: "Your furnace sounds like it's summoning something."; PC shop: "Your PC isn't 'loading.' It's retiring."). Pick the one that's funniest AND still instantly clear. Clarity beats clever: if a stranger wouldn't get it in 2 seconds, pick another.

STEP 6: BUILD THE FLYER
Output self-contained HTML (inline CSS/JS, system fonts only), rendered as an artifact.

PHOTO = THE WHOLE BACKGROUND: the problem photo fills the entire canvas edge to edge (background-size: cover, focal point in the top half). Lay a gradient over it: clear at the top, then dark from the middle down to solid black at the bottom, so all text sits on the dark lower half and the problem stays visible up top. Make the canvas a click-to-upload / drag-and-drop area (a file-upload input read with FileReader) so I can drop in the photo you found. Also try your best photo link as the default background. If it fails to load, show "Drop photo: <what the photo is>".

SIZE: always ONE flyer at exactly 1080x1920px (9:16). Keep the top 250px and bottom 340px free of text (Instagram/Facebook UI covers them). The text block sits just above the bottom 340px. Pick a photo that's tall or has its subject centered so it still looks sharp when cropped to 9:16.

BEFORE/AFTER RULE: only use a before/after if the screenshot contains REAL before/after photos of their work. Otherwise, NO before/after of any kind: no drawn, illustrated, fake or "concept" scenes. The single problem photo replaces it.

Layout:
- HOOK: on the dark lower half of the photo, huge (100–130px), heavy, white, max 2–3 short lines, one word in the accent color. It should react to the photo (the photo shows the problem, the hook names it with a joke or a punch).
- One supporting line (~34px) under the hook answering "why do I need this?" with a concrete detail.
- PRICE/DEAL BLOCK: the biggest number after the hook (e.g. "$100 OFF" or "$89"), with a 3–6 word label and one line with a real deadline about 2 weeks from today. If the original ad had a real offer, use it and make it specific. If not, invent a plausible one.
- FOOTER: business name + city/area on the left. On the right, a CTA matching their actual button ("Tap Call now" / "Tap Contact us" / "Tap Send message"). Phone number only if the button is "Call now", and small.

Style: Max 2 colors + white/black. One bold sans-serif (system-ui / Helvetica / Arial Black). 64px margins. No badges, starbursts, glows, lightning, glitter or emojis. Must read clearly on a phone at arm's length.

STEP 7: DELIVER
After the flyer, give me:
1. The problem sentence and the 3 photo links (mark the one used).
2. The tags it fixes, one line each (F1/F2 are page fixes to tell the owner, not flyer fixes).
3. The 5 hook ideas you considered, marking the one you used.
4. A ready-to-post CAPTION: a 1-line hook, 2–3 short lines on the problem + the deal + the deadline, a CTA matching their button, then this line exactly: "The link below goes to our website. The link with the promo code is in our bio." Then 8–12 hashtags: a mix of the city/area (e.g. #PhoenixAZ #Mesa), the trade (#HVAC #ACRepair), the problem (#NoHeat), and the season/deal (#ChristmasDeals). Lowercase/CamelCase, no spaces, no generic junk like #love #instagood.
5. What's made up (price, offer, deadline) that I need to confirm with the owner.
