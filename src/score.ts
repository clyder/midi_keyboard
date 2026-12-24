import { finishSong, type Song, type SongNote } from './song';

/** What MusicXML and MuseScore files have in common, once read. */
export interface Score {
  title: string;
  partNames: string[];
  bars: Bar[];
  repeats: BarRepeat[];
  warnings: string[];
}
export interface BarRepeat {
  forward: boolean;
  /** How often the section ending here is played, or 0 without a repeat sign. */
  times: number;
  /** The passes this bar is played on, when it is under a numbered ending. */
  endings: number[] | null;
}
export interface RawNote {
  midi: number;
  start: number; // in quarter notes from the start of the bar
  length: number;
  staff: number;
  tieStart: boolean;
  tieStop: boolean;
}
export interface Bar {
  notes: RawNote[][]; // per part
  tempos: { at: number; bpm: number }[];
  length: number;
}


export const JUMP_WARNING = 'D.C., D.S. and coda jumps are not followed, so the score plays straight through.';

export const child = (el: Element, tag: string) => [...el.children].find((c) => c.tagName === tag);
export const text = (el: Element | undefined, tag: string) => (el && child(el, tag)?.textContent?.trim()) || '';
export const num = (value: string | null | undefined, fallback: number) => {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? n : fallback;
};

/** Lays the bars out in playing order. */
export function buildSong(score: Score): Song {
  const tempos: { q: number; bpm: number }[] = [{ q: 0, bpm: 120 }];
  const barStarts: number[] = [];
  const staffKeys: string[] = [];
  const placed: { midi: number; q: number; length: number; staff: string }[] = [];
  const openTies = new Map<string, (typeof placed)[number]>();
  let q = 0;
  for (const index of playingOrder(score.repeats)) {
    const bar = score.bars[index];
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
    const name = score.partNames[p] || `Part ${p + 1}`;
    if (staves !== 2) return staves === 1 ? name : `${name} ${staff}`;
    const hand = staff === 1 ? 'Right hand' : 'Left hand';
    return score.partNames.length === 1 ? hand : `${name}: ${hand.toLowerCase()}`;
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

  return finishSong({ title: score.title, notes, parts, bars: barStarts.map(seconds), warnings: score.warnings });
}

/** Expands repeat signs and numbered endings into the order bars are played. */
export function playingOrder(info: BarRepeat[]): number[] {
  const passes = info.map((bar) => bar.endings);
  const order: number[] = [];
  let from = 0;
  let pass = 1;
  let i = 0;
  while (i < info.length && order.length < 20000) {
    // A new section can start right on the last ending of the one before.
    const due = pass;
    if (info[i].forward && i !== from) {
      from = i;
      pass = 1;
    }
    // Leaving the endings behind means the repeated section is over.
    if (i > 0 && i !== from && passes[i - 1] && !passes[i] && !(info[from].forward && passes[from])) {
      from = i;
      pass = 1;
    }
    const allowed = passes[i];
    if (allowed && !allowed.includes(due) && (endingFor(passes, i, due) || passes[i + 1])) {
      i++;
      continue;
    }
    order.push(i);
    // With numbered endings, go back only if one of them is meant for the next pass.
    const again = pass < info[i].times || (!!allowed && endingFor(passes, i, pass + 1));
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
