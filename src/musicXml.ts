import { strFromU8, unzipSync } from 'fflate';
import { finishSong, type Song, type SongNote } from './song';

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Compressed MusicXML (.mxl) is a zip whose container.xml names the score. */
export function unpackMxl(data: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch {
    throw new Error('This .mxl file is damaged and could not be opened.');
  }
  const container = files['META-INF/container.xml'];
  const named = container && decodeXml(container).match(/full-path\s*=\s*["']([^"']+)["']/)?.[1];
  const path =
    named && files[named]
      ? named
      : Object.keys(files).find((f) => /\.(musicxml|xml)$/i.test(f) && !f.startsWith('META-INF'));
  if (!path) throw new Error('This .mxl file has no score inside.');
  return decodeXml(files[path]);
}

export function decodeXml(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  return strFromU8(data).replace(/^\uFEFF/, '');
}

const child = (el: Element, tag: string) => [...el.children].find((c) => c.tagName === tag);
const text = (el: Element | undefined, tag: string) => (el && child(el, tag)?.textContent?.trim()) || '';
const num = (value: string | null | undefined, fallback: number) => {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? n : fallback;
};

interface RawNote {
  midi: number;
  start: number; // in quarter notes from the start of the bar
  length: number;
  staff: number;
  tieStart: boolean;
  tieStop: boolean;
}
interface Bar {
  notes: RawNote[][]; // per part
  tempos: { at: number; bpm: number }[];
  length: number;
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
    warnings.push('D.C., D.S. and coda jumps are not followed, so the score plays straight through.');
  }

  // Lay the bars out in playing order.
  const order = playingOrder(measuresOf(partEls[0]), barCount);
  const tempos: { q: number; bpm: number }[] = [{ q: 0, bpm: 120 }];
  const barStarts: number[] = [];
  const staffKeys: string[] = [];
  const placed: { midi: number; q: number; length: number; staff: string }[] = [];
  const openTies = new Map<string, (typeof placed)[number]>();
  let q = 0;
  for (const index of order) {
    const bar = bars[index];
    barStarts.push(q);
    for (const t of bar.tempos) tempos.push({ q: q + t.at, bpm: t.bpm });
    bar.notes.forEach((notes, p) => {
      for (const n of notes) {
        const staff = `${p}:${n.staff}`;
        if (!staffKeys.includes(staff)) staffKeys.push(staff);
        const tieKey = `${p}:${n.midi}`;
        const tied = n.tieStop ? openTies.get(tieKey) : undefined;
        let note = tied;
        if (tied) {
          tied.length = q + n.start + n.length - tied.q;
        } else {
          note = { midi: n.midi, q: q + n.start, length: n.length, staff };
          placed.push(note);
        }
        if (n.tieStart) openTies.set(tieKey, note!);
        else openTies.delete(tieKey);
      }
    });
    q += bar.length;
  }

  const seconds = tempoMap(tempos);
  staffKeys.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const parts = staffKeys.map((key) => {
    const [p, staff] = key.split(':').map(Number);
    const staves = staffKeys.filter((k) => k.startsWith(`${p}:`)).length;
    const name = partNames.get(partEls[p].getAttribute('id')) || `Part ${p + 1}`;
    if (staves !== 2) return staves === 1 ? name : `${name} ${staff}`;
    const hand = staff === 1 ? 'Right hand' : 'Left hand';
    return partEls.length === 1 ? hand : `${name}: ${hand.toLowerCase()}`;
  });
  const notes: SongNote[] = placed.map((n) => {
    const time = seconds(n.q);
    return {
      midi: n.midi,
      time,
      duration: Math.max(seconds(n.q + n.length) - time, 0.05),
      velocity: 80,
      part: staffKeys.indexOf(n.staff),
    };
  });

  const title = text(child(root, 'work'), 'work-title') || text(root, 'movement-title') || fallbackTitle;
  return finishSong({ title, notes, parts, bars: barStarts.map(seconds), warnings });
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
        if (child(el, 'grace') || child(el, 'cue')) continue;
        const length = num(text(el, 'duration'), 0) / divisions;
        const inChord = !!child(el, 'chord');
        const start = inChord ? chordStart : cursor;
        if (!inChord) {
          chordStart = cursor;
          cursor += length;
        }
        const pitch = child(el, 'pitch');
        if (pitch && length > 0) {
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

/** Expands repeat signs and numbered endings into the order bars are played. */
export function playingOrder(measures: Element[], count: number): number[] {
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
  const passes: (number[] | null)[] = [];
  let open: number[] | null = null;
  for (const bar of info) {
    if (bar.start !== null) open = (bar.start.match(/\d+/g) ?? ['1']).map(Number);
    passes.push(open);
    if (bar.stop) open = null;
  }

  const order: number[] = [];
  let from = 0;
  let pass = 1;
  let i = 0;
  while (i < count && order.length < 20000) {
    if (info[i].forward && i !== from) {
      from = i;
      pass = 1;
    }
    // Leaving the endings behind means the repeated section is over.
    if (i > 0 && i !== from && passes[i - 1] && !passes[i]) {
      from = i;
      pass = 1;
    }
    const allowed = passes[i];
    if (allowed && !allowed.includes(pass)) {
      i++;
      continue;
    }
    order.push(i);
    // With numbered endings, go back only if one of them is meant for the next pass.
    const again = allowed ? endingFor(passes, i, pass + 1) : pass < info[i].times;
    if (info[i].times > 0 && again) {
      pass++;
      i = from;
    } else {
      if (info[i].times > 0 && !allowed) {
        from = i + 1;
        pass = 1;
      }
      i++;
    }
  }
  return order;
}

function endingFor(passes: (number[] | null)[], near: number, pass: number): boolean {
  let first = near;
  while (first > 0 && passes[first - 1]) first--;
  for (let i = first; passes[i]; i++) if (passes[i]!.includes(pass)) return true;
  return false;
}

function tempoMap(changes: { q: number; bpm: number }[]): (q: number) => number {
  const sorted = [...changes].sort((a, b) => a.q - b.q);
  const points: { q: number; bpm: number; at: number }[] = [];
  for (const c of sorted) {
    const last = points[points.length - 1];
    points.push({ ...c, at: last ? last.at + ((c.q - last.q) * 60) / last.bpm : 0 });
  }
  return (q) => {
    let lo = 0;
    let hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (points[mid].q <= q) lo = mid;
      else hi = mid - 1;
    }
    return points[lo].at + ((q - points[lo].q) * 60) / points[lo].bpm;
  };
}
