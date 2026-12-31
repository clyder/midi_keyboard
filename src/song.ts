export interface SongNote {
  midi: number;
  /** Start, in seconds at 100% speed. */
  time: number;
  /** Length, in seconds at 100% speed. */
  duration: number;
  /** 0-127 */
  velocity: number;
  /** Index into Song.parts. */
  part: number;
  /** Played by the backing band instead of the chosen instrument. Drums use General MIDI numbers. */
  voice?: 'chords' | 'bass' | 'drums';
  /** The finger to play it with, from 1 (thumb) to 5 (little finger). */
  finger?: number;
}

export interface Song {
  title: string;
  notes: SongNote[];
  /** Hands or instruments that can be practised separately. */
  parts: string[];
  /** Start time of each bar, in seconds. */
  bars: number[];
  duration: number;
  /** Things in the file that could not be followed, in plain words. */
  warnings: string[];
  /** Beats a minute at 100% speed, if it is the same all the way through. */
  bpm?: number;
  /** Chord names to show, in order. */
  labels?: { time: number; text: string }[];
  /** What to call each of the twelve notes in this key. */
  names?: string[];
  /** Notes to mark on the keys, as pitches from 0 (C) to 11 (B). */
  scale?: { root: number; notes: number[] };
  /** Set for a track to play along with: nothing is scored, and it starts again at the end. */
  backing?: {
    /** Bars before the chords repeat. */
    section: number;
    /** What to call the progression in this scale. */
    label: string;
    /** Its chords and the notes of the scale, in words. */
    about: string;
  };
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export const isBlack = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);
export const pitchClassName = (midi: number) => NAMES[midi % 12];
export const noteName = (midi: number) => NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

export function finishSong(song: Omit<Song, 'duration'>): Song {
  const notes = song.notes
    .filter((n) => n.midi >= 0 && n.midi <= 127)
    .sort((a, b) => a.time - b.time || a.midi - b.midi);
  if (notes.length === 0) throw new Error('This file has no notes to play.');
  const duration = notes.reduce((end, n) => Math.max(end, n.time + n.duration), 0);
  return { ...song, notes, duration };
}

/** Which parts to practise when a song is first opened. */
export function defaultParts(song: Song): number[] {
  const all = song.parts.map((_, i) => i);
  if (all.length <= 2) return all;
  const named = all.filter((i) => /piano|\bleft\b|\bright\b/i.test(song.parts[i]));
  if (named.length > 0 && named.length <= 2) return named;
  const counts = all.map((i) => song.notes.filter((n) => n.part === i).length);
  return [counts.indexOf(Math.max(...counts))];
}
