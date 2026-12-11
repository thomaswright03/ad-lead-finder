// The animation styles a customer can tick when ordering an animated flyer. The ids are the flyer
// maker's own (leadfinder/motions.py, PICKABLE): a test keeps the two lists the same. Each style
// belongs to one of the three flyer looks, so ticking a style also asks for that look.
/** @type {{ id: string, look: string, name: string, says: string }[]} */
export const STYLES = [
  { id: 'a3', look: 'Poster', name: 'Word roll', says: 'The last word rolls through two wrong guesses before it lands.' },
  { id: 'a2', look: 'Poster', name: 'Focus pull', says: 'The photo snaps from blurry to sharp, then the punch word lights up.' },
  { id: 'a1', look: 'Poster', name: 'Slam', says: 'Words drop in one at a time and the price tag slaps on.' },
  { id: 'a4', look: 'Poster', name: 'Zoom out', says: 'Starts tight on the problem and whips back. Quick.' },
  { id: 'a5', look: 'Poster', name: 'Highlighter', says: 'A highlighter swipes the punch word and the price flips in.' },
  { id: 'b5', look: 'Card', name: 'Caught on camera', says: 'A viewfinder closes in, a flash goes off, the deal flips in.' },
  { id: 'b2', look: 'Card', name: 'Coupon flip', says: 'The deal flips down like a coupon and the button presses.' },
  { id: 'b1', look: 'Card', name: 'Count up', says: 'The deal card springs up and the price counts up.' },
  { id: 'c3', look: 'Tape', name: 'Drop and stamp', says: 'The photo sways, the headline drops in, the price stamps.' },
  { id: 'c4', look: 'Tape', name: 'Glitch', says: 'The photo and headline glitch in with a color split.' },
  { id: 'c1', look: 'Tape', name: 'Tape slap', says: 'Tape strips fly in from each side.' },
  { id: 'c2', look: 'Tape', name: 'Label printer', says: 'The strips print out left to right.' },
  { id: 'c5', look: 'Tape', name: 'Swing in', says: 'The words swing in from the side like a door.' },
];

const IDS = new Set(STYLES.map((s) => s.id));

/** The ticked styles as a clean list of known ids, each once, in the order ticked.
 *  @param {unknown} raw a comma-separated string (the form) or a list (a saved order) */
export const cleanStyles = (raw) => {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  return [...new Set(list.map((x) => String(x).trim().toLowerCase()).filter((x) => IDS.has(x)))];
};

/** "Word roll, Glitch" for a saved order's styles; '' when none were ticked. @param {unknown} raw */
export const styleNames = (raw) =>
  cleanStyles(raw)
    .map((id) => STYLES.find((s) => s.id === id)?.name)
    .join(', ');
