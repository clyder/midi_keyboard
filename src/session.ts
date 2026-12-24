import type { Song, SongNote } from './song';

/**
 * listen: the app plays everything.
 * wait:   the song stops at each note until the right keys are pressed.
 * play:   the song keeps going and timing is scored.
 */
export type Mode = 'listen' | 'wait' | 'play';
export type NoteState = 'auto' | 'skipped' | 'pending' | 'perfect' | 'good' | 'missed';
export type Judgement = 'perfect' | 'good' | 'wrong' | 'ignored';

export interface SessionNote extends SongNote {
  state: NoteState;
}
export interface AutoNote {
  note: SessionNote;
  /** Real seconds from now until the note should sound. */
  delay: number;
}
export interface Score {
  perfect: number;
  good: number;
  missed: number;
  wrong: number;
  streak: number;
  bestStreak: number;
}

/** Timing windows in real seconds, so slowing a song down makes it easier. */
export const PERFECT_WINDOW = 0.07;
export const GOOD_WINDOW = 0.18;
/** In wait mode a note may be played this early. */
const EARLY_WINDOW = 0.5;
/** Notes this close together count as one chord. */
const CHORD_SPREAD = 0.05;
/** Auto-played notes are handed to the audio clock this far ahead, for steady timing. */
const LOOKAHEAD = 0.06;
const LEAD_IN = 2;
/** Played files are rarely exact, so a note just before a bar line belongs to the next bar. */
const BAR_SLACK = 0.03;

/** A stretch of the song to repeat, in song seconds. */
export interface Loop {
  start: number;
  end: number;
}

/** The stretch covered by some bars, counted from 1 and including the last. */
export function loopBars(song: Song, first: number, last: number): Loop {
  return { start: song.bars[first - 1], end: song.bars[last] ?? song.duration + 1 };
}

export interface SessionOptions {
  mode: Mode;
  parts: number[];
  speed: number;
  /** Lowest and highest key on the player's keyboard. */
  range: [number, number];
  loop?: Loop | null;
}

const emptyScore = (): Score => ({ perfect: 0, good: 0, missed: 0, wrong: 0, streak: 0, bestStreak: 0 });

/** Follows a song and scores what is played. Knows nothing about audio or the screen. */
export class Session {
  readonly notes: SessionNote[];
  readonly mode: Mode;
  speed: number;
  position: number;
  waiting = false;
  finished = false;
  score = emptyScore();
  readonly loop: Loop | null;
  /** Accuracy of each finished round of the loop. Null if nothing was scored. */
  readonly rounds: (number | null)[] = [];
  private nextAuto = 0;
  private nextPending = 0;

  constructor(
    readonly song: Song,
    options: SessionOptions,
  ) {
    this.mode = options.mode;
    this.speed = options.speed;
    this.loop = options.loop ?? null;
    const [low, high] = options.range;
    this.notes = song.notes.map((n) => ({
      ...n,
      // Notes the player's keyboard does not have are played for them.
      state:
        options.mode !== 'listen' && options.parts.includes(n.part) && n.midi >= low && n.midi <= high
          ? 'pending'
          : 'auto',
    }));
    this.position = 0;
    this.seek(0);
  }

  /** Whether a note is part of what is being played. */
  includes(note: SongNote): boolean {
    const { loop } = this;
    return !loop || (note.time >= loop.start - BAR_SLACK && note.time < loop.end - BAR_SLACK);
  }

  private get begin() {
    return this.loop?.start ?? 0;
  }

  get practised(): number {
    return this.notes.filter((n) => n.state !== 'auto' && this.includes(n)).length;
  }

  get accuracy(): number | null {
    const { perfect, good, missed, wrong } = this.score;
    const total = perfect + good + missed + wrong;
    return total === 0 ? null : (perfect + good) / total;
  }

  /** Jumps to a time and starts a fresh score from there. */
  seek(time: number) {
    const end = this.loop?.end ?? Infinity;
    this.position =
      time <= this.begin || time >= end
        ? this.begin - LEAD_IN * this.speed
        : Math.min(time, this.song.duration);
    this.score = emptyScore();
    this.finished = false;
    this.waiting = false;
    for (const n of this.notes) {
      if (n.state !== 'auto') n.state = n.time >= this.position && this.includes(n) ? 'pending' : 'skipped';
    }
    const first = this.notes.findIndex((n) => n.time >= this.position);
    this.nextAuto = first < 0 ? this.notes.length : first;
    this.nextPending = this.nextAuto;
  }

  /** Moves the song on by some real seconds and returns the notes the app should play. */
  advance(realSeconds: number): AutoNote[] {
    if (this.finished) return [];
    let target = this.position + realSeconds * this.speed;
    if (this.mode === 'wait') {
      const next = this.firstPending();
      this.waiting = !!next && target >= next.time;
      if (next && this.waiting) target = Math.max(this.position, next.time);
    }
    this.position = target;

    if (this.mode === 'play') {
      const late = this.position - GOOD_WINDOW * this.speed;
      for (let n = this.firstPending(); n && n.time < late; n = this.firstPending()) {
        n.state = 'missed';
        this.score.missed++;
        this.score.streak = 0;
      }
    }

    const due: AutoNote[] = [];
    const limit = this.mode === 'wait' ? this.position : this.position + LOOKAHEAD * this.speed;
    while (this.nextAuto < this.notes.length) {
      const note = this.notes[this.nextAuto];
      // While waiting, the accompaniment holds back so it lands with the player.
      if (this.waiting ? note.time >= limit : note.time > limit) break;
      if (note.state === 'auto' && this.includes(note)) due.push({ note, delay: Math.max(0, (note.time - this.position) / this.speed) });
      this.nextAuto++;
    }

    if (this.loop) {
      // In time, leave room for a late last note before going round again.
      const grace = this.mode === 'play' ? GOOD_WINDOW * this.speed : 0;
      const end = Math.min(this.loop.end, this.song.duration);
      if (this.position > end + grace && !this.firstPending()) {
        this.rounds.push(this.accuracy);
        this.seek(this.loop.start);
      }
    } else if (this.position >= this.song.duration + 0.5 * this.speed && !this.firstPending()) this.finished = true;
    return due;
  }

  press(midi: number): Judgement {
    if (this.mode === 'listen' || this.finished) return 'ignored';
    const first = this.firstPending();
    if (!first) return 'ignored';
    return this.mode === 'wait' ? this.pressWaiting(midi, first) : this.pressInTime(midi, first);
  }

  /** The keys the player should press now, while the song waits. */
  expected(): SessionNote[] {
    const first = this.firstPending();
    return first && this.waiting ? this.chordAt(first) : [];
  }

  private pressWaiting(midi: number, first: SessionNote): Judgement {
    const early = (first.time - this.position) / this.speed > EARLY_WINDOW;
    const match = this.chordAt(first).find((n) => n.midi === midi);
    if (early) return 'ignored';
    if (!match) return this.wrong();
    return this.hit(match, 'good');
  }

  private pressInTime(midi: number, first: SessionNote): Judgement {
    const window = GOOD_WINDOW * this.speed;
    if (this.position < first.time - window && this.score.streak === 0 && this.position < this.begin) return 'ignored';
    let best: SessionNote | undefined;
    for (let i = this.nextPending; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.time > this.position + window) break;
      if (n.state !== 'pending' || n.midi !== midi) continue;
      if (!best || Math.abs(n.time - this.position) < Math.abs(best.time - this.position)) best = n;
    }
    if (!best) return this.wrong();
    const off = Math.abs(best.time - this.position) / this.speed;
    return this.hit(best, off <= PERFECT_WINDOW ? 'perfect' : 'good');
  }

  private hit(note: SessionNote, state: 'perfect' | 'good'): Judgement {
    note.state = state;
    this.score[state]++;
    this.score.streak++;
    this.score.bestStreak = Math.max(this.score.bestStreak, this.score.streak);
    return state;
  }

  private wrong(): Judgement {
    this.score.wrong++;
    this.score.streak = 0;
    return 'wrong';
  }

  private chordAt(first: SessionNote): SessionNote[] {
    const chord: SessionNote[] = [];
    for (let i = this.nextPending; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.time > first.time + CHORD_SPREAD) break;
      if (n.state === 'pending') chord.push(n);
    }
    return chord;
  }

  private firstPending(): SessionNote | undefined {
    while (this.nextPending < this.notes.length && this.notes[this.nextPending].state !== 'pending') {
      this.nextPending++;
    }
    return this.notes[this.nextPending];
  }
}
