import { isBlack } from './song';
import { SCALES, degrees } from './theory';

export type Hand = 'right' | 'left';

/**
 * A fingering is known by where the thumb goes, as steps of the scale counted from 0. The other fingers follow from it.
 * Seven notes are split into a group of three and a group of four. These are the usual thumbs for scales on black keys.
 */
type Thumbs = Record<Hand, number[]>;
const usual = (right: number, left: number): Thumbs => ({ right: [right, (right + 3) % 7], left: [left, (left + 4) % 7] });
const MAJOR: Record<number, Thumbs> = { 1: usual(6, 2), 3: usual(5, 2), 6: usual(3, 6), 8: usual(2, 2), 10: usual(1, 2) };
const MINOR: Record<number, Thumbs> = { 1: usual(2, 2), 3: usual(5, 1), 6: usual(2, 6), 8: usual(2, 5), 10: usual(1, 4) };
const HARMONIC = { ...MINOR, 8: usual(2, 2) };
const MELODIC = { ...MINOR, 1: usual(6, 2), 6: usual(6, 6), 8: usual(2, 2) };
/** Modes use the same keys as another scale, and start on this step of it. */
const FAMILY: Record<string, { table: Record<number, Thumbs>; step: number; below: number }> = {
  major: { table: MAJOR, step: 0, below: 0 },
  minor: { table: MINOR, step: 0, below: 0 },
  harmonic: { table: HARMONIC, step: 0, below: 0 },
  melodic: { table: MELODIC, step: 0, below: 0 },
  dorian: { table: MAJOR, step: 1, below: 2 },
  phrygian: { table: MAJOR, step: 2, below: 4 },
  lydian: { table: MAJOR, step: 3, below: 5 },
  mixolydian: { table: MAJOR, step: 4, below: 7 },
  locrian: { table: MAJOR, step: 6, below: 11 },
  phrygianDominant: { table: HARMONIC, step: 4, below: 7 },
};

/** On a white key: C major's fingering, unless that puts the thumb on a black key. */
function fromWhite(key: number, steps: number[]): Thumbs {
  const white = (step: number) => !isBlack(key + steps[step]);
  return { right: white(3) ? [0, 3] : [0, 4], left: white(4) ? [0, 4] : [0, 3] };
}

/** For scales without a usual fingering: tries every set of thumbs and takes the most comfortable. */
function comfortable(key: number, steps: number[], hand: Hand): number[] {
  const n = steps.length;
  // Seen in the direction in which the fingers follow the thumb: up for the right hand, down for the left.
  const order = steps.map((_, i) => (hand === 'right' ? i : (n - i) % n));
  const gap = (i: number) => {
    const between = steps[order[(i + 1) % n]] - steps[order[i % n]];
    return (((hand === 'right' ? between : -between) % 12) + 12) % 12;
  };
  let best: number[] = [];
  let least = Infinity;
  for (let set = 1; set < 1 << n; set++) {
    const thumbs = order.map((_, i) => i).filter((i) => set & (1 << i));
    let cost = thumbs.length * 2;
    if (!isBlack(key) && !thumbs.includes(0)) cost += 6;
    thumbs.forEach((from, t) => {
      const size = ((thumbs[(t + 1) % thumbs.length] - from + n - 1) % n) + 1;
      if (size > 4 || size < 2) cost += 100;
      if (isBlack(key + steps[order[from]])) cost += 10;
      // The long fingers do not spread far, and the thumb does not reach far under the hand.
      for (let finger = 2; finger < size; finger++) cost += Math.max(0, gap(from + finger - 1) - 2) * (finger === 3 ? 1.5 : 0.5);
      cost += Math.max(0, gap(from + size - 1) - 2) * 0.75;
    });
    if (cost < least) [least, best] = [cost, thumbs.map((i) => order[i])];
  }
  return best;
}

function thumbsFor(key: number, id: string, steps: number[], hand: Hand): number[] {
  const family = FAMILY[id];
  if (!family) return comfortable(key, steps, hand);
  if (!isBlack(key)) return fromWhite(key, steps)[hand];
  const parent = (key - family.below + 12) % 12;
  const scale = SCALES.find((s) => s.id === (family.table === HARMONIC ? 'harmonic' : 'major'))!;
  const { [hand]: thumbs } = family.table[parent] ?? fromWhite(parent, degrees(scale.up).map((d) => d.semitones));
  return thumbs.map((step) => (step - family.step + 7) % 7);
}

/** The finger for each step, with the first step as it is in the middle, at the bottom and at the top. */
function pattern(key: number, id: string, formula: string, hand: Hand) {
  const steps = degrees(formula).map((d) => d.semitones);
  const n = steps.length;
  const thumbs = thumbsFor(key, id, steps, hand);
  const away = (step: number) => Math.min(...thumbs.map((t) => ((hand === 'right' ? step - t : t - step) + n) % n));
  const fingers = steps.map((_, i) => away(i) + 1);
  const [first] = fingers;
  let [bottom, top] = [first, first];
  // With no thumb to pass at the ends, the next finger along finishes the scale.
  if (hand === 'right') {
    if (first === 1) top = fingers[n - 1] + 1;
    // A single black key before the thumb is easier with the second finger than with the fourth.
    else if (first === 4) bottom = 2;
  } else if (first === 1) bottom = fingers[1] + 1;
  return { fingers, bottom, top };
}

/** Black keys take the third finger, white keys the thumb, and two white keys in a row the thumb and second. */
function chromatic(midi: number, hand: Hand): number {
  if (isBlack(midi)) return 3;
  return isBlack(midi + (hand === 'right' ? 11 : 1)) ? 1 : 2;
}

/** For the notes of a chord played together, from the lowest up. */
export function chordFingers(notes: number, hand: Hand): number[] {
  const right = notes === 1 ? [5] : notes === 3 ? [1, 3, 5] : [1, 2, 3, 5];
  return hand === 'right' ? right : right.toReversed();
}

/**
 * For a chord played one note at a time, from its root up to the next root.
 * `root` counts from C, and `tones` from the root.
 */
export function arpeggioFingers(root: number, tones: number[], hand: Hand): number[] {
  const n = tones.length;
  const black = tones.map((t) => isBlack(root + t));
  // The whole hand fits over the octave, unless that puts the thumb on a black key next to white ones.
  if (!black[0] || black.every(Boolean)) {
    if (n === 4) return hand === 'right' ? [1, 2, 3, 4, 5] : [5, 4, 3, 2, 1];
    if (hand === 'right') return [1, 2, 3, 5];
    // A wide step up to a black key is easier for the third finger than for the fourth.
    return tones[1] === 4 && black[1] ? [5, 3, 2, 1] : [5, 4, 2, 1];
  }
  // Otherwise the thumb takes a white key, and the hand moves across it.
  if (hand === 'right') {
    const thumb = black.indexOf(false);
    const fingers = Array.from({ length: n + 1 }, (_, i) => (i < thumb ? i + 2 : i - thumb + 1));
    // The fourth from the top of the chord to the next root needs a finger more.
    if (n === 3 && thumb === 1) fingers[n] = 4;
    return fingers;
  }
  const thumb = black.lastIndexOf(false);
  const fingers = Array.from({ length: n + 1 }, (_, i) => (i <= thumb ? thumb - i + 1 : thumb + 1 + n - i));
  if (n === 3 && thumb === 1) fingers[2] = 4;
  return fingers;
}

/** Finger numbers (1 is the thumb) for a scale up and down again, one for each note. */
export function scaleFingers(key: number, scaleId: string, hand: Hand, octaves: number): number[] {
  const scale = SCALES.find((s) => s.id === scaleId)!;
  if (scaleId === 'chromatic') {
    const up = Array.from({ length: 12 * octaves + 1 }, (_, i) => chromatic(key + i, hand));
    if (hand === 'right' && up[0] === 2) up[0] = 1;
    return [...up, ...up.slice(0, -1).reverse()];
  }
  const up = pattern(key, scaleId, scale.up, hand);
  // Only the melodic minor comes down differently, as a natural minor.
  const down = scale.down ? pattern(key, 'minor', scale.down, hand) : up;
  const climb = ({ fingers, bottom }: typeof up) => [bottom, ...Array.from({ length: octaves }, () => fingers).flat().slice(1)];
  return [...climb(up), down.top, ...climb(down).reverse()];
}
