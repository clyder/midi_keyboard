// @vitest-environment jsdom
import * as tone from '@tonejs/midi';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { loadSong } from '../src/loadSong';

const Midi = tone.Midi ?? (tone as any).default.Midi;
const xml = (body: string, parts = '<score-part id="P1"><part-name>Piano</part-name></score-part>') =>
  `<?xml version="1.0"?><!DOCTYPE score-partwise PUBLIC "x" "y"><score-partwise><work><work-title>Test</work-title></work><part-list>${parts}</part-list>${body}</score-partwise>`;
const n = (step: string, octave: number, duration: number, extra = '', lead = '') =>
  `<note>${lead}<pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration>${extra}</note>`;
const load = (s: string, name = 'a.musicxml') => loadSong(strToU8(s), name);

describe('MusicXML', () => {
  const twoHands = xml(`<part id="P1"><measure number="1">
    <attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
    <direction><sound tempo="60"/></direction>
    ${n('C', 5, 4, '<staff>1</staff>')}${n('E', 5, 4, '<staff>1</staff>', '<chord/>')}
    ${n('G', 5, 4, '<tie type="start"/><staff>1</staff>')}
    <backup><duration>8</duration></backup>${n('C', 3, 8, '<staff>2</staff>')}
    </measure><measure number="2"><direction><sound tempo="120"/></direction>
    ${n('G', 5, 4, '<tie type="stop"/><staff>1</staff>')}${n('A', 5, 4, '<staff>1</staff>')}</measure></part>`);

  it('reads chords, hands, ties and tempo changes', () => {
    const s = load(twoHands);
    expect(s.title).toBe('Test');
    expect(s.parts).toEqual(['Right hand', 'Left hand']);
    expect(s.notes.map((x) => [x.midi, x.time, x.duration, x.part])).toEqual([
      [48, 0, 4, 1],
      [72, 0, 2, 0],
      [76, 0, 2, 0],
      [79, 2, 3, 0],
      [81, 5, 1, 0],
    ]);
    expect(s.bars).toEqual([0, 4]);
  });

  it('reads compressed .mxl', () => {
    const zip = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="s.xml"/></rootfiles></container>'),
      's.xml': strToU8(twoHands),
    });
    expect(loadSong(zip, 'a.mxl').notes).toHaveLength(5);
  });

  const bar = (step: string, start = '', end = '') => `<measure>${start}${n(step, 4, 4)}${end}</measure>`;
  const played = (body: string) =>
    load(xml(`<part id="P1">${body}</part>`)).notes.map((x) => 'C.D.EF.G.A.B'[x.midi - 60]).join('');
  const back = '<barline><repeat direction="backward"/></barline>';
  const fwd = '<barline><repeat direction="forward"/></barline>';
  const ending = (num: string, type: string, extra = '') => `<barline><ending number="${num}" type="${type}"/>${extra}</barline>`;

  it('follows repeats', () => {
    expect(played(bar('C') + bar('D', '', back) + bar('E'))).toBe('CDCDE');
    expect(played(bar('C') + bar('D', fwd) + bar('E', '', back) + bar('F'))).toBe('CDEDEF');
    expect(played(bar('C', '', back) + bar('D', '', back))).toBe('CCDD');
  });
  it('follows first and second endings', () => {
    const body =
      bar('C') +
      bar('D', ending('1', 'start'), ending('1', 'stop', '<repeat direction="backward"/>')) +
      bar('E', ending('2', 'start'), ending('2', 'stop')) +
      bar('F') +
      bar('G', '', back);
    expect(played(body)).toBe('CDCEFGFG');
    const both =
      bar('C') +
      bar('D', ending('1,2', 'start'), ending('1,2', 'stop', '<repeat direction="backward"/>')) +
      bar('E', ending('3', 'start'), ending('3', 'stop', '<repeat direction="backward"/>')) +
      bar('F');
    expect(played(both)).toBe('CDCDCEF');
  });
});

describe('MIDI', () => {
  it('finds the hands from pitch and ignores drums', () => {
    const m = new Midi();
    m.header.setTempo(120);
    m.addTrack().addNote({ midi: 40, time: 0, duration: 1 });
    m.addTrack().addNote({ midi: 72, time: 0.5, duration: 1 });
    const drums = m.addTrack();
    drums.channel = 9;
    drums.addNote({ midi: 36, time: 0, duration: 1 });
    const s = loadSong(m.toArray(), 'song.mid');
    expect(s.title).toBe('song');
    expect(s.parts).toEqual(['Right hand', 'Left hand']);
    expect(s.notes.map((x) => [x.midi, x.part])).toEqual([[40, 1], [72, 0]]);
    expect(s.bars[0]).toBe(0);
    expect(s.warnings.join()).toContain('drum');
  });
  it('splits a single track at middle C', () => {
    const m = new Midi();
    m.addTrack().addNote({ midi: 40, time: 0, duration: 1 }).addNote({ midi: 72, time: 0, duration: 1 });
    expect(loadSong(m.toArray(), 'x.mid').notes.map((x) => x.part)).toEqual([1, 0]);
  });
});

it('explains files it cannot use', () => {
  expect(() => loadSong(strToU8('%PDF-1.7'), 'a.pdf')).toThrow(/picture/);
  expect(() => loadSong(strToU8('hello'), 'a.txt')).toThrow(/not supported/);
  expect(() => loadSong(strToU8('MThd'), 'a.mid')).toThrow();
  expect(() => load('<html></html>', 'a.xml')).toThrow(/not a music score/);
  expect(() => load('<a', 'a.xml')).toThrow(/damaged/);
});

it('keeps time over cue notes without playing them', () => {
  const s = load(xml(`<part id="P1"><measure>${n('C', 5, 1, '', '<cue/>')}${n('D', 5, 1)}</measure></part>`));
  expect(s.notes.map((x) => [x.midi, x.time])).toEqual([[74, 0.5]]);
});
