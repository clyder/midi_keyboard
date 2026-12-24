import type { Session, SessionNote } from './session';
import { isBlack, pitchClassName } from './song';

export type KeyLight = 'free' | 'right' | 'wrong';

export interface StageView {
  session: Session | null;
  /** Practised parts in order; the first two get their own colours. */
  parts: number[];
  pressed: Map<number, KeyLight>;
  /** Pitch bend in semitones. */
  bend: number;
  label(midi: number): string | undefined;
}

/** How many seconds of music are visible above the keys. */
const VISIBLE = 4;
const PART_COLOURS = [
  { white: '#e9b44c', black: '#b9822a' },
  { white: '#7cc4e8', black: '#4691ba' },
];
const MUTED = { white: '#5d7d74', black: '#486359' };
const HIT = '#fff8e4';
const WRONG = '#ff6b57';
const FONT = 'Bahnschrift, "DIN Alternate", system-ui, sans-serif';

interface KeyBox {
  midi: number;
  x: number;
  width: number;
  black: boolean;
}

/** Draws the falling notes and the piano, and turns pointer positions into keys. */
export class Stage {
  private readonly ctx: CanvasRenderingContext2D;
  private keys: KeyBox[] = [];
  private byMidi = new Map<number, KeyBox>();
  private width = 0;
  private height = 0;
  private low = 21;
  private high = 108;
  private flashes: { midi: number; text: string; colour: string; at: number }[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  setRange(low: number, high: number) {
    this.low = low;
    this.high = high;
    this.layout();
  }

  flash(midi: number, text: string, good: boolean) {
    this.flashes = this.flashes.filter((f) => f.midi !== midi);
    this.flashes.push({ midi, text, colour: good ? HIT : WRONG, at: performance.now() });
  }

  keyAt(clientX: number, clientY: number): number | null {
    const box = this.canvas.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top - this.pianoTop;
    if (y < 0 || y > this.pianoHeight) return null;
    const under = this.keys.filter((k) => x >= k.x && x < k.x + k.width);
    const black = under.find((k) => k.black);
    if (black && y < this.pianoHeight * 0.63) return black.midi;
    return under.find((k) => !k.black)?.midi ?? null;
  }

  private get pianoHeight() {
    return Math.min(200, Math.max(90, this.height * 0.27));
  }
  private get pianoTop() {
    return this.height - this.pianoHeight;
  }

  private resize() {
    const ratio = devicePixelRatio || 1;
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.layout();
  }

  private layout() {
    const midis = Array.from({ length: this.high - this.low + 1 }, (_, i) => this.low + i);
    const unit = this.width / midis.filter((m) => !isBlack(m)).length;
    let whites = 0;
    this.keys = midis.map((midi) => {
      if (!isBlack(midi)) return { midi, x: whites++ * unit, width: unit, black: false };
      return { midi, x: whites * unit - unit * 0.3, width: unit * 0.6, black: true };
    });
    this.byMidi = new Map(this.keys.map((k) => [k.midi, k]));
  }

  draw(view: StageView) {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.width, this.height);
    this.drawLanes(view.session);
    if (view.session) this.drawNotes(view.session, view.parts);
    this.drawPiano(view);
    this.drawFlashes();
    if (view.bend !== 0) this.drawBend(view.bend);
  }

  private drawBend(bend: number) {
    const { ctx } = this;
    ctx.textAlign = 'left';
    ctx.font = `600 16px ${FONT}`;
    ctx.fillStyle = HIT;
    ctx.fillText(`Pitch ${bend > 0 ? '+' : '−'}${Math.abs(bend).toFixed(1)}`, 28, this.pianoTop - 14);
  }

  private drawLanes(session: Session | null) {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(0,0,0,0.13)';
    for (const k of this.keys) if (k.black) ctx.fillRect(k.x, 0, k.width, this.pianoTop);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    for (const k of this.keys) if (k.midi % 12 === 0) ctx.fillRect(k.x, 0, 1, this.pianoTop);
    if (!session) return;
    ctx.fillStyle = 'rgba(255,255,255,0.13)';
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    session.song.bars.forEach((time, i) => {
      const y = this.yAt(time, session.position);
      if (y < 0 || y > this.pianoTop) return;
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      ctx.fillRect(0, y, this.width, 1);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillText(String(i + 1), 6, y - 5);
    });
    if (!session.loop) return;
    ctx.fillStyle = PART_COLOURS[0].white;
    for (const time of [session.loop.start, session.loop.end]) {
      const y = this.yAt(time, session.position);
      if (y >= 0 && y <= this.pianoTop) ctx.fillRect(0, y - 1, this.width, 2);
    }
  }

  private yAt(time: number, position: number) {
    return this.pianoTop - ((time - position) / VISIBLE) * this.pianoTop;
  }

  private colours(note: SessionNote, session: Session, parts: number[]) {
    if (session.mode !== 'listen' && note.state === 'auto') return MUTED;
    return PART_COLOURS[parts.indexOf(note.part)] ?? MUTED;
  }

  private drawNotes(session: Session, parts: number[]) {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.width, this.pianoTop);
    ctx.clip();
    ctx.textAlign = 'center';
    for (const note of session.notes) {
      if (note.time > session.position + VISIBLE) break;
      if (note.time + note.duration < session.position || note.state === 'skipped' || !session.includes(note)) continue;
      const key = this.byMidi.get(note.midi);
      if (!key) continue;
      const bottom = this.yAt(note.time, session.position);
      const top = this.yAt(note.time + note.duration, session.position);
      const inset = key.black ? 0 : key.width * 0.06;
      const x = key.x + inset;
      const w = key.width - inset * 2;
      const h = Math.max(5, bottom - top - 2);
      const colours = this.colours(note, session, parts);
      const hit = note.state === 'perfect' || note.state === 'good';
      ctx.beginPath();
      ctx.roundRect(x, bottom - h, w, h, Math.min(4, w / 3));
      if (note.state === 'missed') {
        ctx.strokeStyle = WRONG;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        continue;
      }
      ctx.fillStyle = hit ? HIT : key.black ? colours.black : colours.white;
      ctx.fill();
      if (w >= 13 && h >= 17) {
        ctx.fillStyle = '#10231f';
        ctx.font = `600 ${Math.min(14, w * 0.62)}px ${FONT}`;
        ctx.fillText(pitchClassName(note.midi), x + w / 2, bottom - 6);
      }
    }
    ctx.restore();
  }

  private drawPiano({ session, parts, pressed, label }: StageView) {
    const { ctx } = this;
    const top = this.pianoTop;
    const lit = new Map<number, string>();
    const wanted = new Set<number>();
    if (session) {
      for (const n of session.notes) {
        // While waiting, notes at this exact moment have not sounded yet.
        if (session.waiting ? n.time >= session.position : n.time > session.position) break;
        if (n.state === 'auto' && session.includes(n) && n.time + n.duration > session.position) {
          lit.set(n.midi, this.colours(n, session, parts).white);
        }
      }
      for (const n of session.expected()) {
        wanted.add(n.midi);
        lit.set(n.midi, this.colours(n, session, parts).white);
      }
    }
    for (const [midi, light] of pressed) {
      lit.set(midi, light === 'wrong' ? WRONG : light === 'right' ? '#8fe0a6' : '#c9b8f0');
      wanted.delete(midi);
    }

    ctx.fillStyle = '#0b1513';
    ctx.fillRect(0, top, this.width, this.pianoHeight);
    for (const black of [false, true]) {
      for (const key of this.keys) {
        if (key.black !== black) continue;
        const h = black ? this.pianoHeight * 0.63 : this.pianoHeight;
        const colour = lit.get(key.midi);
        ctx.beginPath();
        ctx.roundRect(key.x + (black ? 0 : 0.5), top, key.width - (black ? 0 : 1), h, [0, 0, 4, 4]);
        ctx.fillStyle = colour ?? (black ? '#1b2422' : '#f4f1ea');
        ctx.fill();
        if (black) {
          ctx.strokeStyle = '#0b1513';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        const middle = key.x + key.width / 2;
        if (wanted.has(key.midi)) {
          ctx.fillStyle = '#10231f';
          ctx.beginPath();
          ctx.arc(middle, top + h - (black ? 14 : 44), Math.min(5, key.width / 4), 0, 7);
          ctx.fill();
        }
        ctx.textAlign = 'center';
        const typed = label(key.midi);
        if (typed && key.width >= 9) {
          ctx.fillStyle = black && !colour ? '#c6d3cf' : '#5b6b66';
          ctx.font = `${Math.min(13, key.width * 0.75)}px ${FONT}`;
          ctx.fillText(typed, middle, top + h - 26);
        }
        if (!black && key.midi % 12 === 0 && key.width >= 12) {
          ctx.fillStyle = '#5b6b66';
          ctx.font = `${Math.min(12, key.width * 0.55)}px ${FONT}`;
          ctx.fillText(`C${key.midi / 12 - 1}`, middle, top + h - 8);
        }
      }
    }
    // The strip of red felt that sits behind the keys of a real piano.
    ctx.fillStyle = '#a3282f';
    ctx.fillRect(0, top - 3, this.width, 5);
  }

  private drawFlashes() {
    const { ctx } = this;
    const now = performance.now();
    this.flashes = this.flashes.filter((f) => now - f.at < 700);
    ctx.textAlign = 'center';
    ctx.font = `600 16px ${FONT}`;
    for (const f of this.flashes) {
      const key = this.byMidi.get(f.midi);
      if (!key) continue;
      const age = (now - f.at) / 700;
      ctx.globalAlpha = 1 - age ** 2;
      const x = Math.min(this.width - 32, Math.max(32, key.x + key.width / 2));
      const y = this.pianoTop - 16 - age * 22;
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#10231f';
      ctx.strokeText(f.text, x, y);
      ctx.fillStyle = f.colour;
      ctx.fillText(f.text, x, y);
    }
    ctx.globalAlpha = 1;
  }
}
