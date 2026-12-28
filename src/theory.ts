import { pitchClassName } from './song';

/** A step of a scale: which letter it uses, counted from the key note, and how many semitones up it is. */
interface Degree {
  letter: number;
  semitones: number;
}
/** A key note with its spelling, so that D♭ and C♯ can be told apart. */
export interface Tonic {
  letter: number;
  pitch: number;
}
export interface Chord {
  name: string;
  /** Semitones from the key note to the root. */
  root: number;
  /** Semitones from the root. */
  tones: number[];
  /** Names of the tones. */
  spelled: string[];
}
export interface Scale {
  id: string;
  name: string;
  group: string;
  /** Degrees of the major scale, raised (#) or lowered (b). */
  up: string;
  /** Only when it comes down differently. */
  down?: string;
  /** The scale its chords are built from, or the chords themselves. Null if it has no usual set of chords. */
  chords: { from: string } | { triads: string; sevenths: string } | null;
}

const LETTERS = 'CDEFGAB';
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const MAJOR = '1 2 3 4 5 6 7';
const MINOR = '1 2 b3 4 5 b6 b7';
const BLUES_CHORDS = { triads: 'I IV V', sevenths: 'I7 IV7 V7' };

const scale = (group: string, id: string, name: string, up: string, chords: Scale['chords'] = { from: up }, down?: string): Scale => ({
  id, name, group, up, down, chords,
});

export const SCALES: Scale[] = [
  scale('Major and minor', 'major', 'Major', MAJOR),
  scale('Major and minor', 'minor', 'Natural minor', MINOR),
  scale('Major and minor', 'harmonic', 'Harmonic minor', '1 2 b3 4 5 b6 7'),
  scale('Major and minor', 'melodic', 'Melodic minor', '1 2 b3 4 5 6 7', undefined, MINOR),
  scale('Pentatonic and blues', 'majorPentatonic', 'Major pentatonic', '1 2 3 5 6', { from: MAJOR }),
  scale('Pentatonic and blues', 'minorPentatonic', 'Minor pentatonic', '1 b3 4 5 b7', { from: MINOR }),
  scale('Pentatonic and blues', 'blues', 'Blues', '1 b3 4 b5 5 b7', BLUES_CHORDS),
  scale('Pentatonic and blues', 'majorBlues', 'Major blues', '1 2 b3 3 5 6', BLUES_CHORDS),
  scale('Modes', 'dorian', 'Dorian', '1 2 b3 4 5 6 b7'),
  scale('Modes', 'phrygian', 'Phrygian', '1 b2 b3 4 5 b6 b7'),
  scale('Modes', 'lydian', 'Lydian', '1 2 3 #4 5 6 7'),
  scale('Modes', 'mixolydian', 'Mixolydian', '1 2 3 4 5 6 b7'),
  scale('Modes', 'locrian', 'Locrian', '1 b2 b3 4 b5 b6 b7'),
  scale('More', 'phrygianDominant', 'Phrygian dominant', '1 b2 3 4 5 b6 b7'),
  scale('More', 'wholeTone', 'Whole tone', '1 2 3 #4 #5 b7', null),
  scale('More', 'diminished', 'Diminished', '1 2 b3 4 b5 b6 6 7', null),
  scale('More', 'chromatic', 'Chromatic', '1 b2 2 b3 3 4 #4 5 b6 6 b7 7', null),
];

const shift = (marks: string) => [...marks].reduce((sum, m) => sum + (m === '#' ? 1 : -1), 0);

export function degrees(formula: string): Degree[] {
  return formula.split(' ').map((text) => {
    const letter = Number(text.at(-1)) - 1;
    return { letter, semitones: NATURAL[letter] + shift(text.slice(0, -1)) };
  });
}

/** How far a letter has to be raised or lowered to give a pitch. */
const accidentals = (letter: number, pitch: number) => ((pitch - NATURAL[letter] + 18) % 12) - 6;

function spell(tonic: Tonic, { letter, semitones }: Degree): string {
  const at = (tonic.letter + letter) % 7;
  const pitch = (tonic.pitch + semitones) % 12;
  const change = accidentals(at, pitch);
  // Double sharps and flats are correct but hard to read on a falling note.
  if (Math.abs(change) > 1) return pitchClassName(pitch);
  return LETTERS[at] + ['♭', '', '♯'][change + 1];
}
export const tonicName = (tonic: Tonic) => spell(tonic, { letter: 0, semitones: 0 });

/** Chooses between, say, C♯ and D♭: whichever gives the scale fewer sharps or flats. */
export function tonicFor(pitch: number, { up, chords }: Scale): Tonic {
  const usual = LETTERS.indexOf(pitchClassName(pitch)[0]);
  const letters = [usual, (usual + 1) % 7, (usual + 6) % 7].filter(
    (l) => Math.abs(accidentals(l, pitch)) <= (NATURAL.includes(pitch) ? 0 : 1),
  );
  const steps = degrees(chords && 'from' in chords ? chords.from : up);
  const cost = (letter: number) =>
    steps.reduce((sum, d) => {
      const marks = Math.abs(accidentals((letter + d.letter) % 7, (pitch + d.semitones) % 12));
      return sum + (marks > 1 ? 10 : marks);
    }, 0);
  return { letter: letters.reduce((best, l) => (cost(l) < cost(best) ? l : best)), pitch };
}

const QUALITIES: Record<string, string> = {
  '0 4 7': '', '0 3 7': 'm', '0 3 6': '°', '0 4 8': '+',
  '0 4 7 11': 'maj7', '0 4 7 10': '7', '0 3 7 10': 'm7', '0 3 6 10': 'm7♭5',
  '0 3 6 9': '°7', '0 3 7 11': 'm(maj7)', '0 4 8 11': '+maj7',
};

function chord(tonic: Tonic, root: Degree, tones: number[]): Chord {
  const spelled = tones.map((t, i) => spell(tonic, { letter: root.letter + i * 2, semitones: root.semitones + t }));
  return { name: spelled[0] + QUALITIES[tones.join(' ')], root: root.semitones, tones, spelled };
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** Reads chords such as "I vi7 bVII V7". Small letters are minor. */
export function romanChords(text: string, tonic: Tonic): Chord[] {
  return text.split(' ').map((token) => {
    const [, flat, numeral, extra] = /^(b?)([IV]+|[iv]+)(.*)$/.exec(token)!;
    const [root] = degrees(flat + (ROMAN.indexOf(numeral.toUpperCase()) + 1));
    const third = numeral === numeral.toUpperCase() ? 4 : 3;
    const tones = { '': [0, third, 7], '7': [0, third, 7, 10], maj7: [0, third, 7, 11], 'm7b5': [0, 3, 6, 10] }[extra];
    if (!tones) throw new Error(`Unknown chord ${token}`);
    return chord(tonic, root, tones);
  });
}

/** The chords that belong to a scale, from its first note up. */
export function scaleChords({ chords }: Scale, tonic: Tonic, sevenths: boolean): Chord[] {
  if (!chords) return [];
  if ('triads' in chords) return romanChords(sevenths ? chords.sevenths : chords.triads, tonic);
  const steps = degrees(chords.from);
  // Every other note of the scale, starting on each note in turn.
  return steps.map((root, i) =>
    chord(tonic, root, Array.from({ length: sevenths ? 4 : 3 }, (_, n) => {
      const at = i + n * 2;
      return steps[at % 7].semitones + 12 * Math.floor(at / 7) - root.semitones;
    })),
  );
}

/** Plays a progression with the chords of another scale: "I vi" in a minor scale becomes i and VI. */
export function chordsInScale(text: string, tonic: Tonic, scale: Scale): Chord[] {
  const written = romanChords(text, tonic);
  const { chords } = scale;
  if (!chords) return written;
  // Blues scales turn major chords on 1, 4 and 5 into sevenths, and suit the rest as they are.
  if ('sevenths' in chords) {
    const blue = romanChords(chords.sevenths, tonic);
    return written.map((c) => (c.tones[1] === 4 && blue.find((b) => b.root === c.root)) || c);
  }
  const [triads, sevenths] = [false, true].map((four) => scaleChords(scale, tonic, four));
  return text.split(' ').map((token, i) => {
    const step = ROMAN.indexOf(/[IV]+/i.exec(token)![0].toUpperCase());
    return (written[i].tones.length === 4 ? sevenths : triads)[step];
  });
}

/** Names for all twelve notes that suit the key. */
export function noteNames(tonic: Tonic, { up, chords }: Scale, used: Chord[]): string[] {
  const names: string[] = [];
  for (const d of degrees(chords && 'from' in chords ? chords.from : up)) names[(tonic.pitch + d.semitones) % 12] = spell(tonic, d);
  for (const c of used) c.tones.forEach((t, i) => (names[(tonic.pitch + c.root + t) % 12] ??= c.spelled[i]));
  return Array.from({ length: 12 }, (_, pitch) => names[pitch] ?? pitchClassName(pitch));
}
