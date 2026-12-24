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

// Browsers only offer the cache on localhost and https.
const storage = 'caches' in globalThis ? CacheStorage() : undefined;
const shared = storage ? { storage } : {};

const gm = (group: string, id: string, name: string): InstrumentChoice => ({
  id,
  name,
  group,
  create: (context, options) => Soundfont(context, { ...options, ...shared, instrument: id }),
});

export const INSTRUMENTS: InstrumentChoice[] = [
  {
    id: 'grand',
    name: 'Grand piano',
    group: 'Pianos',
    create: (context, options) => SplendidGrandPiano(context, { ...options, ...shared }),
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
