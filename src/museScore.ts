import { type Bar, type BarRepeat, buildSong, child, JUMP_WARNING, num, type RawNote, text } from './score';
import type { Song } from './song';

/** Lengths in quarter notes. */
const LENGTHS: Record<string, number> = {
  long: 16,
  breve: 8,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  '16th': 1 / 4,
  '32nd': 1 / 8,
  '64th': 1 / 16,
  '128th': 1 / 32,
  '256th': 1 / 64,
  '512th': 1 / 128,
  '1024th': 1 / 256,
};
/** Older files write the number, newer ones the name. */
const OTTAVAS: Record<string, number> = {
  '8va': 12, '8vb': -12, '15ma': 24, '15mb': -24, '22ma': 36, '22mb': -36,
  '0': 12, '1': -12, '2': 24, '3': -24, '4': 36, '5': -36,
};
const GRACE = /^(appoggiatura|acciaccatura|grace\d+(after)?)$/;

const children = (el: Element, tag: string) => [...el.children].filter((c) => c.tagName === tag);

/** Reads "3/8", or z="3" n="8" from MuseScore 2, as quarter notes. */
function fraction(el: Element | undefined): number {
  if (!el) return 0;
  const z = el.getAttribute('z');
  const [top, bottom] = z ? [z, el.getAttribute('n')] : (el.textContent ?? '').split('/');
  return (num(top, 0) * 4) / (num(bottom, 4) || 4);
}

interface Line {
  start: number;
  end: number;
}

/** Reads the XML inside MuseScore files (.mscx, and .mscz once unzipped) from MuseScore 2 and newer. */
export function parseMuseScore(xml: string, fallbackTitle: string): Song {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This MuseScore file is damaged and could not be read.');
  const root = doc.documentElement;
  const score = child(root, 'Score');
  if (num(root.getAttribute('version'), 0) < 2 || !score) {
    throw new Error('This file is from a very old MuseScore. Open it in a newer version, save it and try again.');
  }

  const staffEls = children(score, 'Staff');
  // A multi-measure rest is written again as one long bar, next to the bars it stands for.
  const measuresOf = (staff: Element) => children(staff, 'Measure').filter((m) => !child(m, 'multiMeasureRest'));
  const main = staffEls.length > 0 ? measuresOf(staffEls[0]) : [];
  const lengths = barLengths(main);
  const starts: number[] = [];
  let total = 0;
  for (const length of lengths) {
    starts.push(total);
    total += length;
  }

  const warnings: string[] = [];
  const partNames: string[] = [];
  const bars: Bar[] = lengths.map((length) => ({ notes: [], tempos: [], length }));
  const voltas: (Line & { endings: number[] })[] = [];
  const division = num(text(score, 'Division'), 480);
  const seen = new Set<string>();
  let index = 0;
  for (const partEl of children(score, 'Part')) {
    const instrument = child(partEl, 'Instrument');
    const drums = !!instrument && text(instrument, 'useDrumset') === '1';
    const staves: Element[] = [];
    for (const staff of children(partEl, 'Staff')) {
      const el = staffEls[index++];
      // Tablature next to normal notation holds the same notes a second time.
      const copy = children(staff, 'linkedTo').some((l) => seen.has(l.textContent?.trim() ?? ''));
      seen.add(String(index)).add(text(staff, 'eid'));
      if (el && !copy) staves.push(el);
    }
    if (drums && !warnings.length) warnings.push('The drum part was left out.');
    const part = partNames.length;
    if (!drums) {
      partNames.push(text(partEl, 'trackName') || text(instrument, 'trackName') || text(instrument, 'longName'));
      for (const bar of bars) bar.notes.push([]);
    }
    staves.forEach((staff, i) => {
      const read = readStaff(measuresOf(staff), i + 1, starts, lengths, division);
      read.tempos.forEach((tempos, b) => bars[b].tempos.push(...tempos));
      voltas.push(...read.voltas);
      if (!drums) read.notes.forEach((notes, b) => bars[b].notes[part].push(...notes));
    });
  }

  // MuseScore 4.8 stores lines and ties in a new way.
  if (child(score, 'SpannerMap')) {
    warnings.push('This file is from a newer MuseScore than this app knows, so ties and repeats may be wrong. Exporting it as MusicXML works better.');
  }
  if (score.querySelector('Jump')) warnings.push(JUMP_WARNING);

  const repeats = main.map((measure, i): BarRepeat => {
    const volta = voltas.find((v) => starts[i] > v.start - 0.001 && starts[i] < v.end - 0.001);
    const before = main[i - 1];
    const newSection = !!before && children(before, 'LayoutBreak').some((b) => text(b, 'subtype') === 'section');
    const back = child(measure, 'endRepeat');
    return {
      forward: newSection || !!child(measure, 'startRepeat'),
      times: back ? Math.max(2, num(back.textContent, 2)) : 0,
      endings: volta ? volta.endings : null,
    };
  });

  return buildSong({ title: readTitle(score, staffEls[0]) || fallbackTitle, partNames, bars, repeats, warnings });
}

function readTitle(score: Element, firstStaff: Element | undefined): string {
  const heading = [...(firstStaff?.querySelectorAll('VBox > Text') ?? [])].find(
    (t) => text(t, 'style').toLowerCase() === 'title',
  );
  const tag = children(score, 'metaTag').find((t) => t.getAttribute('name') === 'workTitle');
  const titles = [text(heading, 'text'), tag?.textContent?.trim() ?? ''];
  return titles.find((t) => t && t !== 'Untitled score' && t !== 'Title')?.replace(/\s+/g, ' ') ?? '';
}

function barLengths(measures: Element[]): number[] {
  let nominal = 4;
  let next = 0;
  return measures.map((measure) => {
    if (next) nominal = next;
    next = 0;
    let started = false;
    for (const el of (child(measure, 'voice') ?? measure).children) {
      if (el.tagName === 'Chord' || el.tagName === 'Rest') started = true;
      if (el.tagName !== 'TimeSig') continue;
      const length = ((num(text(el, 'sigN'), 4) * 4) / num(text(el, 'sigD'), 4)) * stretchOf(el);
      // At the end of a bar it announces the time signature of the next one.
      if (started) next = length;
      else nominal = length;
    }
    const len = measure.getAttribute('len')?.split('/').map(Number);
    return len && len[0] > 0 && len[1] > 0 ? (len[0] * 4) / len[1] : nominal;
  });
}

/** A staff can have its own time signature, squeezed to fit the bars of the others. */
const stretchOf = (timeSig: Element) => num(text(timeSig, 'stretchD'), 1) / (num(text(timeSig, 'stretchN'), 1) || 1);

function readStaff(measures: Element[], staff: number, starts: number[], lengths: number[], division: number) {
  const notes: RawNote[][] = starts.map(() => []);
  const tempos: Bar['tempos'][] = starts.map(() => []);
  const voltas: (Line & { endings: number[] })[] = [];
  const ottavas: (Line & { shift: number })[] = [];
  // MuseScore 2 closes ties, voltas and ottavas by number.
  const lines = new Map<string, Line>();
  const ties = new Set<string>();
  const ends = new Map<string, number>();
  const tuplets = new Map<string, number>();
  let stretch = 1;

  const addLine = (el: Element, line: Line) => {
    if (el.tagName === 'Volta') {
      const endings = (text(el, 'endings').match(/\d+/g) ?? ['1']).map(Number);
      voltas.push(Object.assign(line, { endings }));
    } else {
      ottavas.push(Object.assign(line, { shift: OTTAVAS[text(el, 'subtype')] ?? 12 }));
    }
  };

  measures.slice(0, starts.length).forEach((measure, b) => {
    const voices = children(measure, 'voice');
    for (const voice of voices.length > 0 ? voices : [measure]) {
      let cursor = 0;
      const open: number[] = [];
      for (const el of voice.children) {
        const tag = el.tagName;
        if (tag === 'location') {
          cursor += fraction(child(el, 'fractions'));
        } else if (tag === 'tick') {
          cursor = num(el.textContent, 0) / division - starts[b];
        } else if (tag === 'move') {
          cursor = fraction(el);
        } else if (tag === 'TimeSig') {
          if (cursor === 0) stretch = stretchOf(el);
        } else if (tag === 'Tempo') {
          const perSecond = num(text(el, 'tempo'), 0);
          if (perSecond > 0) tempos[b].push({ at: cursor, bpm: perSecond * 60 });
        } else if (tag === 'Tuplet') {
          const id = el.getAttribute('id');
          const outer = id ? (tuplets.get(text(el, 'Tuplet')) ?? 1) : (open[open.length - 1] ?? 1);
          const ratio = (outer * num(text(el, 'normalNotes'), 1)) / (num(text(el, 'actualNotes'), 1) || 1);
          if (id) tuplets.set(id, ratio);
          else open.push(ratio);
        } else if (tag === 'endTuplet') {
          open.pop();
        } else if (tag === 'Volta' || tag === 'Ottava') {
          const id = el.getAttribute('id') ?? '';
          const line = { start: starts[b] + cursor, end: ends.get(id) ?? Infinity };
          lines.set(id, line);
          addLine(el, line);
        } else if (tag === 'endSpanner') {
          const id = el.getAttribute('id') ?? '';
          const line = lines.get(id);
          ends.set(id, starts[b] + cursor);
          if (line) line.end = starts[b] + cursor;
        } else if (tag === 'Spanner') {
          const inner = child(el, 'Volta') ?? child(el, 'Ottava');
          const next = child(el, 'next');
          if (inner && next) {
            const to = child(next, 'location');
            const last = b + num(text(to, 'measures'), 0);
            const at = starts[last] ?? starts[starts.length - 1] + lengths[lengths.length - 1];
            const end = at + cursor + fraction(to && child(to, 'fractions'));
            addLine(inner, { start: starts[b] + cursor, end });
          }
        } else if (tag === 'Chord' || tag === 'Rest') {
          if ([...el.children].some((c) => GRACE.test(c.tagName))) continue;
          const ratio = open[open.length - 1] ?? tuplets.get(text(el, 'Tuplet')) ?? 1;
          const length = lengthOf(el, lengths[b] / stretch) * ratio * stretch;
          for (const note of children(el, 'Note')) {
            const tieEls = children(note, 'Spanner').filter((s) => s.getAttribute('type') === 'Tie');
            const oldTie = child(note, 'Tie')?.getAttribute('id');
            const tieStop =
              tieEls.some((s) => child(s, 'prev')) ||
              children(note, 'endSpanner').some((s) => ties.delete(s.getAttribute('id') ?? ''));
            if (oldTie) ties.add(oldTie);
            if (text(note, 'play') === '0') continue;
            notes[b].push({
              midi: num(text(note, 'pitch'), -1),
              start: cursor,
              length,
              staff,
              tieStart: !!oldTie || tieEls.some((s) => child(s, 'next')),
              tieStop,
            });
          }
          cursor += length;
        }
      }
    }
    // Later notes in a bar can come from an earlier voice, and ties need them in order.
    notes[b].sort((x, y) => x.start - y.start);
  });

  notes.forEach((bar, b) => {
    for (const note of bar) {
      const at = starts[b] + note.start;
      const line = ottavas.find((o) => at > o.start - 0.001 && at < o.end - 0.001);
      if (line && note.midi >= 0) note.midi += line.shift;
    }
  });
  repeatBars(measures, notes);
  return { notes, tempos, voltas };
}

function lengthOf(el: Element, wholeBar: number): number {
  const type = text(el, 'durationType');
  if (type === 'measure' || !type) return wholeBar;
  const written = child(el, 'duration');
  if (written) return fraction(written);
  return (LENGTHS[type] ?? 1) * (2 - 0.5 ** num(text(el, 'dots'), 0));
}

/** Fills in bars marked with a "repeat the last bar(s)" sign. */
function repeatBars(measures: Element[], notes: RawNote[][]) {
  measures.slice(0, notes.length).forEach((measure, b) => {
    const sign = measure.querySelector('MeasureRepeat, RepeatMeasure');
    if (!sign) return;
    const size = sign.tagName === 'MeasureRepeat' ? num(text(sign, 'subtype'), 1) : 1;
    const first = b - num(text(measure, 'measureRepeatCount'), 1) + 1;
    for (let i = first; i < first + size; i++) {
      if (notes[i] && notes[i - size]) notes[i] = notes[i - size].map((n) => ({ ...n }));
    }
  });
}
