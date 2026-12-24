import { finishSong, type Song, type SongNote } from './song';

/** "E4:1.5" is an E in octave 4 lasting one and a half beats; "C3+E3:2" is a chord. */
function voice(line: string, part: number, bpm: number): SongNote[] {
  const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const beat = 60 / bpm;
  let at = 0;
  return line
    .trim()
    .split(/\s+/)
    .flatMap((token) => {
      const [pitches, beats = '1'] = token.split(':');
      const time = at * beat;
      at += Number(beats);
      return pitches.split('+').map((p) => ({
        midi: 12 * (Number(p.slice(1)) + 1) + steps[p[0]],
        time,
        duration: Number(beats) * beat * 0.95,
        velocity: part === 0 ? 85 : 65,
        part,
      }));
    });
}

function make(title: string, bpm: number, right: string, left: string): Song {
  const notes = [...voice(right, 0, bpm), ...voice(left, 1, bpm)];
  const end = Math.max(...notes.map((n) => n.time));
  const bar = (4 * 60) / bpm;
  const bars = Array.from({ length: Math.floor(end / bar + 0.001) + 1 }, (_, i) => i * bar);
  return finishSong({ title, notes, parts: ['Right hand', 'Left hand'], bars, warnings: [] });
}

const odeA = 'E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4';
const odeALeft = 'C3:4 G2:4 C3:4';
const twinkleA = 'C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2';
const twinkleALeft = 'C3:4 F3:2 C3:2 F3:2 C3:2 G2:2 C3:2';
const twinkleB = 'G4 G4 F4 F4 E4 E4 D4:2';
const twinkleBLeft = 'C3:2 F3:2 C3:2 G2:2';

export const PRACTICE_SONGS: Song[] = [
  make(
    'C major scale',
    80,
    'C4 D4 E4 F4 G4 A4 B4 C5 C5 B4 A4 G4 F4 E4 D4 C4:2',
    'C3 D3 E3 F3 G3 A3 B3 C4 C4 B3 A3 G3 F3 E3 D3 C3:2',
  ),
  make(
    'Twinkle, Twinkle, Little Star',
    96,
    [twinkleA, twinkleB, twinkleB, twinkleA].join(' '),
    [twinkleALeft, twinkleBLeft, twinkleBLeft, twinkleALeft].join(' '),
  ),
  make(
    'Ode to Joy (Beethoven)',
    108,
    `${odeA} E4:1.5 D4:0.5 D4:2 ${odeA} D4:1.5 C4:0.5 C4:2
     D4 D4 E4 C4 D4 E4:0.5 F4:0.5 E4 C4 D4 E4:0.5 F4:0.5 E4 D4 C4 D4 G3:2
     ${odeA} D4:1.5 C4:0.5 C4:2`,
    `${odeALeft} C3:2 G2:2 ${odeALeft} G2:2 C3:2
     G2:4 G2:4 G2:4 A2:2 G2:2
     ${odeALeft} G2:2 C3:2`,
  ),
];
