# MIDI Keyboard

A piano app for the browser. Play it with a MIDI keyboard, the mouse or the computer keyboard, change instruments, and learn songs from falling notes with an accuracy score.

## Start

Double-click `start.bat`, or run:

```
npm install
npm start
```

Use Chrome or Edge. Click **Connect MIDI keyboard** and allow MIDI access. The browser remembers this for next time.

The first time an instrument is chosen, its sound is downloaded and then kept in the browser. Without internet, instruments that were not downloaded yet play a simple tone.

## Use it offline, or give it to someone

`npm run share` packs the app and all its sounds into one file, `share/MIDI Keyboard.html` (about 100 MB), and a smaller `share/MIDI Keyboard.zip` to send. Double-click the HTML file to open it in Chrome or Edge. It needs no installation and no internet.

It plays the Fluid R3 sounds instead of Musyng Kite, because their licence clearly allows passing them on. The grand piano is the same in both.

## On an Android phone

Install `MIDI Keyboard.apk` (Android 8 or later). It has the sounds inside and needs no internet. Android warns about it because it does not come from the Play Store.

- **USB**: plug the keyboard in, and it connects by itself.
- **Bluetooth**: turn the keyboard on and tap **Connect MIDI keyboard**. Allow **Nearby devices** the first time. Do not pair it in the Android settings. Before Android 12, allow location and turn it on, because Android requires that to search for Bluetooth devices. After the first time, the app looks for the keyboard when it starts.

On a small screen, tap **Songs and settings** for the instrument, song and MIDI keyboard.

`npm run phone` still makes `share/MIDI Keyboard phone.html`, a small file to open with Chrome. It works for playing on the screen, but Chrome blocks MIDI keyboards for a page opened as a file.

### Building the Android app

`npm run android` makes `share/MIDI Keyboard.apk`. It needs Linux, a JDK and the Android SDK; `android/build.sh` lists the details. Every version must be signed with the same key, or Android refuses to update the app. The key is not in this repository. Raise the version in `package.json` for every new build.

## On an iPhone or iPad

Safari has no MIDI support, so with a MIDI keyboard the app must be opened in another browser, such as the free [MIDIWeb Browser](https://apps.apple.com/app/midiweb-browser/id6757226617) (iOS or iPadOS 17.6 or later). Playing on the screen works in Safari too. An HTML file saved on the device is only shown as a preview, so open the app through an address:

1. Double-click `phone.bat` on the computer, or run `npm run wifi`. If Windows asks, allow access on private networks.
2. Connect the iPhone or iPad to the same Wi-Fi.
3. In MIDIWeb Browser, open the `Network` address the window shows, such as `http://192.168.1.20:5174`.
4. Connect the MIDI keyboard with a USB cable or Bluetooth, then tap **Connect MIDI keyboard**.

The app is only reachable on your own network and while that window is open. The device needs internet for the sounds. The large offline file is not made for iPhone and iPad.

This has not been tried on a real iPhone or iPad yet.

## Learn a song

Pick a practice song, or open or drop a file:

| File | Notes |
| --- | --- |
| MIDI (`.mid`, `.midi`) | Drum tracks are left out. A single track is split into hands at middle C. |
| MusicXML (`.musicxml`, `.xml`, `.mxl`) | Sheet music, as exported by MuseScore and others. Repeats and numbered endings are followed. D.C., D.S. and coda jumps are not. |
| MuseScore (`.mscz`, `.mscx`) | Files from MuseScore 2, 3 and 4 (up to 4.7), opened directly. The same limits on jumps apply, and drum parts are left out. |

PDFs and photos of sheet music must be converted to MusicXML first, for example with Audiveris.

- **Listen**: the app plays the song.
- **Wait for me**: the song stops until you press the right keys.
- **In time**: the song keeps going. Within 0.07 seconds is Perfect, within 0.18 seconds is Good.

Accuracy is correct notes divided by correct, missed and wrong notes. Only the moment a key goes down is scored, not how long it is held. Untick a hand to have the app play it. Notes outside the keyboard size you choose are also played for you.

To practise a difficult section, choose its bars next to **Loop bars**. Bar numbers are shown on the left of the falling notes. Each round starts with two seconds to get ready and gets its own accuracy.

Pressing a key sends a wave of light up its lane, brighter the harder you play. It is left out if Windows is set to show fewer animations.

## Practise scales, chords and arpeggios

Choose **Scales, chords and arpeggios** under Song, then a key, one of 17 scales, the exercise and the hands. Exercises are placed where they fit your keyboard. They work like songs: listen, wait or in time, with speed, looping and accuracy.

Every falling note shows which finger to use: 1 is the thumb and 5 the little finger, on both hands. The number also appears on the key when it is time to play it. The thumb has a light circle, because that is where the hand moves along: the thumb passes under the fingers, or the fingers cross over the thumb. Major and minor scales use the usual fingering, and modes that of the scale they share their keys with. The other scales have no single standard, so theirs is a comfortable suggestion. Chords use fingers 1, 3 and 5, or 1, 2, 3 and 5 with a seventh. Arpeggios use the usual fingering for major and minor chords, which keeps the thumb on white keys where it can, and the same idea for the others. The app cannot see which finger you use, so it does not score it. Turn off **Finger numbers** to hide them.

The chords are the ones built on each note of the scale. Pentatonic scales use the chords of the full major or minor scale, and the blues scales use the I, IV and V chords. The whole tone, diminished and chromatic scales have no chord exercises.

## Play along with a backing track

Choose **Backing track** under Song, then a key and a chord progression. A band of electric piano, bass and drums plays it and starts again after about six minutes. Nothing is scored.

The name of the current chord stays above the keys. The keys of the chosen scale are marked in green, with the key note in orange. Each progression picks a scale that suits it. Choose another and the band changes its chords to match: Pop in C is C, G, Am, F in major and Cm, Gm, A♭, Fm in natural minor. The chords and the notes of the scale are listed next to the band. Some scales only change the marks on the keys: a pentatonic scale of the same kind, any pentatonic or blues scale over a blues progression, and whole tone, diminished and chromatic. Turn off **Piano** to play the chords yourself. Key, scale and band can be changed while it plays.

## Your own sounds

**Add sounds** makes an instrument from your own WAV files. MP3, OGG, FLAC and M4A work too, and you can also drop the files on the app.

- **One recording** is played higher or lower across all keys. The app listens for its pitch so that it is in tune. Far from the original key it sounds faster or slower.
- **Several recordings with notes in their names**, such as `Guitar C3.wav` and `Guitar F#3.wav`, go on those keys. The keys in between play the nearest one.
- **Other recordings**, such as drums, get one key each from middle C (C4) up.

You can change the keys before saving, or later with **Edit sounds**. A loop stored in a WAV file repeats while the key is held. There is one recording per key, so separate soft and loud recordings are not supported. The sounds are kept in this browser on this computer only.

## Key sensitivity

Move **Key sensitivity** to the right if soft playing is too quiet, or to the left if everything comes out too loud. After each note it shows how hard you pressed and the loudness used, from 1 to 127. It only affects a MIDI keyboard.

## Pitch wheel and effects

The pitch wheel bends the notes you hold by up to 2 semitones each way. The modulation wheel adds vibrato. Neither changes notes the app plays. The light above a key shows both: a bend or vibrato leaves the key and travels upwards, while the light above it keeps its shape. Distortion makes the light jagged.

**Effects** opens distortion, EQ, delay, echo and reverb, in the order the sound passes through them, plus a steady vibrato for keyboards without a modulation wheel. Delay repeats a note once. Echo repeats it several times, fading out. They apply to everything you hear and are remembered.

## Tips

Space plays and pauses. Bluetooth headphones and speakers add a delay, so use a cable or the built-in speakers for playing.

## Development

`npm run dev` starts the app, `npm test` runs the tests, `npm run build` type-checks and builds to `dist`.

- `src/session.ts`: following a song and scoring, with no audio or screen code
- `src/midiFile.ts`, `src/musicXml.ts`, `src/museScore.ts`: reading files; `src/score.ts` puts the bars of a score in playing order
- `src/audio.ts`, `src/instruments.ts`: sound
- `src/ownSounds.ts`: instruments made from your own recordings
- `src/theory.ts`: scales, chords and their spelling; `src/fingering.ts`: which finger plays each note of an exercise; `src/training.ts`: exercises and backing tracks; `src/drums.ts`: the drum kit
- `src/effects.ts`: the effects chain
- `src/input.ts`: MIDI and computer keyboard input
- `src/device.ts`: telling iPhones, iPads and Android phones apart
- `src/stage.ts`: drawing the falling notes and piano
- `scripts/share.ts`: packing the offline version
- `android/`: the Android app around the page; `src/androidMidi.ts` is the page's side of its MIDI input
- `src/main.ts`: connecting it all to the page

Sounds come from [smplr](https://github.com/danigb/smplr) and its sample libraries.
