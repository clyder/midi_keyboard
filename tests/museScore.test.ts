// @vitest-environment jsdom
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { loadSong } from '../src/loadSong';

const note = (pitch: number, extra = '') => `<Note>${extra}<pitch>${pitch}</pitch></Note>`;
const chord = (type: string, notes: string, extra = '') =>
  `<Chord>${extra}<durationType>${type}</durationType>${notes}</Chord>`;
const rest = '<Rest><durationType>measure</durationType><duration>4/4</duration></Rest>';
const bar = (voice: string, extra = '', attributes = '') =>
  `<Measure${attributes}>${extra}<voice>${voice}</voice></Measure>`;
const part = (staves = 1, extra = '') =>
  `<Part>${'<Staff/>'.repeat(staves)}<trackName>Piano</trackName><Instrument>${extra}</Instrument></Part>`;
const file = (body: string, version = '4.60') =>
  strToU8(`<?xml version="1.0"?><museScore version="${version}"><Score><Division>480</Division>${body}</Score></museScore>`);
const staff = (id: number, bars: string) => `<Staff id="${id}">${bars}</Staff>`;
const load = (data: Uint8Array) => loadSong(data, 'file name.mscx');
const rows = (data: Uint8Array) => load(data).notes.map((n) => [n.midi, n.time, n.duration, n.part]);
const spanner = (type: string, inner: string, where: string) =>
  `<Spanner type="${type}">${inner}${where ? `<next><location>${where}</location></next>` : '<prev><location/></prev>'}</Spanner>`;
const tieOut = spanner('Tie', '<Tie/>', '<measures>1</measures>');
const tieIn = spanner('Tie', '', '');

describe('MuseScore 3 and 4', () => {
  const piano = file(
    part(2) +
      staff(
        1,
        '<VBox><Text><style>title</style><text>My <b>piece</b></text></Text></VBox>' +
          bar(
            '<Tempo><tempo>1</tempo></Tempo>' +
              chord('half', note(72) + note(76)) +
              chord('quarter', note(77), '<dots>1</dots>') +
              chord('eighth', note(79, tieOut)),
          ) +
          bar(chord('quarter', note(79, tieIn)) + chord('eighth', note(60), '<acciaccatura/>')),
      ) +
      staff(2, bar(rest) + bar('<location><fractions>1/4</fractions></location>' + chord('half', note(48)))),
  );

  it('reads hands, chords, dots, ties, grace notes and tempo', () => {
    const song = load(piano);
    expect(song.title).toBe('My piece');
    expect(song.parts).toEqual(['Right hand', 'Left hand']);
    expect(song.bars).toEqual([0, 4]);
    expect(rows(piano)).toEqual([
      [72, 0, 2, 0],
      [76, 0, 2, 0],
      [77, 2, 1.5, 0],
      [79, 3.5, 1.5, 0],
      [48, 5, 2, 1],
    ]);
  });

  it('opens .mscz and picks the full score, not a separate part', () => {
    const zip = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfile full-path="score_style.mss"/></container>'),
      'Excerpts/Part/Part.mscx': file(part() + staff(1, bar(chord('whole', note(60))))),
      'score.mscx': piano,
    });
    expect(loadSong(zip, 'a.mscz').notes).toHaveLength(5);
  });

  it('reads tuplets, pickup bars, octave lines and time signatures', () => {
    const triplet = '<Tuplet><normalNotes>2</normalNotes><actualNotes>3</actualNotes></Tuplet>';
    const data = file(
      part() +
        staff(
          1,
          bar(
            '<TimeSig><sigN>3</sigN><sigD>4</sigD></TimeSig><Tempo><tempo>1</tempo></Tempo>' + chord('quarter', note(60)),
            '',
            ' len="1/4"',
          ) +
            bar(
              spanner('Ottava', '<Ottava><subtype>8va</subtype></Ottava>', '<fractions>1/2</fractions>') +
                triplet + chord('half', note(62)) + chord('quarter', note(64)) + chord('half', note(65)) + '<endTuplet/>' +
                chord('quarter', note(67)),
            ) +
            bar(chord('half', note(69), '<dots>1</dots>')),
        ),
    );
    const song = load(data);
    expect(song.title).toBe('file name');
    expect(song.bars).toEqual([0, 1, 4]);
    expect(song.notes.map((n) => [n.midi, +n.time.toFixed(3)])).toEqual([
      [60, 0],
      [74, 1],
      [76, 2.333],
      [65, 3],
      [67, 4.333],
      [69, 4],
    ].sort((a, b) => a[1] - b[1]));
  });

  const whole = (pitch: number, extra = '', lead = '') => bar(lead + chord('whole', note(pitch)), extra);
  const played = (bars: string) => load(file(part() + staff(1, bars))).notes.map((n) => 'C.D.EF.G.A.B'[n.midi - 60]).join('');
  const volta = (n: string) => spanner('Volta', `<Volta><endings>${n}</endings></Volta>`, '<measures>1</measures>');
  const back = '<endRepeat>2</endRepeat>';

  it('follows repeats and endings', () => {
    expect(played(whole(60) + whole(62, '<startRepeat/>') + whole(64, back) + whole(65))).toBe('CDEDEF');
    expect(played(whole(60) + whole(62, back, volta('1')) + whole(64, '', volta('2')) + whole(65))).toBe('CDCEF');
    // The last ending can also be the start of the next section.
    expect(played(whole(60) + whole(62, back, volta('1')) + whole(64, '<startRepeat/>', volta('2')) + whole(65, back))).toBe(
      'CDCEFEF',
    );
  });

  it('plays "repeat the last bar" signs', () => {
    expect(played(whole(60) + whole(62) + bar('<MeasureRepeat><subtype>1</subtype></MeasureRepeat>'))).toBe('CDD');
    expect(
      played(
        whole(60) +
          whole(62) +
          bar('<MeasureRepeat><subtype>2</subtype></MeasureRepeat>', '<measureRepeatCount>1</measureRepeatCount>') +
          bar(rest, '<measureRepeatCount>2</measureRepeatCount>'),
      ),
    ).toBe('CDCD');
  });

  it('leaves out drums, tablature copies and collapsed rests', () => {
    const notes = bar(chord('whole', note(60)));
    const song = load(
      file(
        part(1, '<useDrumset>1</useDrumset>') +
          '<Part><Staff><eid>a</eid></Staff><Staff><linkedTo>a</linkedTo></Staff><trackName>Guitar</trackName></Part>' +
          staff(1, notes + bar(rest)) +
          staff(2, notes + bar(rest, '<multiMeasureRest>1</multiMeasureRest>') + bar(rest)) +
          staff(3, notes + bar(rest)),
      ),
    );
    expect(song.parts).toEqual(['Guitar']);
    expect(song.notes).toHaveLength(1);
    expect(song.bars).toHaveLength(2);
    expect(song.warnings.join()).toContain('drum');
  });

  it('warns about jumps and formats it does not know', () => {
    expect(load(file(part() + staff(1, whole(60, '<Jump/>')))).warnings.join()).toContain('D.C.');
    expect(load(file(part() + staff(1, whole(60)) + '<SpannerMap/>', '4.80')).warnings.join()).toContain('newer');
    expect(() => load(file('', '1.14'))).toThrow(/very old/);
    expect(() => load(strToU8('<museScore'))).toThrow(/damaged/);
  });
});

it('reads MuseScore 2 files, with voices, ties, tuplets and endings by number', () => {
  const data = file(
    part() +
      staff(
        1,
        `<Measure><Tempo><tempo>1</tempo></Tempo>
        <Tuplet id="1"><normalNotes>2</normalNotes><actualNotes>3</actualNotes></Tuplet>
        ${chord('half', note(72), '<Tuplet>1</Tuplet>')}${chord('half', note(74), '<Tuplet>1</Tuplet>')}
        ${chord('half', note(76, '<Tie id="2"/>'), '<Tuplet>1</Tuplet>')}
        <tick>960</tick><Chord><track>1</track><durationType>half</durationType>${note(60)}</Chord></Measure>
        <Measure><endRepeat>2</endRepeat><Volta id="3"><endings>1</endings></Volta>${chord('whole', note(76, '<endSpanner id="2"/>'))}</Measure>
        <Measure><endSpanner id="3"/><Volta id="4"><endings>2</endings></Volta>${chord('whole', note(65))}<endSpanner id="4"/></Measure>`,
      ),
    '2.06',
  );
  const notes = rows(data).map((r) => r.map((v) => +v.toFixed(2)));
  expect(notes).toEqual([
    [72, 0, 1.33, 0],
    [74, 1.33, 1.33, 0],
    [60, 2, 2, 0],
    [76, 2.67, 5.33, 0],
    [72, 8, 1.33, 0],
    [74, 9.33, 1.33, 0],
    [60, 10, 2, 0],
    [76, 10.67, 1.33, 0],
    [65, 12, 4, 0],
  ]);
});
