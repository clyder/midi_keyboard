import { strFromU8, unzipSync } from 'fflate';
import { type Bar, type BarRepeat, buildSong, child, JUMP_WARNING, num, text } from './score';
import type { Song } from './song';

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Compressed MusicXML (.mxl) and MuseScore (.mscz) files are zips whose container.xml names the score. */
export function unpackScore(data: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch {
    throw new Error('This file is damaged and could not be opened.');
  }
  const container = files['META-INF/container.xml'];
  const named = container && decodeXml(container).match(/full-path\s*=\s*["']([^"']+)["']/)?.[1];
  // Separate parts sit in folders next to the full MuseScore score.
  const path =
    Object.keys(files).find((f) => /^[^/]+\.mscx$/i.test(f)) ??
    (named && files[named]
      ? named
      : Object.keys(files).find((f) => /\.(musicxml|xml)$/i.test(f) && !f.startsWith('META-INF')));
  if (!path) throw new Error('This file has no score inside.');
  return decodeXml(files[path]);
}

export function decodeXml(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  return strFromU8(data).replace(/^\uFEFF/, '');
}

export function parseMusicXml(xml: string, fallbackTitle: string): Song {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (doc.querySelector('parsererror')) throw new Error('This MusicXML file is damaged and could not be read.');
  if (root.tagName === 'score-timewise') {
    throw new Error('This is a rare "timewise" MusicXML file. Open it in MuseScore and export it again.');
  }
  if (root.tagName !== 'score-partwise') throw new Error('This XML file is not a music score.');

  const partEls = [...root.children].filter((c) => c.tagName === 'part');
  if (partEls.length === 0) throw new Error('This score has no parts.');
  const partNames = new Map(
    [...root.querySelectorAll('part-list > score-part')].map((p) => [p.getAttribute('id'), text(p, 'part-name')]),
  );

  const measuresOf = (part: Element) => [...part.children].filter((c) => c.tagName === 'measure');
  const barCount = Math.max(...partEls.map((p) => measuresOf(p).length));
  const bars: Bar[] = Array.from({ length: barCount }, () => ({
    notes: partEls.map(() => []),
    tempos: [],
    length: 0,
  }));
  const nominal: number[] = new Array(barCount).fill(4);
  partEls.forEach((part, p) => readPart(measuresOf(part), p, bars, nominal));
  bars.forEach((bar, i) => {
    if (bar.length === 0) bar.length = nominal[i];
  });

  const warnings: string[] = [];
  if (root.querySelector('sound[dacapo], sound[dalsegno], sound[tocoda], direction-type > segno, direction-type > coda')) {
    warnings.push(JUMP_WARNING);
  }

  const title = text(child(root, 'work'), 'work-title') || text(root, 'movement-title') || fallbackTitle;
  return buildSong({
    title,
    partNames: partEls.map((p) => partNames.get(p.getAttribute('id')) ?? ''),
    bars,
    repeats: readRepeats(measuresOf(partEls[0]), barCount),
    warnings,
  });
}

function readPart(measures: Element[], part: number, bars: Bar[], nominal: number[]) {
  let divisions = 1;
  let transpose = 0;
  let barLength = 4;
  measures.forEach((measure, index) => {
    const bar = bars[index];
    let cursor = 0;
    let chordStart = 0;
    let furthest = 0;
    for (const el of measure.children) {
      if (el.tagName === 'attributes') {
        divisions = num(text(el, 'divisions'), divisions) || 1;
        const time = child(el, 'time');
        if (time) barLength = (num(text(time, 'beats'), 4) * 4) / num(text(time, 'beat-type'), 4);
        const shift = child(el, 'transpose');
        if (shift) transpose = num(text(shift, 'chromatic'), 0) + 12 * num(text(shift, 'octave-change'), 0);
      } else if (el.tagName === 'backup') {
        cursor = Math.max(0, cursor - num(text(el, 'duration'), 0) / divisions);
      } else if (el.tagName === 'forward') {
        cursor += num(text(el, 'duration'), 0) / divisions;
      } else if (el.tagName === 'direction' || el.tagName === 'sound') {
        const bpm = readTempo(el);
        if (bpm > 0) bar.tempos.push({ at: cursor, bpm });
      } else if (el.tagName === 'note') {
        if (child(el, 'grace')) continue;
        const length = num(text(el, 'duration'), 0) / divisions;
        const inChord = !!child(el, 'chord');
        const start = inChord ? chordStart : cursor;
        if (!inChord) {
          chordStart = cursor;
          cursor += length;
        }
        const pitch = child(el, 'pitch');
        if (pitch && length > 0 && !child(el, 'cue')) {
          const ties = [...el.children].filter((c) => c.tagName === 'tie').map((t) => t.getAttribute('type'));
          bar.notes[part].push({
            midi:
              12 * (num(text(pitch, 'octave'), 4) + 1) +
              (STEPS[text(pitch, 'step')] ?? 0) +
              Math.round(num(text(pitch, 'alter'), 0)) +
              transpose,
            start,
            length,
            staff: num(text(el, 'staff'), 1),
            tieStart: ties.includes('start'),
            tieStop: ties.includes('stop'),
          });
        }
      }
      furthest = Math.max(furthest, cursor);
    }
    bar.length = Math.max(bar.length, furthest);
    nominal[index] = barLength;
  });
}

function readTempo(el: Element): number {
  const sound = el.tagName === 'sound' ? el : child(el, 'sound');
  const direct = num(sound?.getAttribute('tempo'), 0);
  if (direct > 0) return direct;
  const mark = el.querySelector('metronome');
  if (!mark) return 0;
  const units: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 };
  const unit = (units[text(mark, 'beat-unit')] ?? 1) * (child(mark, 'beat-unit-dot') ? 1.5 : 1);
  return num(text(mark, 'per-minute').replace(/^\D+/, ''), 0) * unit;
}

/** Finds the repeat signs and numbered endings. */
function readRepeats(measures: Element[], count: number): BarRepeat[] {
  const info = Array.from({ length: count }, (_, i) => {
    const lines = measures[i] ? [...measures[i].children].filter((c) => c.tagName === 'barline') : [];
    const repeats = lines.map((l) => child(l, 'repeat')).filter((r) => !!r);
    const endings = lines.map((l) => child(l, 'ending')).filter((e) => !!e);
    const back = repeats.find((r) => r.getAttribute('direction') === 'backward');
    return {
      forward: repeats.some((r) => r.getAttribute('direction') === 'forward'),
      times: back ? Math.max(2, num(back.getAttribute('times'), 2)) : 0,
      start: endings.find((e) => e.getAttribute('type') === 'start')?.getAttribute('number') ?? null,
      stop: endings.some((e) => e.getAttribute('type') !== 'start'),
    };
  });
  // Numbered endings can span several bars.
  let open: number[] | null = null;
  return info.map((bar) => {
    if (bar.start !== null) open = (bar.start.match(/\d+/g) ?? ['1']).map(Number);
    const endings = open;
    if (bar.stop) open = null;
    return { forward: bar.forward, times: bar.times, endings };
  });
}
