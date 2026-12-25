import { Instrument, type SmplrPreset, type SmplrRegion } from 'smplr';
import type { InstrumentChoice } from './instruments';

/** Instruments made from the player's own recordings. */
export const OWN_GROUP = 'Your sounds';
export const isSoundFile = (file: File) => file.type.startsWith('audio/') && !/midi?$/.test(file.type)
  || /\.(wav|wave|mp3|ogg|flac|m4a|aac|aiff?)$/i.test(file.name);

export interface OwnSound {
  fileName: string;
  /** The recording as it was opened. */
  data: ArrayBuffer;
  /** The key that plays the recording unchanged. */
  note: number;
  /** Puts a recording that is between two keys in tune. */
  cents: number;
  /** The part to repeat while the key is held, in seconds, if the file has one. */
  loop?: [start: number, end: number];
}

export interface OwnInstrument {
  id: string;
  name: string;
  sounds: OwnSound[];
  /** Whether keys without a recording play the nearest one, higher or lower. */
  stretch: boolean;
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Finds a note such as C4, F#3 or Bb2 in a file name. Middle C is C4. */
export function noteFromName(fileName: string): number | null {
  const base = fileName.replace(/\.[^.]+$/, '');
  const found = [...base.matchAll(/(?<![a-z0-9])([A-G])(##?|♯|s(?=-?\d)|b|♭)?(-?\d)(?!\d)/gi)].at(-1);
  if (!found) return null;
  const shift = !found[2] ? 0 : /b|♭/i.test(found[2]) ? -1 : 1;
  const midi = LETTERS[found[1].toUpperCase()] + shift + 12 * (Number(found[3]) + 1);
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** Reads the note and loop that samplers store in the "smpl" part of a WAV file. */
export function readWavInfo(data: ArrayBuffer): { note?: number; loop?: [number, number] } {
  const view = new DataView(data);
  const tag = (at: number) => String.fromCharCode(...new Uint8Array(data, at, 4));
  if (data.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return {};
  let rate = 0;
  for (let at = 12; at + 8 <= data.byteLength; ) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (body + size > data.byteLength) break;
    if (tag(at) === 'fmt ' && size >= 16) rate = view.getUint32(body + 4, true);
    if (tag(at) === 'smpl' && size >= 36) {
      const note = view.getUint32(body + 12, true);
      const loops = view.getUint32(body + 28, true);
      const info: ReturnType<typeof readWavInfo> = note <= 127 ? { note } : {};
      if (loops > 0 && size >= 60 && rate > 0) {
        const start = view.getUint32(body + 44, true);
        const end = view.getUint32(body + 48, true) + 1;
        if (end > start) info.loop = [start / rate, end / rate];
      }
      return info;
    }
    at = body + size + (size % 2);
  }
  return {};
}

/** The pitch of a recording as a MIDI number with decimals, or null if it has no clear pitch. */
export function detectPitch(samples: Float32Array, rate: number): number | null {
  const size = Math.round(rate * 0.09);
  const shortest = Math.floor(rate / 2100);
  const longest = Math.min(Math.floor(size / 2), Math.ceil(rate / 32));
  const start = soundStart(samples);
  const found: number[] = [];
  // Several moments, because the start of a note is often noisy.
  for (const after of [0.06, 0.15, 0.25, 0.4, 0.6]) {
    const from = start + Math.round(after * rate);
    if (from + size + 1 > samples.length) break;
    const part = samples.subarray(from, from + size);
    const match = new Float32Array(longest + 1);
    for (let lag = 1; lag <= longest; lag++) {
      let product = 0;
      let energy = 0;
      for (let i = 0; i < size - lag; i++) {
        product += part[i] * part[i + lag];
        energy += part[i] ** 2 + part[i + lag] ** 2;
      }
      match[lag] = energy > 1e-6 ? (2 * product) / energy : 0;
    }
    // Skip the peak every sound has at no delay at all.
    let first = 1;
    while (first < longest && match[first] > 0) first++;
    const best = Math.max(...match.subarray(first, longest));
    if (best < 0.8) continue;
    // The first peak that is nearly as good, since later ones are octaves below.
    for (let lag = Math.max(first, shortest); lag < longest; lag++) {
      if (match[lag] < best * 0.93 || match[lag] < match[lag - 1] || match[lag] < match[lag + 1]) continue;
      const bend = match[lag - 1] - 2 * match[lag] + match[lag + 1];
      const exact = lag + (bend === 0 ? 0 : (match[lag - 1] - match[lag + 1]) / (2 * bend));
      found.push(69 + 12 * Math.log2(rate / exact / 440));
      break;
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a - b);
  const middle = found[Math.floor(found.length / 2)];
  // Speech, noise and drums give a different answer each time.
  return found.filter((p) => Math.abs(p - middle) < 0.7).length * 2 > found.length ? middle : null;
}

const loudest = (samples: Float32Array) => samples.reduce((top, v) => Math.max(top, Math.abs(v)), 0);

/** Where the sound begins, so silence before it does not delay the key. */
function soundStart(samples: Float32Array): number {
  const limit = loudest(samples) * 0.02;
  return limit === 0 ? 0 : Math.max(0, samples.findIndex((v) => Math.abs(v) > limit));
}

/** Works out which key each file belongs to. */
export async function readSounds(files: File[], context: BaseAudioContext) {
  const failed: string[] = [];
  const read = await Promise.all(
    files.map(async (file) => {
      try {
        const data = await file.arrayBuffer();
        // Decoding empties the data it is given.
        const buffer = await context.decodeAudioData(data.slice(0));
        return { file, data, buffer, named: noteFromName(file.name), info: readWavInfo(data) };
      } catch {
        failed.push(file.name);
        return null;
      }
    }),
  );
  const good = read.filter((r) => r !== null).sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
  const sound = (r: (typeof good)[number], note: number, cents = 0): OwnSound => ({
    fileName: r.file.name, data: r.data, note, cents, ...(r.info.loop && { loop: r.info.loop }),
  });
  if (good.length === 1) {
    const [only] = good;
    if (only.named !== null) return { sounds: [sound(only, only.named)], stretch: true, failed };
    const pitch = detectPitch(only.buffer.getChannelData(0), only.buffer.sampleRate);
    if (pitch === null) return { sounds: [sound(only, only.info.note ?? 60)], stretch: true, failed };
    const note = Math.min(127, Math.max(0, Math.round(pitch)));
    return { sounds: [sound(only, note, Math.round((note - pitch) * 100))], stretch: true, failed };
  }
  const distinct = (notes: (number | null | undefined)[]) =>
    notes.every((n) => n != null) && new Set(notes).size === notes.length;
  for (const pick of [(r: (typeof good)[number]) => r.named, (r: (typeof good)[number]) => r.info.note]) {
    if (distinct(good.map(pick))) return { sounds: good.map((r) => sound(r, pick(r)!)), stretch: true, failed };
  }
  if (good.every((r) => r.named !== null)) {
    // Several recordings of a note, usually soft and loud ones: leave the repeats for the player to sort out.
    return { sounds: good.map((r) => sound(r, r.named!)), stretch: true, failed };
  }
  // Unrelated sounds, such as drums: one key each, from middle C up.
  const first = Math.max(0, Math.min(60, 128 - good.length));
  return { sounds: good.slice(0, 128).map((r, i) => sound(r, first + i)), stretch: false, failed };
}

/** Which keys play which recording. */
export function layOut(sounds: Pick<OwnSound, 'note'>[], stretch: boolean): [low: number, high: number][] {
  const notes = sounds.map((s) => s.note).sort((a, b) => a - b);
  return sounds.map(({ note }) => {
    if (!stretch) return [note, note];
    const i = notes.indexOf(note);
    return [
      i === 0 ? 0 : Math.floor((notes[i - 1] + note) / 2) + 1,
      i === notes.length - 1 ? 127 : Math.floor((note + notes[i + 1]) / 2),
    ];
  });
}

const OwnSampler = Instrument<{ own: OwnInstrument }>((context, { own }, smplr) => {
  const load = async () => {
    const buffers = new Map<string, AudioBuffer>();
    await Promise.all(
      own.sounds.map(async (s, i) => buffers.set(String(i), await context.decodeAudioData(s.data.slice(0)))),
    );
    // One change for all, so the recordings keep their balance.
    const channels = [...buffers.values()].flatMap((b) =>
      Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)),
    );
    const peak = Math.max(...channels.map(loudest), 0.001);
    const keys = layOut(own.sounds, own.stretch);
    const regions = own.sounds.map((s, i): SmplrRegion => {
      const buffer = buffers.get(String(i))!;
      return {
        sample: String(i),
        keyRange: keys[i],
        pitch: s.note,
        detune: s.cents,
        offset: soundStart(buffer.getChannelData(0)) / buffer.sampleRate,
        ...(s.loop && s.loop[1] <= buffer.duration + 0.01 && { loop: true, loopStart: s.loop[0], loopEnd: s.loop[1] }),
      };
    });
    const preset: SmplrPreset = {
      samples: { baseUrl: '', formats: ['wav'] },
      defaults: { volume: Math.min(24, 20 * Math.log10(0.5 / peak)), ampRelease: 0.25 },
      groups: [{ regions }],
    };
    await smplr.loadInstrument(preset, buffers);
  };
  return { ready: load() };
});

export const ownChoice = (own: OwnInstrument): InstrumentChoice => ({
  id: own.id,
  name: own.name,
  group: OWN_GROUP,
  create: (context, options) => OwnSampler(context, { ...options, own }),
});

// ---------- Keeping them in the browser ----------

async function store<T>(mode: IDBTransactionMode, use: (sounds: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('midi_keyboard', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('sounds', { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const work = db.transaction('sounds', mode);
      const request = use(work.objectStore('sounds'));
      // Only finished work is really on the disk.
      work.oncomplete = () => resolve(request.result);
      work.onabort = work.onerror = () => reject(work.error);
    });
  } finally {
    db.close();
  }
}

export const keptInstruments = () => store<OwnInstrument[]>('readonly', (s) => s.getAll());
export const keepInstrument = (own: OwnInstrument) => store('readwrite', (s) => s.put(own));
export const forgetInstrument = (id: string) => store('readwrite', (s) => s.delete(id));
