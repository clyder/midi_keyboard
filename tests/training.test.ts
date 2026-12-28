import { describe, expect, it } from 'vitest';
import { Session } from '../src/session';
import { SCALES, noteNames, romanChords, scaleChords, tonicFor } from '../src/theory';
import { DRILLS, PROGRESSIONS, findScale, makeBacking, makeDrill, progressionLabel, type DrillOptions } from '../src/training';

const full: [number, number] = [21, 108];
const drill = (o: Partial<DrillOptions>) =>
  makeDrill({ key: 0, scale: 'major', drill: 'scale', hands: 'right', octaves: 1, range: full, ...o });
const midis = (o: Partial<DrillOptions>) => drill(o).notes.map((n) => n.midi);
const names = (key: number, id: string) => {
  const scale = findScale(id);
  return noteNames(tonicFor(key, scale), scale, []);
};
const chordNames = (key: number, id: string, sevenths = false) => {
  const scale = findScale(id);
  return scaleChords(scale, tonicFor(key, scale), sevenths).map((c) => c.name).join(' ');
};

describe('scales', () => {
  it('go up and down', () => {
    expect(midis({})).toEqual([60, 62, 64, 65, 67, 69, 71, 72, 71, 69, 67, 65, 64, 62, 60]);
    expect(midis({ key: 9, scale: 'blues' })).toEqual([57, 60, 62, 63, 64, 67, 69, 67, 64, 63, 62, 60, 57]);
    expect(midis({ key: 9, scale: 'melodic' })).toEqual([57, 59, 60, 62, 64, 66, 68, 69, 67, 65, 64, 62, 60, 59, 57]);
    expect(midis({ octaves: 2 })).toHaveLength(29);
  });
  it('are spelled the way they are written', () => {
    expect(names(10, 'major')[3]).toBe('E♭');
    expect(names(1, 'major')[1]).toBe('D♭');
    expect(names(1, 'minor')[1]).toBe('C♯');
    expect(names(3, 'minor')[6]).toBe('G♭');
    expect(names(6, 'major')[5]).toBe('E♯');
    expect(drill({ key: 8, scale: 'minor' }).title).toBe('G♯ natural minor scale');
    expect(drill({ key: 2, scale: 'dorian', drill: 'chords' }).title).toBe('D Dorian, chords');
  });
});

describe('chords', () => {
  it('belong to the scale', () => {
    expect(chordNames(0, 'major')).toBe('C Dm Em F G Am B°');
    expect(chordNames(0, 'major', true)).toBe('Cmaj7 Dm7 Em7 Fmaj7 G7 Am7 Bm7♭5');
    expect(chordNames(9, 'harmonic', true)).toBe('Am(maj7) Bm7♭5 C+maj7 Dm7 E7 Fmaj7 G♯°7');
    expect(chordNames(9, 'minorPentatonic')).toBe('Am B° C Dm Em F G');
    expect(chordNames(4, 'blues', true)).toBe('E7 A7 B7');
    expect(romanChords('ii7 bVII iim7b5', { letter: 0, pitch: 0 }).map((c) => c.name)).toEqual(['Dm7', 'B♭', 'Dm7♭5']);
  });
  it('all have a name in every key', () => {
    for (const scale of SCALES) {
      for (let key = 0; key < 12; key++) {
        for (const sevenths of [false, true]) {
          for (const c of scaleChords(scale, tonicFor(key, scale), sevenths)) expect(c.name).not.toContain('undefined');
        }
      }
    }
  });
  it('become arpeggios that fill the bar', () => {
    expect(midis({ drill: 'arpeggios' }).slice(0, 7)).toEqual([60, 64, 67, 72, 67, 64, 60]);
    expect(midis({ drill: 'arpeggios7' }).slice(0, 8)).toEqual([60, 64, 67, 71, 72, 71, 67, 64]);
    const { bars, labels } = drill({ drill: 'arpeggios' });
    expect(labels!.map((l) => l.time)).toEqual(bars);
  });
});

it('puts exercises where they fit the keyboard', () => {
  for (const scale of SCALES) {
    for (let key = 0; key < 12; key++) {
      for (const hands of ['right', 'left'] as const) {
        for (const { id } of DRILLS) {
          const { notes, warnings } = drill({ key, scale: scale.id, drill: id, hands, range: [48, 72] });
          const outside = notes.filter((n) => n.midi < 48 || n.midi > 72);
          // One octave and a wide chord can need more than two octaves; then the app says so.
          expect(outside.length > 0, `${key} ${scale.id} ${id}`).toBe(warnings.length > 0);
          if (id === 'scale') expect(outside).toHaveLength(0);
        }
        expect(drill({ key, scale: scale.id, drill: 'chords', hands, octaves: 1, range: [36, 84] }).warnings).toEqual([]);
      }
    }
  }
});

describe('backing tracks', () => {
  const band = { chords: true, bass: true, drums: true };
  it('follow the chords', () => {
    const song = makeBacking({ key: 7, scale: 'major', progression: 'pop', band });
    expect(song.labels!.slice(0, 5).map((l) => l.text)).toEqual(['G', 'D', 'Em', 'C', 'G']);
    expect(song.bars.length % 4).toBe(0);
    const bar = 2.4;
    const second = song.notes.filter((n) => n.voice === 'chords' && n.time >= bar && n.time < 2 * bar);
    expect(new Set(second.map((n) => n.midi % 12))).toEqual(new Set([2, 6, 9]));
  });
  it('change their chords with the scale', () => {
    const played = (scale: string, id = 'pop', key = 0) => {
      const song = makeBacking({ key, scale, progression: id, band });
      return song.labels!.slice(0, 4).map((l) => l.text).join(' ');
    };
    expect(played('major')).toBe('C G Am F');
    expect(played('minor')).toBe('Cm Gm A♭ Fm');
    expect(played('minorPentatonic')).toBe('Cm Gm A♭ Fm');
    expect(played('majorPentatonic')).toBe('C G Am F');
    expect(played('dorian')).toBe('Cm Gm A° F');
    expect(played('blues')).toBe('C7 G7 Am F7');
    expect(played('chromatic')).toBe('C G Am F');
    expect(played('minor', 'twoFive').startsWith('Dm7♭5 Gm7 Cm7')).toBe(true);
    expect(played('major', 'epic')).toBe('C Am Em B°');
    // The usual scales for a blues keep its chords.
    expect(played('minorPentatonic', 'blues', 9)).toBe('A7 D7 A7 E7');
    expect(played('minor', 'blues', 9)).toBe('Am7 Dm7 Am7 Em7');
  });
  it('work with every scale and say what they play', () => {
    for (const p of PROGRESSIONS) for (const s of SCALES) for (let key = 0; key < 12; key++) {
      const song = makeBacking({ key, scale: s.id, progression: p.id, band });
      expect(song.labels!.every((l) => l.text && !l.text.includes('undefined'))).toBe(true);
      expect(song.notes.every((n) => Number.isFinite(n.midi) && Number.isFinite(n.time))).toBe(true);
    }
    const { label, about } = makeBacking({ key: 0, scale: 'minor', progression: 'pop', band }).backing!;
    expect(label).toBe('Pop, natural minor');
    expect(about).toBe('Chords: Cm, Gm, A♭, Fm. Scale: C D E♭ F G A♭ B♭');
  });
  it('can leave out players, and score nothing', () => {
    for (const p of PROGRESSIONS) {
      for (let key = 0; key < 12; key++) {
        const song = makeBacking({ key, scale: p.scale, progression: p.id, band: { ...band, chords: false } });
        expect(new Set(song.notes.map((n) => n.voice))).toEqual(new Set(['bass', 'drums']));
        expect(song.notes.every((n) => Number.isFinite(n.midi) && n.time + n.duration <= song.duration + 0.01)).toBe(true);
        expect(progressionLabel(p)).not.toMatch(/b[VI]/);
      }
    }
    const silent = makeBacking({ key: 0, scale: 'major', progression: 'pop', band: { chords: false, bass: false, drums: false } });
    const s = new Session(silent, { mode: 'listen', parts: [], speed: 1, range: full });
    expect(s.advance(0.1)).toEqual([]);
    expect(s.finished).toBe(false);
    expect(s.practised).toBe(0);
  });
});
