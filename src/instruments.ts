import { androidApp } from './androidMidi.ts';
import { APPLE_MOBILE } from './device.ts';
import { CacheStorage, Soundfont, SplendidGrandPiano, type NoteHandle, type SmplrOptions } from 'smplr';

type Create = (context: AudioContext, options: SmplrOptions) => Playable;

/** The part of a sampled instrument this app uses. */
export interface Playable {
  ready: Promise<unknown>;
  start(note: { note: number; velocity: number; time?: number; duration?: number }): NoteHandle;
  dispose(): void;
}
export interface InstrumentChoice {
  id: string;
  name: string;
  group: string;
  create: Create;
}

/** The offline version carries every sound inside its own page. See scripts/share.ts. */
export const OFFLINE = typeof document !== 'undefined' && !!document.querySelector('script[data-sound]');
/** The offline version uses the set of sounds that may clearly be passed on. */
export const OFFLINE_KIT = 'FluidR3_GM';

/** The Android app has the same sounds as files inside it. */
const inApp = { fetch: (url: string) => fetch(`/sounds/${soundFile(url)}`) };
/** A simple file name for a sound's address. */
export const soundFile = (url: string) => decodeURIComponent(url).split('/').pop()!.replace(/#/g, 's').replace(/ /g, '_');

const packed = {
  async fetch(url: string) {
    const sound = document.querySelector(`script[data-sound="${CSS.escape(url)}"]`);
    if (!sound) return new Response(null, { status: 404 });
    const text = sound.textContent!;
    return sound.hasAttribute('data-base64') ? fetch(`data:audio/ogg;base64,${text}`) : new Response(text);
  },
};

// Browsers only offer the cache on localhost and https, and may refuse it to a page opened from a file.
const cached = 'caches' in globalThis && globalThis.location?.protocol.startsWith('http');
const storage = androidApp ? inApp : OFFLINE ? packed : cached ? CacheStorage() : undefined;
const shared = storage ? { storage } : {};
const kit = OFFLINE || androidApp ? { kit: OFFLINE_KIT } : {};

// Older iPhones and iPads cannot play Ogg sounds. smplr only avoids them in Safari itself, not in other apps.
const mp3 = APPLE_MOBILE && !OFFLINE;
const mp3Url = (id: string) => `https://gleitz.github.io/midi-js-soundfonts/MusyngKite/${id}-mp3.js`;
const pianoFormats = mp3 ? { formats: ['m4a'] } : {};

const gm = (group: string, id: string, name: string): InstrumentChoice => ({
  id,
  name,
  group,
  create: (context, options) => Soundfont(context, { ...options, ...shared, ...kit, ...(mp3 ? { instrumentUrl: mp3Url(id) } : { instrument: id }) }),
});

export const INSTRUMENTS: InstrumentChoice[] = [
  {
    id: 'grand',
    name: 'Grand piano',
    group: 'Pianos',
    create: (context, options) => SplendidGrandPiano(context, { ...options, ...shared, ...pianoFormats }),
  },
  gm('Pianos', 'electric_piano_1', 'Electric piano'),
  gm('Pianos', 'electric_piano_2', 'Bright electric piano'),
  gm('Pianos', 'honkytonk_piano', 'Honky-tonk piano'),
  gm('Pianos', 'harpsichord', 'Harpsichord'),
  gm('Pianos', 'clavinet', 'Clavinet'),
  gm('Organs', 'church_organ', 'Church organ'),
  gm('Organs', 'drawbar_organ', 'Hammond organ'),
  gm('Organs', 'accordion', 'Accordion'),
  gm('Mallets and bells', 'vibraphone', 'Vibraphone'),
  gm('Mallets and bells', 'marimba', 'Marimba'),
  gm('Mallets and bells', 'music_box', 'Music box'),
  gm('Mallets and bells', 'celesta', 'Celesta'),
  gm('Strings and guitars', 'string_ensemble_1', 'String ensemble'),
  gm('Strings and guitars', 'violin', 'Violin'),
  gm('Strings and guitars', 'cello', 'Cello'),
  gm('Strings and guitars', 'orchestral_harp', 'Harp'),
  gm('Strings and guitars', 'acoustic_guitar_nylon', 'Nylon guitar'),
  gm('Strings and guitars', 'electric_guitar_clean', 'Electric guitar'),
  gm('Strings and guitars', 'electric_bass_finger', 'Bass guitar'),
  gm('Wind and voices', 'flute', 'Flute'),
  gm('Wind and voices', 'clarinet', 'Clarinet'),
  gm('Wind and voices', 'alto_sax', 'Alto saxophone'),
  gm('Wind and voices', 'trumpet', 'Trumpet'),
  gm('Wind and voices', 'choir_aahs', 'Choir'),
  gm('Synths', 'lead_2_sawtooth', 'Saw lead'),
  gm('Synths', 'pad_2_warm', 'Warm pad'),
  gm('Synths', 'synth_bass_1', 'Synth bass'),
];
