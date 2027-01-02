import { AudioEngine, BEND_RANGE } from './audio';
import { androidApp } from './androidMidi';
import { ANDROID, APPLE_MOBILE } from './device';
import { EFFECTS, defaultEffects, readEffects } from './effects';
import { ComputerKeys, MidiInput, type KeyHandler, type MidiStatus } from './input';
import { INSTRUMENTS } from './instruments';
import { ACCEPTED, loadSong } from './loadSong';
import { PRACTICE_SONGS } from './practiceSongs';
import { Session, loopBars, type Mode } from './session';
import { defaultParts, noteName, type Song } from './song';
import {
  OWN_GROUP, forgetInstrument, isSoundFile, keepInstrument, keptInstruments, ownChoice, readSounds, type OwnInstrument,
} from './ownSounds';
import { SCALES } from './theory';
import { applyTouch } from './touch';
import {
  DRILLS, KEYS, PROGRESSIONS, findProgression, findScale, makeBacking, makeDrill, progressionLabel, type Drill, type Hands,
} from './training';
import { Stage, type KeyLight } from './stage';

/** A phone, upright or sideways. Keep it the same as the query in style.css. */
const SMALL = matchMedia('(max-width: 640px), (max-height: 500px)');
const TOUCH = matchMedia('(pointer: coarse)').matches;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  header: $('header'),
  more: $<HTMLButtonElement>('more'),
  midi: $<HTMLButtonElement>('midi'),
  instrument: $<HTMLSelectElement>('instrument'),
  loading: $('loading'),
  soundsAdd: $<HTMLButtonElement>('soundsAdd'),
  soundsEdit: $<HTMLButtonElement>('soundsEdit'),
  soundFiles: $<HTMLInputElement>('soundFiles'),
  sounds: $<HTMLDialogElement>('sounds'),
  soundsName: $<HTMLInputElement>('soundsName'),
  soundsList: $('soundsList'),
  soundsStretch: $<HTMLInputElement>('soundsStretch'),
  soundsProblem: $('soundsProblem'),
  soundsDelete: $<HTMLButtonElement>('soundsDelete'),
  volume: $<HTMLInputElement>('volume'),
  touch: $<HTMLInputElement>('touch'),
  touchValue: $('touchValue'),
  size: $<HTMLSelectElement>('size'),
  song: $<HTMLSelectElement>('song'),
  open: $<HTMLButtonElement>('open'),
  file: $<HTMLInputElement>('file'),
  practice: $('practice'),
  mode: $('mode'),
  parts: $('parts'),
  speed: $<HTMLInputElement>('speed'),
  speedValue: $('speedValue'),
  transport: $('transport'),
  training: $('training'),
  key: $<HTMLSelectElement>('key'),
  scale: $<HTMLSelectElement>('scale'),
  drillOptions: $('drillOptions'),
  drill: $<HTMLSelectElement>('drill'),
  hands: $<HTMLSelectElement>('hands'),
  octaves: $<HTMLSelectElement>('octaves'),
  octavesBox: $('octavesBox'),
  fingersBox: $('fingersBox'),
  fingers: $<HTMLInputElement>('fingers'),
  backingOptions: $('backingOptions'),
  progression: $<HTMLSelectElement>('progression'),
  backingAbout: $('backingAbout'),
  band: $('band'),
  bandVolume: $<HTMLInputElement>('bandVolume'),
  play: $<HTMLButtonElement>('play'),
  restart: $<HTMLButtonElement>('restart'),
  progress: $<HTMLInputElement>('progress'),
  time: $('time'),
  loop: $<HTMLInputElement>('loop'),
  loopFrom: $<HTMLInputElement>('loopFrom'),
  loopTo: $<HTMLInputElement>('loopTo'),
  roundBox: $('roundBox'),
  round: $('round'),
  welcome: $('welcome'),
  octave: $('octave'),
  score: $('score'),
  accuracy: $('accuracy'),
  streak: $('streak'),
  notice: $('notice'),
  effectsButton: $<HTMLButtonElement>('effectsButton'),
  effects: $('effects'),
  effectList: $('effectList'),
  effectsReset: $<HTMLButtonElement>('effectsReset'),
  results: $<HTMLDialogElement>('results'),
};

// Some browsers refuse storage to a page opened from a file. The app then forgets, but still works.
const saved = {
  get(key: string, fallback: string) {
    try {
      return localStorage.getItem(`midi_keyboard.${key}`) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`midi_keyboard.${key}`, value);
    } catch {
      // Nothing to do: the setting still applies until the page is closed.
    }
  },
};

const audio = new AudioEngine();
const stage = new Stage($<HTMLCanvasElement>('stage'));
const pressed = new Map<number, KeyLight>();
const songs: Song[] = [...PRACTICE_SONGS];
let session: Session | null = null;
let parts: number[] = [];
let mode: Mode = 'wait';
let playing = false;
let lastTick = 0;
let midiConnected = false;
let bend = 0;

// ---------- Playing keys ----------

const keys: KeyHandler = {
  down(midi, velocity) {
    if (!audio.running) {
      void audio.resume();
      // Browsers stay silent until the page is clicked once.
      setTimeout(() => !audio.running && notify(`${TOUCH ? 'Tap' : 'Click'} anywhere on the page to turn the sound on.`), 300);
    }
    audio.noteOn(midi, velocity);
    let light: KeyLight = 'free';
    if (session && playing) {
      tick(performance.now());
      const result = session.press(midi);
      if (result !== 'ignored') {
        light = result === 'wrong' ? 'wrong' : 'right';
        const text = result === 'wrong' ? 'Wrong' : session.mode === 'wait' ? 'Correct' : result === 'perfect' ? 'Perfect' : 'Good';
        stage.flash(midi, text, result !== 'wrong');
      }
    }
    pressed.set(midi, light);
    stage.wave(midi, light, velocity / 127);
  },
  up(midi) {
    audio.noteOff(midi);
    pressed.delete(midi);
    stage.release(midi);
  },
  pedal: (down) => audio.setPedal(down),
  bend(wheel) {
    bend = wheel * BEND_RANGE;
    audio.setBend(wheel);
  },
  modulation: (wheel) => audio.setModulation(wheel),
};

const computerKeys = new ComputerKeys(keys, showOctave);
const midiInput = new MidiInput(
  {
    ...keys,
    // Only a real keyboard knows how hard a key was struck.
    down(midi, velocity) {
      const heard = applyTouch(velocity, Number(ui.touch.value));
      ui.touchValue.textContent = `${velocity} → ${heard}`;
      keys.down(midi, heard);
    },
  },
  showMidiStatus,
);

const pointers = new Map<number, number | null>();
const canvas = $<HTMLCanvasElement>('stage');
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  movePointer(e);
});
canvas.addEventListener('pointermove', (e) => pointers.has(e.pointerId) && movePointer(e));
for (const type of ['pointerup', 'pointercancel'] as const) {
  canvas.addEventListener(type, (e) => {
    const midi = pointers.get(e.pointerId);
    if (midi != null) keys.up(midi);
    pointers.delete(e.pointerId);
  });
}
function movePointer(e: PointerEvent) {
  const midi = stage.keyAt(e.clientX, e.clientY);
  const before = pointers.get(e.pointerId);
  if (midi === before) return;
  if (before != null) keys.up(before);
  pointers.set(e.pointerId, midi);
  if (midi !== null) keys.down(midi, 90);
}

function showOctave() {
  const { base, labels } = computerKeys;
  ui.octave.textContent = `Letters start at ${noteName(base)}. ${labels.KeyZ} and ${labels.KeyX} move them an octave.`;
}

function showMidiStatus(status: MidiStatus) {
  ui.midi.dataset.state = status.state;
  // The typing letters would only get in the way next to a real keyboard.
  midiConnected = status.state === 'connected';
  ui.midi.disabled = status.state === 'unsupported';
  ui.midi.textContent = {
    unsupported: APPLE_MOBILE
      ? 'No MIDI in this browser. Open the app in MIDIWeb Browser from the App Store'
      : isSecureContext
        ? 'This browser has no MIDI support. Use Chrome or Edge.'
        : 'The browser does not allow MIDI when the app is opened this way.',
    off: 'Connect MIDI keyboard',
    denied: androidApp
      ? 'Bluetooth was not allowed. Allow “Nearby devices” for this app in the Android settings, or use a USB cable'
      : /^https?:$/.test(location.protocol)
        ? 'MIDI was blocked. Allow it in the site settings, then click here'
        : 'The browser does not allow MIDI when the app is opened as a file.',
    searching: 'Looking for a Bluetooth keyboard…',
    bluetoothOff: 'No MIDI keyboard found. Use a USB cable, or turn on Bluetooth and tap here',
    none: androidApp
      ? 'No MIDI keyboard found. Turn it on, or plug in its USB cable, and tap here'
      : ANDROID
        ? 'No MIDI keyboard found. Use a USB cable, or connect Bluetooth in the MIDI BLE Connect app first'
        : APPLE_MOBILE
          ? 'No MIDI keyboard found. Use a USB cable, or connect it with Bluetooth first'
          : 'No MIDI keyboard found. Plug one in',
    connected: status.state === 'connected' ? status.names.join(', ') : '',
    busy: status.state === 'busy' ? `${status.names.join(', ')} is in use by another program` : '',
  }[status.state];
  void keepAwake();
}

/** With a MIDI keyboard nobody touches the screen, so a phone would switch it off mid-song. */
let wakeLock: Promise<WakeLockSentinel | undefined> | null = null;
async function keepAwake() {
  if (androidApp) return androidApp.keepAwake(playing || midiConnected);
  if (document.hidden) return;
  if ((playing || midiConnected) && 'wakeLock' in navigator) {
    wakeLock ??= navigator.wakeLock.request('screen').then(
      (lock) => {
        // The browser takes the lock back whenever the page is hidden.
        lock.addEventListener('release', () => (wakeLock = null));
        return lock;
      },
      () => void (wakeLock = null),
    );
  } else {
    await (await wakeLock)?.release();
  }
}

// ---------- Songs ----------

/** The entries of the song list that are made to order. */
const DRILL = 'drill';
const BACKING = 'backing';

function refreshSongList(selected: string) {
  ui.song.replaceChildren(
    new Option('None, just play', ''),
    optionGroup('Training', [
      new Option('Scales, chords and arpeggios', DRILL),
      new Option('Backing track', BACKING),
    ]),
    optionGroup('Songs', songs.map((s, i) => new Option(s.title, String(i)))),
  );
  ui.song.value = selected;
}

function chooseSong(choice: string) {
  setPlaying(false);
  ui.notice.hidden = true;
  refreshSongList(choice);
  const training = choice === DRILL || choice === BACKING;
  ui.training.hidden = !training;
  ui.drillOptions.hidden = choice !== DRILL;
  ui.backingOptions.hidden = choice !== BACKING;
  // These are chosen in the training row instead.
  ui.parts.hidden = training;
  ui.mode.hidden = choice === BACKING;
  showSong(training ? makeTraining() : choice === '' ? null : songs[Number(choice)]);
  if (choice === BACKING) void loadBand();
  else setPlaying(false);
}

function showSong(song: Song | null) {
  ui.practice.hidden = ui.transport.hidden = !song;
  ui.welcome.hidden = !!song;
  if (!song) {
    session = null;
    ui.score.hidden = true;
    openSettings(ui.header.classList.contains('open'));
    return;
  }
  parts = song.scale ? song.parts.map((_, i) => i) : defaultParts(song);
  ui.progress.max = String(song.duration);
  drawParts(song);
  const bars = barCount(song);
  ui.loop.checked = false;
  ui.loopFrom.max = ui.loopTo.max = String(bars);
  ui.loopFrom.value = '1';
  ui.loopTo.value = String(Math.min(song.backing?.section ?? 4, bars));
  rebuildSession(song, 0);
  showSpeed();
  if (song.warnings.length) notify(song.warnings.join(' '));
}

/** Makes the exercise or backing track that the training row describes. */
function makeTraining(): Song {
  const key = Number(ui.key.value);
  const scale = ui.scale.value;
  if (ui.song.value === BACKING) {
    const on = (part: string) => ui.band.querySelector<HTMLInputElement>(`[value=${part}]`)!.checked;
    const song = makeBacking({
      key, scale, progression: ui.progression.value,
      band: { chords: on('chords'), bass: on('bass'), drums: on('drums') },
    });
    for (const option of ui.progression.options) {
      option.text = option.selected ? song.backing!.label : progressionLabel(findProgression(option.value));
    }
    ui.backingAbout.textContent = song.backing!.about;
    return song;
  }
  const chords = !!findScale(scale).chords;
  if (!chords) ui.drill.value = 'scale';
  for (const option of ui.drill.options) option.disabled = !chords && option.value !== 'scale';
  ui.octavesBox.hidden = ui.drill.value !== 'scale';
  return makeDrill({
    key, scale, drill: ui.drill.value as Drill, hands: ui.hands.value as Hands, octaves: Number(ui.octaves.value), range: range(),
  });
}

/** Applies the training row. A backing track can keep going while its key or band changes. */
function changeTraining(keepPlace: boolean) {
  for (const field of [ui.key, ui.scale, ui.drill, ui.hands, ui.octaves, ui.progression]) saved.set(field.id, field.value);
  const backing = ui.song.value === BACKING;
  if (!backing) setPlaying(false);
  const song = makeTraining();
  if (backing && keepPlace && session) rebuildSession(song);
  else showSong(song);
}

let bandLoading = false;
async function loadBand() {
  bandLoading = true;
  setPlaying(false);
  const complete = await audio.loadBand();
  bandLoading = false;
  setPlaying(playing);
  if (!complete) notify('Could not load the band. Check the internet connection. Using a simple tone.');
}

function drawParts(song: Song) {
  const legend = ui.parts.querySelector('legend')!;
  const colours = ['#e9b44c', '#7cc4e8'];
  ui.parts.replaceChildren(
    legend,
    ...song.parts.map((name, i) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = parts.includes(i);
      box.addEventListener('change', () => {
        parts = song.parts.map((_, p) => p).filter((p) => (p === i ? box.checked : parts.includes(p)));
        drawParts(song);
        rebuildSession(song);
      });
      label.style.setProperty('--part', colours[parts.indexOf(i)] ?? 'transparent');
      label.append(box, name);
      return label;
    }),
  );
}

/** Leaves out an empty bar at the very end, which some files have. */
const barCount = (song: Song) => Math.max(1, song.bars.filter((b) => b < song.duration - 0.05).length);

/** Reads the loop fields, putting right anything out of range. */
function readLoop(song: Song) {
  const clamp = (field: HTMLInputElement, low: number) => {
    const value = Math.min(barCount(song), Math.max(low, Math.round(Number(field.value)) || low));
    field.value = String(value);
    return value;
  };
  const first = clamp(ui.loopFrom, 1);
  const last = clamp(ui.loopTo, first);
  return ui.loop.checked ? loopBars(song, first, last) : null;
}

/** Applies new practice settings, keeping the place in the song. */
function rebuildSession(song: Song, at = session?.position ?? 0) {
  audio.stopAuto();
  const [low, high] = range();
  const how = song.backing ? 'listen' : mode;
  session = new Session(song, { mode: how, parts, speed: speed(), range: [low, high], loop: readLoop(song) });
  if (at > 0) session.seek(at);
  if (how !== 'listen' && session.practised === 0) {
    notify('Nothing to practise with these settings, so the app plays it all.');
  }
  ui.score.hidden = how === 'listen';
  showProgress();
}

async function openFile(file: File | undefined) {
  if (!file) return;
  try {
    songs.push(loadSong(new Uint8Array(await file.arrayBuffer()), file.name));
    chooseSong(String(songs.length - 1));
  } catch (error) {
    notify(error instanceof Error ? error.message : 'This file could not be opened.');
  }
}

// ---------- Transport ----------

const speed = () => Number(ui.speed.value) / 100;
const range = () => ui.size.value.split('-').map(Number) as [number, number];

function setPlaying(on: boolean) {
  const waiting = bandLoading && !!session?.song.backing;
  playing = on && !!session && !waiting;
  if (playing) {
    void audio.resume();
    if (session!.finished) session!.seek(0);
    lastTick = performance.now();
  } else {
    audio.stopAuto();
  }
  ui.play.disabled = waiting;
  ui.play.textContent = waiting ? 'Loading band' : playing ? 'Pause' : 'Play';
  if (playing) openSettings(false);
  void keepAwake();
}

/** Only phones hide the settings; elsewhere they always show. */
function openSettings(open: boolean) {
  ui.header.classList.toggle('open', open);
  ui.more.setAttribute('aria-expanded', String(open));
  ui.more.textContent = open ? 'Done' : session ? 'Settings' : 'Songs and settings';
}

function seek(time: number) {
  audio.stopAuto();
  session?.seek(time);
  showProgress();
}

function tick(now: number) {
  if (!session || !playing) return;
  // A long stall, such as a dragged window, should not skip music.
  const elapsed = Math.min(0.25, Math.max(0, (now - lastTick) / 1000));
  lastTick = now;
  const rounds = session.rounds.length;
  const due = session.advance(elapsed);
  if (session.rounds.length > rounds) audio.stopAuto();
  for (const { note, delay } of due) {
    audio.playAuto(note.midi, note.velocity, delay, note.duration / session.speed, note.voice);
    // Beside a band, only the player's own keys send up light.
    if (!note.voice) stage.waveForNote(note, session, parts);
  }
}

function frame(now: number) {
  tick(now);
  if (playing) showProgress();
  const { distortion } = effects;
  stage.draw({
    session,
    parts,
    pressed,
    bend,
    vibrato: audio.vibrato,
    vibratoDepth: audio.vibratoDepth,
    distortion: distortion.on ? distortion.values.drive / 100 : 0,
    fingers: ui.fingers.checked,
    label: (m) => (midiConnected || TOUCH ? undefined : computerKeys.labelFor(m)),
  });
  if (session?.finished && playing && session.song.backing) {
    session.seek(0);
  } else if (session?.finished && playing) {
    setPlaying(false);
    if (session.accuracy !== null) showResults(session);
  }
  requestAnimationFrame(frame);
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function showProgress() {
  if (!session) return;
  const at = Math.min(session.song.duration, Math.max(0, session.position));
  ui.progress.value = String(at);
  ui.time.textContent = `${clock(at)} / ${clock(session.song.duration)}`;
  ui.accuracy.textContent = session.accuracy === null ? '–' : `${Math.round(session.accuracy * 100)}%`;
  ui.streak.textContent = String(session.score.streak);
  const last = session.rounds.at(-1);
  ui.roundBox.hidden = last == null;
  if (last != null) ui.round.textContent = `${Math.round(last * 100)}%`;
}

function showResults({ score, song, mode, accuracy }: Session) {
  $('resultTitle').textContent = song.title;
  $('resultAccuracy').textContent = `${Math.round(accuracy! * 100)}%`;
  const rows: [string, number][] =
    mode === 'wait'
      ? [['Correct', score.good], ['Wrong keys', score.wrong]]
      : [['Perfect', score.perfect], ['Good', score.good], ['Missed', score.missed], ['Wrong keys', score.wrong]];
  rows.push(['Best streak', score.bestStreak]);
  $('resultList').replaceChildren(
    ...rows.map(([name, value]) => {
      const row = document.createElement('div');
      row.append(Object.assign(document.createElement('dt'), { textContent: name }));
      row.append(Object.assign(document.createElement('dd'), { textContent: String(value) }));
      return row;
    }),
  );
  ui.results.returnValue = '';
  ui.results.showModal();
}

let noticeTimer = 0;
function notify(message: string) {
  ui.notice.textContent = message;
  ui.notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => (ui.notice.hidden = true), 7000);
}

// ---------- Effects ----------

let effects = readEffects(saved.get('effects', '{}'));

function applyEffects() {
  audio.setEffects(effects);
  saved.set('effects', JSON.stringify(effects));
  const active = EFFECTS.filter((e) => effects[e.id].on).length;
  ui.effectsButton.textContent = active ? `Effects (${active} on)` : 'Effects';
}

function drawEffects() {
  ui.effectList.replaceChildren(
    ...EFFECTS.map(({ id, name, params }) => {
      const setting = effects[id];
      const box = document.createElement('div');
      box.className = 'effect';
      box.classList.toggle('on', setting.on);
      const toggle = Object.assign(document.createElement('input'), { type: 'checkbox', checked: setting.on });
      const switchOn = (on: boolean) => {
        setting.on = toggle.checked = on;
        box.classList.toggle('on', on);
      };
      toggle.addEventListener('change', () => {
        switchOn(toggle.checked);
        applyEffects();
      });
      const title = document.createElement('label');
      title.append(toggle, name);
      box.append(title);
      for (const p of params) {
        const value = document.createElement('output');
        const show = () => (value.textContent = `${setting.values[p.id]}${p.unit}`);
        const slider = Object.assign(document.createElement('input'), { type: 'range' });
        Object.assign(slider, { min: String(p.min), max: String(p.max), step: String(p.step) });
        slider.value = String(setting.values[p.id]);
        slider.addEventListener('input', () => {
          setting.values[p.id] = Number(slider.value);
          // Moving a slider means you want to hear it.
          switchOn(true);
          show();
          applyEffects();
        });
        show();
        const row = document.createElement('label');
        const text = Object.assign(document.createElement('span'), { textContent: p.name });
        row.append(text, slider, value);
        box.append(row);
      }
      return box;
    }),
  );
}

ui.effectsButton.addEventListener('click', () => {
  ui.effects.hidden = !ui.effects.hidden;
  ui.effectsButton.setAttribute('aria-expanded', String(!ui.effects.hidden));
});
ui.effectsReset.addEventListener('click', () => {
  effects = defaultEffects();
  drawEffects();
  applyEffects();
});
drawEffects();
applyEffects();

// ---------- Your own sounds ----------

const ownInstruments: OwnInstrument[] = [];
/** The instrument in the dialog. It only replaces the real one when saved. */
let draft: OwnInstrument | null = null;

function chooseInstrument(id: string) {
  ui.instrument.value = id;
  saved.set('instrument', id);
  ui.soundsEdit.hidden = !ownInstruments.some((o) => o.id === id);
  void audio.setInstrument(id);
}

/** Puts the player's instruments in the list, at the top. */
function listOwnInstruments() {
  const first = INSTRUMENTS.findIndex((i) => i.group !== OWN_GROUP);
  INSTRUMENTS.splice(0, first, ...ownInstruments.map(ownChoice));
  ui.instrument.querySelector('#own')?.remove();
  if (ownInstruments.length === 0) return;
  const group = Object.assign(document.createElement('optgroup'), { label: OWN_GROUP, id: 'own' });
  group.append(...ownInstruments.map((o) => new Option(o.name, o.id)));
  ui.instrument.prepend(group);
}

async function addSounds(files: File[]) {
  if (files.length === 0) return;
  const { sounds, stretch, failed } = await readSounds(files, audio.context);
  if (sounds.length === 0) return notify('These sounds could not be opened. Try saving them as WAV files.');
  const name = sounds.length === 1 ? sounds[0].fileName.replace(/\.[^.]+$/, '') : `My sounds ${ownInstruments.length + 1}`;
  editSounds({ id: `own-${Date.now()}`, name: name.slice(0, 40), sounds, stretch });
  if (failed.length) ui.soundsProblem.textContent = `Could not be opened, so left out: ${failed.join(', ')}`;
}

function editSounds(own: OwnInstrument) {
  draft = { ...own, sounds: own.sounds.map((s) => ({ ...s })).sort((a, b) => a.note - b.note) };
  const existing = ownInstruments.some((o) => o.id === own.id);
  $('soundsTitle').textContent = existing ? 'Edit sounds' : 'New instrument';
  $('soundsHelp').textContent = 'Choose the key that plays each recording as it was recorded.';
  ui.soundsProblem.textContent = '';
  ui.soundsDelete.hidden = !existing;
  ui.soundsName.value = own.name;
  ui.soundsStretch.checked = own.stretch;
  ui.soundsList.replaceChildren(
    ...draft.sounds.map((sound) => {
      const row = document.createElement('label');
      const file = Object.assign(document.createElement('span'), { textContent: sound.fileName, title: sound.fileName });
      const key = document.createElement('select');
      key.append(...Array.from({ length: 128 }, (_, midi) => new Option(noteName(midi), String(midi))));
      key.value = String(sound.note);
      key.addEventListener('change', () => {
        sound.note = Number(key.value);
        ui.soundsProblem.textContent = '';
      });
      row.append(file, key);
      return row;
    }),
  );
  ui.sounds.returnValue = '';
  ui.sounds.showModal();
}

ui.sounds.querySelector('form')!.addEventListener('submit', (e) => {
  if ((e.submitter as HTMLButtonElement | null)?.value !== 'save') return;
  const notes = draft!.sounds.map((s) => s.note);
  const twice = notes.find((n, i) => notes.indexOf(n) !== i);
  if (twice === undefined) return;
  e.preventDefault();
  ui.soundsProblem.textContent = `Two recordings are on ${noteName(twice)}. Give each its own key.`;
});
ui.sounds.addEventListener('close', async () => {
  const own = draft!;
  draft = null;
  const at = ownInstruments.findIndex((o) => o.id === own.id);
  if (ui.sounds.returnValue === 'delete') {
    ownInstruments.splice(at, 1);
    listOwnInstruments();
    chooseInstrument('grand');
    await forgetInstrument(own.id).catch(() => {});
  } else if (ui.sounds.returnValue === 'save') {
    own.name = ui.soundsName.value.trim() || 'My sounds';
    own.stretch = ui.soundsStretch.checked;
    ownInstruments.splice(at < 0 ? ownInstruments.length : at, 1, own);
    listOwnInstruments();
    chooseInstrument(own.id);
    await keepInstrument(own).catch(() =>
      notify('You can play these sounds now, but the browser could not keep them for next time.'),
    );
  }
});
ui.soundsAdd.addEventListener('click', () => ui.soundFiles.click());
ui.soundsEdit.addEventListener('click', () => {
  const own = ownInstruments.find((o) => o.id === ui.instrument.value);
  if (own) editSounds(own);
});
ui.soundFiles.addEventListener('change', async () => {
  await addSounds([...(ui.soundFiles.files ?? [])]);
  ui.soundFiles.value = '';
});

async function restoreSounds() {
  ownInstruments.push(...(await keptInstruments().catch(() => [])));
  const playing = ui.instrument.value;
  listOwnInstruments();
  ui.instrument.value = playing;
  const last = saved.get('instrument', 'grand');
  if (ownInstruments.some((o) => o.id === last)) chooseInstrument(last);
}

// ---------- Wiring ----------

function optionGroup(label: string, options: HTMLOptionElement[]) {
  const group = Object.assign(document.createElement('optgroup'), { label });
  group.append(...options);
  return group;
}
const grouped = (list: { id: string; name: string; group: string }[]) =>
  [...new Set(list.map((item) => item.group))].map((group) =>
    optionGroup(group, list.filter((item) => item.group === group).map((item) => new Option(item.name, item.id))),
  );
ui.instrument.append(...grouped(INSTRUMENTS));

ui.key.append(...KEYS.map((name, pitch) => new Option(name, String(pitch))));
ui.scale.append(...grouped(SCALES));
ui.drill.append(...DRILLS.map((d) => new Option(d.name, d.id)));
ui.progression.append(...grouped(PROGRESSIONS.map((p) => ({ ...p, name: progressionLabel(p) }))));
for (const field of [ui.key, ui.scale, ui.drill, ui.hands, ui.octaves, ui.progression]) {
  const usual = field.value;
  field.value = saved.get(field.id, usual);
  if (!field.value) field.value = usual;
  field.addEventListener('change', () => {
    if (field === ui.progression) ui.scale.value = findProgression(field.value).scale;
    changeTraining(field !== ui.progression);
  });
}
ui.band.querySelectorAll('input').forEach((box) => {
  box.checked = saved.get(`band.${box.value}`, 'on') === 'on';
  box.addEventListener('change', () => {
    saved.set(`band.${box.value}`, box.checked ? 'on' : 'off');
    changeTraining(true);
  });
});
ui.fingers.checked = saved.get('fingers', 'on') === 'on';
ui.fingers.addEventListener('change', () => saved.set('fingers', ui.fingers.checked ? 'on' : 'off'));
ui.bandVolume.value = saved.get('bandVolume', '70');
audio.setBandVolume(Number(ui.bandVolume.value) / 100);
ui.bandVolume.addEventListener('input', () => {
  saved.set('bandVolume', ui.bandVolume.value);
  audio.setBandVolume(Number(ui.bandVolume.value) / 100);
});

audio.onStatus = (status) => {
  ui.loading.textContent =
    status.state === 'loading'
      ? `Loading sound ${status.percent}%`
      : status.state === 'failed'
        ? 'Could not load this sound. Check the internet connection. Using a simple tone.'
        : '';
};
ui.instrument.addEventListener('change', () => chooseInstrument(ui.instrument.value));
ui.volume.addEventListener('input', () => {
  saved.set('volume', ui.volume.value);
  audio.setVolume(Number(ui.volume.value) / 100);
});
function showTouch() {
  const value = Number(ui.touch.value);
  ui.touchValue.textContent = value === 0 ? 'Normal' : `${value > 0 ? '+' : '−'}${Math.abs(value)}`;
}
ui.touch.addEventListener('input', () => {
  saved.set('touch', ui.touch.value);
  showTouch();
});
ui.size.addEventListener('change', () => {
  saved.set('size', ui.size.value);
  stage.setRange(...range());
  // Exercises are placed where they fit the keyboard.
  if (ui.song.value === DRILL) changeTraining(false);
  else if (session) rebuildSession(session.song);
});
ui.more.addEventListener('click', () => openSettings(!ui.header.classList.contains('open')));
ui.midi.addEventListener('click', () => {
  void audio.resume();
  void midiInput.connect();
});
ui.song.addEventListener('change', () => chooseSong(ui.song.value));
// Phones and tablets grey out file types they do not know, such as MuseScore's.
if (!ANDROID && !APPLE_MOBILE) ui.file.accept = ACCEPTED;
ui.open.addEventListener('click', () => ui.file.click());
ui.file.addEventListener('change', async () => {
  await openFile(ui.file.files?.[0]);
  ui.file.value = '';
});
ui.mode.querySelectorAll('input').forEach((radio) => {
  radio.checked = radio.value === mode;
  radio.addEventListener('change', () => {
    mode = radio.value as Mode;
    if (session) rebuildSession(session.song);
  });
});
function showSpeed() {
  const bpm = session?.song.bpm;
  ui.speedValue.textContent = `${ui.speed.value}%${bpm ? `, ${Math.round(bpm * speed())} bpm` : ''}`;
}
ui.speed.addEventListener('input', () => {
  showSpeed();
  if (session) session.speed = speed();
});
ui.play.addEventListener('click', () => setPlaying(!playing));
ui.restart.addEventListener('click', () => {
  seek(0);
  setPlaying(true);
});
ui.loop.addEventListener('change', () => session && rebuildSession(session.song));
for (const field of [ui.loopFrom, ui.loopTo]) {
  field.addEventListener('change', () => {
    // Choosing bars means you want to loop them.
    ui.loop.checked = true;
    if (session) rebuildSession(session.song);
  });
}
ui.progress.addEventListener('input', () => seek(Number(ui.progress.value)));
ui.results.addEventListener('close', () => {
  if (ui.results.returnValue !== 'again') return;
  seek(0);
  setPlaying(true);
});

addEventListener('keydown', (e) => {
  const busy = e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement;
  if (e.code !== 'Space' || e.repeat || busy || !session || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  setPlaying(!playing);
});
// After a mouse click, hand the computer keyboard back to the piano.
document.addEventListener('click', (e) => {
  const el = document.activeElement;
  const typing = el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type === 'number');
  if (e.detail > 0 && el instanceof HTMLElement && !typing) el.blur();
});
document.querySelectorAll('select').forEach((s) => s.addEventListener('change', () => s.blur()));
document.addEventListener('pointerdown', () => void audio.resume());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) setPlaying(false);
  else void keepAwake();
});
// Safari only lets sound start when a finger is lifted, and stops it for phone calls.
addEventListener('pointerup', () => !audio.running && void audio.resume());
// Holding a key on a touch screen must not open a menu.
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const main = document.querySelector('main')!;
addEventListener('dragover', (e) => {
  e.preventDefault();
  main.classList.add('dropping');
});
addEventListener('dragleave', (e) => !e.relatedTarget && main.classList.remove('dropping'));
addEventListener('drop', (e) => {
  e.preventDefault();
  main.classList.remove('dropping');
  const files = [...(e.dataTransfer?.files ?? [])];
  const sounds = files.filter(isSoundFile);
  if (sounds.length) void addSounds(sounds);
  else void openFile(files[0]);
});

ui.instrument.value = saved.get('instrument', 'grand');
if (!ui.instrument.value) ui.instrument.value = 'grand';
ui.volume.value = saved.get('volume', '80');
ui.touch.value = saved.get('touch', '0');
showTouch();
// On a phone or tablet 88 keys would each be thinner than a finger.
const usualSize = SMALL.matches ? '48-72' : TOUCH ? '36-84' : '21-108';
ui.size.value = saved.get('size', usualSize);
if (!ui.size.value) ui.size.value = usualSize;
showSpeed();
audio.setVolume(Number(ui.volume.value) / 100);
stage.setRange(...range());
refreshSongList('');
showOctave();
if (TOUCH) {
  ui.octave.hidden = true;
  $('howToPlay').textContent = 'Use your MIDI keyboard, or tap the keys.';
  $('howToLearn').textContent = 'To learn a song or practise scales, choose one in the settings, or open a MIDI, MusicXML or MuseScore file there.';
}
void audio.setInstrument(ui.instrument.value);
void restoreSounds();
void midiInput.connectIfAllowed();
requestAnimationFrame(frame);
