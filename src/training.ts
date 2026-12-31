import { arpeggioFingers, chordFingers, scaleFingers, type Hand } from './fingering';
import { finishSong, pitchClassName, type Song, type SongNote } from './song';
import { SCALES, degrees, chordsInScale, noteNames, romanChords, scaleChords, tonicFor, tonicName, type Chord, type Scale } from './theory';

export type Drill = 'scale' | 'chords' | 'chords7' | 'arpeggios' | 'arpeggios7';
export type Hands = 'right' | 'left' | 'both';
export type Feel = 'straight' | 'ballad' | 'swing' | 'shuffle';
export type Band = { chords: boolean; bass: boolean; drums: boolean };

export const DRILLS: { id: Drill; name: string }[] = [
  { id: 'scale', name: 'Scale' },
  { id: 'chords', name: 'Chords' },
  { id: 'chords7', name: 'Seventh chords' },
  { id: 'arpeggios', name: 'Arpeggios' },
  { id: 'arpeggios7', name: 'Seventh arpeggios' },
];

export interface Progression {
  id: string;
  name: string;
  group: string;
  /** One chord for each bar. */
  chords: string;
  /** A scale that suits it. */
  scale: string;
  feel: Feel;
  bpm: number;
}
const progression = (group: string, scale: string, feel: Feel, bpm: number, id: string, name: string, chords: string): Progression => ({
  id, name, group, chords, scale, feel, bpm,
});
export const PROGRESSIONS: Progression[] = [
  progression('Major', 'major', 'straight', 100, 'pop', 'Pop', 'I V vi IV'),
  progression('Major', 'major', 'straight', 96, 'pop2', 'Pop, starting on minor', 'vi IV I V'),
  progression('Major', 'major', 'straight', 112, 'fifties', 'Fifties', 'I vi IV V'),
  progression('Major', 'major', 'straight', 120, 'three', 'Three chords', 'I IV V IV'),
  progression('Major', 'mixolydian', 'straight', 112, 'rock', 'Rock', 'I bVII IV I'),
  progression('Major', 'major', 'ballad', 72, 'canon', 'Canon', 'I V vi iii IV I IV V'),
  progression('Minor', 'minor', 'straight', 100, 'epic', 'Minor pop', 'i bVI bIII bVII'),
  progression('Minor', 'minor', 'straight', 104, 'andalusian', 'Andalusian', 'i bVII bVI V'),
  progression('Minor', 'harmonic', 'ballad', 76, 'minorBallad', 'Minor ballad', 'i iv V7 i'),
  progression('Minor', 'dorian', 'straight', 104, 'dorian', 'Dorian groove', 'i7 IV7'),
  progression('Blues', 'blues', 'shuffle', 108, 'blues', '12-bar blues', 'I7 I7 I7 I7 IV7 IV7 I7 I7 V7 IV7 I7 V7'),
  progression('Blues', 'blues', 'shuffle', 108, 'quick', '12-bar blues, quick change', 'I7 IV7 I7 I7 IV7 IV7 I7 I7 V7 IV7 I7 V7'),
  progression('Blues', 'blues', 'shuffle', 92, 'minorBlues', 'Minor blues', 'i7 i7 i7 i7 iv7 iv7 i7 i7 bVI7 V7 i7 V7'),
  progression('Jazz', 'major', 'swing', 120, 'twoFive', 'Two five one', 'ii7 V7 Imaj7 Imaj7'),
  progression('Jazz', 'major', 'swing', 120, 'turnaround', 'Turnaround', 'Imaj7 vi7 ii7 V7'),
  progression('Jazz', 'harmonic', 'swing', 112, 'minorTwoFive', 'Minor two five one', 'iim7b5 V7 i7 i7'),
];
/** Such as "Pop: I V vi IV". Long ones are known by name alone. */
export const progressionLabel = ({ name, chords }: Progression) =>
  chords.split(' ').length > 8 ? name : `${name}: ${chords.replaceAll('b5', '♭5').replace(/b(?=[IV])/g, '♭').replaceAll(' ', ' – ')}`;

/** Both spellings where a key has two. */
export const KEYS = Array.from({ length: 12 }, (_, pitch) => {
  const name = pitchClassName(pitch);
  return { 'C♯': 'C♯ / D♭', 'E♭': 'D♯ / E♭', 'F♯': 'F♯ / G♭', 'A♭': 'G♯ / A♭', 'B♭': 'A♯ / B♭' }[name] ?? name;
});

export const findScale = (id: string) => SCALES.find((s) => s.id === id) ?? SCALES[0];
export const findProgression = (id: string) => PROGRESSIONS.find((p) => p.id === id) ?? PROGRESSIONS[0];

/** Modes and the like keep their capital: "D Dorian", but "D major". */
const scaleTitle = ({ name, group }: Scale) => (group === 'Modes' || name.startsWith('Phrygian') ? name : name.toLowerCase());

const marked = (pitch: number, scale: Scale) => ({
  root: pitch,
  notes: degrees(scale.up).map((d) => (pitch + d.semitones) % 12),
});

/** A note counted from the key note, before the octave is chosen. */
interface Placed {
  part: number;
  offset: number;
  at: number;
  beats: number;
  finger?: number;
}

export interface DrillOptions {
  /** 0 is C. */
  key: number;
  scale: string;
  drill: Drill;
  hands: Hands;
  octaves: number;
  /** Lowest and highest key on the player's keyboard. */
  range: [number, number];
}

export function makeDrill({ key, scale: id, drill, hands, octaves, range }: DrillOptions): Song {
  const scale = findScale(id);
  const what: Drill = scale.chords ? drill : 'scale';
  const tonic = tonicFor(key, scale);
  const chords = what === 'scale' ? [] : scaleChords(scale, tonic, what.endsWith('7'));
  const labels: Song['labels'] = [];
  /** Notes that move to another octave together. */
  const groups: Placed[][] = [];
  let at = 0;
  type Fingers = (hand: Hand, notes: number) => number[];
  const add = (group: Placed[], tones: number[], beats: number, fingers?: Fingers, left = tones.map((t) => t - 12)) => {
    const put = (part: number, offsets: number[]) => {
      const numbers = fingers?.(part ? 'left' : 'right', offsets.length);
      group.push(...offsets.map((offset, i) => ({ part, offset, at, beats, finger: numbers?.[i] })));
    };
    if (hands !== 'left') put(0, tones);
    // Alone, the left hand plays the same as the right.
    if (hands !== 'right') put(1, hands === 'left' ? tones : left);
    at += beats;
  };
  /** Holds a last note to the end of its bar. */
  const restOfBar = (least: number) => (Math.ceil((at + least) / 4 - 0.001) * 4) - at;

  if (what === 'scale') {
    const climb = (formula: string) => {
      const steps = degrees(formula).map((d) => d.semitones);
      return Array.from({ length: octaves }, (_, o) => steps.map((s) => s + 12 * o)).flat();
    };
    const line = [...climb(scale.up), 12 * octaves, ...climb(scale.down ?? scale.up).reverse()];
    const group: Placed[] = [];
    const beats = octaves > 1 ? 0.5 : 1;
    line.slice(0, -1).forEach((offset) => add(group, [offset], beats));
    add(group, [line.at(-1)!], restOfBar(1));
    for (const [part, hand] of [[0, 'right'], [1, 'left']] as const) {
      const fingers = scaleFingers(key, scale.id, hand, octaves);
      group.filter((n) => n.part === part).forEach((n, i) => (n.finger = fingers[i]));
    }
    groups.push(group);
  } else {
    const up: Chord[] = [...chords, { ...chords[0], root: 12 }];
    const arpeggio = what.startsWith('arpeggios');
    for (const { name, root, tones } of arpeggio ? up : [...up, ...chords.toReversed()]) {
      const group: Placed[] = [];
      labels.push({ time: at, text: name });
      if (arpeggio) {
        const rise = [...tones, 12];
        const steps = rise.map((_, i) => i);
        const play = (step: number, beats: number) =>
          add(group, [root + rise[step]], beats, (hand) => [arpeggioFingers((key + root) % 12, tones, hand)[step]]);
        for (const step of [...steps, ...steps.slice(1, -1).reverse()]) play(step, 0.5);
        // Three-note chords leave room to land on the root again.
        if (tones.length === 3) play(0, 1);
      } else {
        add(group, tones.map((t) => root + t), 2, (hand, notes) => chordFingers(notes, hand), [root - 12]);
      }
      groups.push(group);
    }
  }

  const [low, high] = range;
  const fits = (midi: number) => midi >= low && midi <= high;
  const place = (base: number) =>
    groups.flatMap((group) => {
      const midis = group.map((n) => base + n.offset);
      const [bottom, top] = [Math.min(...midis), Math.max(...midis)];
      // A chord off the end of a small keyboard moves an octave, so it can still be played.
      const move = groups.length === 1 ? 0 : top > high && bottom - 12 >= low ? -12 : bottom < low && top + 12 <= high ? 12 : 0;
      return group.map((n) => ({ ...n, midi: base + n.offset + move }));
    });
  const usual = hands === 'left' ? 47 : 60;
  const best = Array.from({ length: 9 }, (_, octave) => key + 12 * (octave + 1))
    .map((base) => {
      const notes = place(base);
      return { notes, missing: notes.filter((n) => !fits(n.midi)).length, away: Math.abs(base - usual) };
    })
    .reduce((a, b) => (b.missing < a.missing || (b.missing === a.missing && b.away < a.away) ? b : a));

  const bpm = 80;
  const beat = 60 / bpm;
  const label = DRILLS.find((d) => d.id === what)!.name.toLowerCase();
  return finishSong({
    title: `${tonicName(tonic)} ${scaleTitle(scale)}${what === 'scale' ? ' scale' : `, ${label}`}`,
    notes: best.notes.map(({ midi, at: start, beats, part, finger }) => ({
      midi, part, finger, time: start * beat, duration: beats * beat * 0.95, velocity: part === 0 ? 85 : 70,
    })),
    parts: ['Right hand', 'Left hand'],
    bars: Array.from({ length: Math.ceil(at / 4 - 0.001) }, (_, i) => i * 4 * beat),
    warnings: best.missing ? ['Not all of this fits on your keyboard, so the app plays the notes you do not have.'] : [],
    bpm,
    labels: labels.map((l) => ({ ...l, time: l.time * beat })),
    names: noteNames(tonic, scale, chords),
    scale: marked(key, scale),
  });
}

const KICK = 36;
const SNARE = 38;
const HAT = 42;
/** The second half of a swung beat. */
const LATE = 2 / 3;

interface Pattern {
  /** Drum, beat, loudness. */
  drums: [number, number, number][];
  /** Beat and length. */
  chords: [number, number][];
}
const PATTERNS: Record<Feel, Pattern> = {
  straight: {
    drums: [
      [KICK, 0, 100], [KICK, 2, 95], [KICK, 2.5, 75], [SNARE, 1, 90], [SNARE, 3, 95],
      ...[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b): [number, number, number] => [HAT, b, b % 1 ? 45 : 65]),
    ],
    chords: [[0, 1.4], [1.5, 0.9], [2.5, 1.4]],
  },
  ballad: {
    drums: [[KICK, 0, 85], [KICK, 2.5, 60], [SNARE, 2, 60], [HAT, 0, 45], [HAT, 1, 45], [HAT, 2, 45], [HAT, 3, 45]],
    chords: [[0, 3.9]],
  },
  swing: {
    drums: [
      [KICK, 0, 55], [KICK, 2, 45], [SNARE, 3 + LATE, 35],
      [HAT, 0, 60], [HAT, 1, 80], [HAT, 1 + LATE, 50], [HAT, 2, 60], [HAT, 3, 80], [HAT, 3 + LATE, 50],
    ],
    chords: [[0, 1.4], [1 + LATE, 1.8]],
  },
  shuffle: {
    drums: [
      [KICK, 0, 100], [KICK, 2, 95], [KICK, 1 + LATE, 60], [SNARE, 1, 90], [SNARE, 3, 95],
      ...[0, 1, 2, 3].flatMap((b): [number, number, number][] => [[HAT, b, 65], [HAT, b + LATE, 45]]),
    ],
    chords: [[0, 0.9], [1 + LATE, 0.6], [3, 0.5]],
  },
};

/** Puts a note in the octave that starts at the given key. */
const within = (from: number, pitch: number) => from + ((((pitch - from) % 12) + 12) % 12);
const CHORDS_FROM = 52;
const BASS_FROM = 33;

export interface BackingOptions {
  key: number;
  scale: string;
  progression: string;
  band: Band;
}

/** About how long a backing track runs before it starts again, in seconds. */
const LENGTH = 360;

export function makeBacking({ key, scale: scaleId, progression: id, band }: BackingOptions): Song {
  const { name, group, chords: roman, scale: suits, feel, bpm } = findProgression(id);
  const scale = findScale(scaleId);
  const tonic = tonicFor(key, scale);
  // Pentatonic and blues scales are meant to be played over the usual blues chords.
  const asWritten = scaleId === suits || (group === 'Blues' && scale.group === 'Pentatonic and blues');
  const written = romanChords(roman, tonic);
  const chords = asWritten ? written : chordsInScale(roman, tonic, scale);
  const pattern = PATTERNS[feel];
  const beat = 60 / bpm;
  const count = Math.ceil(LENGTH / (4 * beat) / chords.length) * chords.length;
  const notes: SongNote[] = [];
  const labels: Song['labels'] = [];
  for (let bar = 0; bar < count; bar++) {
    const { root, tones, name: text } = chords[bar % chords.length];
    const next = chords[(bar + 1) % chords.length];
    const add = (voice: SongNote['voice'], midi: number, at: number, beats: number, velocity: number) =>
      notes.push({ midi, time: (bar * 4 + at) * beat, duration: beats * beat, velocity, part: 0, voice });
    if (bar === 0 || chords[(bar - 1) % chords.length].name !== text) {
      labels.push({ time: bar * 4 * beat, text });
    }
    if (band.drums) for (const [drum, at, loud] of pattern.drums) add('drums', drum, at, 0.1, loud);
    if (band.chords) {
      for (const [at, beats] of pattern.chords) {
        for (const t of tones) add('chords', within(CHORDS_FROM, key + root + t), at, beats, 88);
      }
    }
    if (band.bass) {
      const low = within(BASS_FROM, key + root);
      const [, third, fifth] = tones;
      if (feel === 'swing') {
        // Walks through the chord, then steps into the next one from just above or below.
        const target = within(BASS_FROM, key + next.root);
        const step = target > low + fifth ? target - 1 : target + 1;
        [low, low + third, low + fifth, step].forEach((m, i) => add('bass', m, i, 0.9, 85));
      } else if (feel === 'shuffle') {
        [low, low + third, low + fifth, low + (third === 4 ? 9 : tones[3] ?? 12)].forEach((m, i) => add('bass', m, i, 0.85, 90));
      } else if (feel === 'ballad') {
        add('bass', low, 0, 1.9, 80);
        add('bass', low + fifth, 2, 1.9, 72);
      } else {
        for (const [at, beats] of [[0, 1.4], [1.5, 0.45], [2, 1.4], [3.5, 0.45]]) add('bass', low, at, beats, 88);
      }
    }
  }
  const spelled = noteNames(tonic, scale, chords);
  const marks = marked(key, scale);
  return {
    title: `${name} in ${tonicName(tonic)}`,
    notes: notes.sort((a, b) => a.time - b.time || a.midi - b.midi),
    duration: count * 4 * beat,
    parts: [],
    bars: Array.from({ length: count }, (_, i) => i * 4 * beat),
    warnings: [],
    bpm,
    labels,
    names: spelled,
    scale: marks,
    backing: {
      section: chords.length,
      label: chords.every((c, i) => c.name === written[i].name) ? progressionLabel(findProgression(id)) : `${name}, ${scaleTitle(scale)}`,
      about: `Chords: ${[...new Set(chords.map((c) => c.name))].join(', ')}. Scale: ${marks.notes.map((n) => spelled[n]).join(' ')}`,
    },
  };
}
