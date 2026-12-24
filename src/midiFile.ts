import * as tonejsMidi from '@tonejs/midi';
import { finishSong, type Song, type SongNote } from './song';

// The package is CommonJS, so where the class lands depends on the bundler.
const Midi = (tonejsMidi.Midi ??
  (tonejsMidi as unknown as { default: typeof tonejsMidi }).default.Midi) as typeof tonejsMidi.Midi;

const MIDDLE_C = 60;

export function parseMidi(data: ArrayBuffer | Uint8Array, title: string): Song {
  let midi: InstanceType<typeof Midi>;
  try {
    midi = new Midi(data);
  } catch {
    throw new Error('This does not look like a valid MIDI file.');
  }

  const warnings: string[] = [];
  const tracks = midi.tracks.filter((t) => t.notes.length > 0 && t.channel !== 9);
  if (midi.tracks.some((t) => t.notes.length > 0 && t.channel === 9)) {
    warnings.push('The drum track was left out.');
  }

  const read = (track: (typeof tracks)[number], partOf: (midi: number) => number): SongNote[] =>
    track.notes.map((n) => ({
      midi: n.midi,
      time: n.time,
      duration: Math.max(n.duration, 0.05),
      velocity: Math.max(1, Math.round(n.velocity * 127)),
      part: partOf(n.midi),
    }));

  let parts: string[];
  let notes: SongNote[];
  if (tracks.length === 1) {
    const found = read(tracks[0], (m) => (m >= MIDDLE_C ? 0 : 1));
    const right = found.some((n) => n.part === 0);
    const left = found.some((n) => n.part === 1);
    if (right && left) {
      parts = ['Right hand', 'Left hand'];
      notes = found;
      warnings.push('The file has one track, so hands are split at middle C.');
    } else {
      parts = [right ? 'Right hand' : 'Left hand'];
      notes = found.map((n) => ({ ...n, part: 0 }));
    }
  } else {
    let ordered = tracks;
    parts = tracks.map((t, i) => t.name.trim() || t.instrument.name || `Track ${i + 1}`);
    if (tracks.length === 2) {
      const average = (t: (typeof tracks)[number]) =>
        t.notes.reduce((sum, n) => sum + n.midi, 0) / t.notes.length;
      // Prefer the file's own labels, then fall back to which track sits higher.
      const labelledLeftFirst = /\bleft\b/i.test(parts[0]) || /\bright\b/i.test(parts[1]);
      const labelledRightFirst = /\bright\b/i.test(parts[0]) || /\bleft\b/i.test(parts[1]);
      const swap = labelledLeftFirst || (!labelledRightFirst && average(tracks[0]) < average(tracks[1]));
      ordered = swap ? [tracks[1], tracks[0]] : tracks;
      parts = ['Right hand', 'Left hand'];
    }
    notes = ordered.flatMap((t, i) => read(t, () => i));
  }

  return finishSong({
    title: midi.name.trim() || title,
    notes,
    parts,
    bars: barTimes(midi),
    warnings,
  });
}

function barTimes(midi: InstanceType<typeof Midi>): number[] {
  const { ppq, timeSignatures } = midi.header;
  const changes = timeSignatures.map((s) => ({ ticks: s.ticks, sig: s.timeSignature }));
  if (changes.length === 0 || changes[0].ticks > 0) changes.unshift({ ticks: 0, sig: [4, 4] });
  const bars: number[] = [];
  changes.forEach((change, i) => {
    const until = changes[i + 1]?.ticks ?? midi.durationTicks + 1;
    const length = (ppq * 4 * change.sig[0]) / change.sig[1];
    if (!(length > 0)) return;
    for (let t = change.ticks; t < until; t += length) bars.push(midi.header.ticksToSeconds(t));
  });
  return bars;
}
