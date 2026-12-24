import { parseMidi } from './midiFile';
import { parseMuseScore } from './museScore';
import { decodeXml, parseMusicXml, unpackScore } from './musicXml';
import type { Song } from './song';

export const ACCEPTED = '.mid,.midi,.musicxml,.mxl,.xml,.mscz,.mscx';

export function loadSong(data: Uint8Array, fileName: string): Song {
  const title = fileName.replace(/\.[^.]+$/, '');
  const magic = String.fromCharCode(...data.subarray(0, 4));
  if (magic === 'MThd' || magic === 'RIFF') return parseMidi(data, title);
  if (magic.startsWith('PK')) return parseScore(unpackScore(data), title);
  if (magic === '%PDF' || /\.(pdf|png|jpe?g|webp|heic)$/i.test(fileName)) {
    throw new Error(
      'A PDF or photo is only a picture of the music, so it cannot be played directly. Convert it to MusicXML first, for example with the free program Audiveris.',
    );
  }
  if (/\.(musicxml|xml|mscx)$/i.test(fileName)) return parseScore(decodeXml(data), title);
  throw new Error('This file type is not supported. Use MIDI (.mid), MusicXML (.musicxml, .mxl) or MuseScore (.mscz, .mscx).');
}

function parseScore(xml: string, title: string): Song {
  return /<museScore\b/.test(xml.slice(0, 1000)) ? parseMuseScore(xml, title) : parseMusicXml(xml, title);
}
