import { describe, expect, it } from 'vitest';
import { Session, loopBars, type Mode } from '../src/session';
import { PRACTICE_SONGS } from '../src/practiceSongs';
import { finishSong } from '../src/song';

const note = (midi: number, time: number, part = 0) => ({ midi, time, duration: 0.4, velocity: 80, part });
const song = finishSong({
  title: 't',
  parts: ['R', 'L'],
  bars: [0],
  warnings: [],
  notes: [note(60, 0), note(64, 1), note(67, 1), note(72, 2), note(48, 0, 1), note(43, 1, 1)],
});
const start = (mode: Mode, parts = [0], speed = 1, range: [number, number] = [21, 108]) =>
  new Session(song, { mode, parts, speed, range });
const run = (s: Session, seconds: number) => {
  const out: number[] = [];
  for (let i = 0; i < Math.round(seconds * 100); i++) out.push(...s.advance(0.01).map((a) => a.note.midi));
  return out;
};

describe('listen mode', () => {
  it('plays every note once and finishes', () => {
    const s = start('listen');
    expect(run(s, 6).sort()).toEqual([43, 48, 60, 64, 67, 72]);
    expect(s.finished).toBe(true);
    expect(s.accuracy).toBeNull();
  });
});

describe('wait mode', () => {
  it('stops until the whole chord is played, and holds the accompaniment', () => {
    const s = start('wait');
    expect(run(s, 5)).toEqual([]);
    expect(s.position).toBe(0);
    expect(s.expected().map((n) => n.midi)).toEqual([60]);
    expect(s.press(61)).toBe('wrong');
    expect(s.press(60)).toBe('good');
    expect(run(s, 3)).toEqual([48]);
    expect(s.position).toBe(1);
    s.press(67);
    run(s, 1);
    expect(s.position).toBe(1);
    s.press(64);
    run(s, 3);
    s.press(72);
    run(s, 3);
    expect(s.finished).toBe(true);
    expect(s.accuracy).toBeCloseTo(4 / 5);
  });
  it('does not get stuck on notes the keyboard does not have', () => {
    const s = start('wait', [0], 1, [21, 70]);
    run(s, 3);
    s.press(60);
    run(s, 2);
    s.press(64);
    s.press(67);
    expect(run(s, 3)).toContain(72);
    expect(s.finished).toBe(true);
  });
});

describe('play mode', () => {
  it('grades timing and counts misses and wrong notes', () => {
    const s = start('play');
    run(s, 2.02);
    expect(s.press(60)).toBe('perfect');
    run(s, 0.85);
    expect(s.press(64)).toBe('good');
    expect(s.press(50)).toBe('wrong');
    run(s, 5);
    expect(s.score).toMatchObject({ perfect: 1, good: 1, wrong: 1, missed: 2, bestStreak: 2, streak: 0 });
    expect(s.accuracy).toBeCloseTo(2 / 5);
    expect(s.finished).toBe(true);
  });
  it('measures timing in real time when slowed down', () => {
    const s = start('play', [0], 0.5);
    run(s, 2.15);
    expect(s.press(60)).toBe('good');
  });
  it('restarts the score from the point jumped to', () => {
    const s = start('play');
    run(s, 6);
    s.seek(1.5);
    expect(s.score.missed).toBe(0);
    expect(run(s, 0.5)).toEqual([]);
    expect(s.press(72)).toBe('perfect');
    expect(s.accuracy).toBe(1);
  });
});

describe('looping', () => {
  const bars = finishSong({
    title: 't', parts: ['R', 'L'], bars: [0, 1, 2, 3], warnings: [],
    // The third note is slightly early, as in files recorded by hand.
    notes: [note(60, 0), note(62, 1), note(64, 1.99), note(65, 3), note(40, 1, 1), note(41, 2, 1)],
  });
  const looped = (mode: Mode) =>
    new Session(bars, { mode, parts: [0], speed: 1, range: [21, 108], loop: loopBars(bars, 2, 2) });

  it('repeats only the chosen bars and scores each round', () => {
    const s = looped('play');
    expect(s.practised).toBe(1);
    expect(s.position).toBe(-1);
    run(s, 2);
    expect(s.press(62)).toBe('perfect');
    const played = run(s, 1.3);
    expect(played).toEqual([]);
    expect(s.rounds).toEqual([1]);
    expect(s.score.perfect).toBe(0);
    expect(run(s, 3.2)).toEqual([40]);
    expect(s.rounds).toEqual([1, 0]);
    expect(s.finished).toBe(false);
  });
  it('waits for the player in every round', () => {
    const s = looped('wait');
    for (let i = 1; i <= 3; i++) {
      run(s, 5);
      expect(s.rounds).toHaveLength(i - 1);
      expect(s.press(62)).toBe('good');
      run(s, 1.1);
      expect(s.rounds).toHaveLength(i);
    }
  });
  it('listens in a loop, includes early notes, and stays inside when jumping', () => {
    const s = new Session(bars, { mode: 'listen', parts: [], speed: 1, range: [21, 108], loop: loopBars(bars, 3, 4) });
    expect(run(s, 4)).toEqual([64, 41, 65]);
    s.seek(0.2);
    expect(s.position).toBe(0);
    run(s, 20);
    expect(s.rounds.length).toBeGreaterThan(3);
  });
});

it('practice songs keep both hands the same length', () => {
  for (const p of PRACTICE_SONGS) {
    const end = (part: number) =>
      Math.max(...p.notes.filter((n) => n.part === part).map((n) => n.time + n.duration / 0.95));
    expect(end(0), p.title).toBeCloseTo(end(1), 5);
  }
});
