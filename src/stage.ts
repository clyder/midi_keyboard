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
const LIGHTS: Record<KeyLight, string> = { free: '#c9b8f0', right: '#8fe0a6', wrong: WRONG };
/** How long a wave of light takes to climb its lane, in milliseconds. */
const WAVE_TIME = 1100;
const FONT = 'Bahnschrift, "DIN Alternate", system-ui, sans-serif';

/** Mixes a #rrggbb colour with white (amount above 0) or black (below 0). */
function shade(hex: string, amount: number): string {
  const target = amount > 0 ? 255 : 0;
  const mix = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(c + (target - c) * Math.abs(amount));
  });
  return `rgb(${mix.join(' ')})`;
}

/** The same colour, see-through. */
const fade = (hex: string, alpha: number) =>
  hex + Math.round(255 * Math.min(1, Math.max(0, alpha))).toString(16).padStart(2, '0');

interface Wave {
  midi: number;
  colour: string;
  strength: number;
  at: number;
}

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
  private waves: Wave[] = [];
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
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

  /** Sends light up a key's lane. Strength is 0 to 1. */
  wave(midi: number, light: KeyLight, strength: number) {
    this.addWave(midi, LIGHTS[light], strength);
  }

  /** The same for a note the app plays, in the colour of its part. */
  waveForNote(note: SessionNote, session: Session, parts: number[]) {
    this.addWave(note.midi, this.colours(note, session, parts).white, (note.velocity / 127) * 0.7);
  }

  private addWave(midi: number, colour: string, strength: number) {
    if (this.calm.matches) return;
    this.waves.push({ midi, colour, strength, at: performance.now() });
    if (this.waves.length > 80) this.waves.shift();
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
    this.drawBackdrop();
    this.drawLanes(view.session);
    this.drawLight(view.pressed);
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

  private vertical(top: number, bottom: number, ...stops: [number, string][]) {
    const gradient = this.ctx.createLinearGradient(0, top, 0, bottom);
    for (const [at, colour] of stops) gradient.addColorStop(at, colour);
    return gradient;
  }

  private drawBackdrop() {
    const { ctx } = this;
    ctx.fillStyle = this.vertical(0, this.pianoTop, [0, '#0f2925'], [0.6, '#17403a'], [1, '#235a50']);
    ctx.fillRect(0, 0, this.width, this.pianoTop);
  }

  /** Light rising from the keys, each in its own lane. */
  private drawLight(pressed: Map<number, KeyLight>) {
    const { ctx } = this;
    const now = performance.now();
    const floor = this.pianoTop;
    this.waves = this.waves.filter((w) => now - w.at < WAVE_TIME);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // A held key keeps glowing.
    for (const [midi, light] of pressed) {
      const key = this.byMidi.get(midi);
      if (!key) continue;
      const height = floor * 0.3;
      ctx.fillStyle = this.vertical(floor - height, floor, [0, fade(LIGHTS[light], 0)], [1, fade(LIGHTS[light], 0.5)]);
      ctx.fillRect(key.x, floor - height, key.width, height);
    }
    for (const wave of this.waves) {
      const key = this.byMidi.get(wave.midi);
      if (!key) continue;
      const age = (now - wave.at) / WAVE_TIME;
      // Quick off the key, then slowing as it climbs and fades.
      const crest = floor - floor * (1 - (1 - age) ** 2);
      const tail = Math.min(floor, crest + floor * 0.4);
      const tip = crest - 26;
      const alpha = (0.35 + 0.65 * wave.strength) * (1 - age) ** 1.3;
      const at = 26 / (tail - tip);
      const light = (power: number) =>
        this.vertical(tip, tail, [0, fade(wave.colour, 0)], [at, fade(wave.colour, power)], [1, fade(wave.colour, 0)]);
      ctx.fillStyle = light(alpha * 0.8);
      ctx.fillRect(key.x, tip, key.width, tail - tip);
      // Some light spills out beside the lane, softer further out.
      ctx.fillStyle = light(alpha * 0.045);
      for (let spill = 3; spill <= 15; spill += 3) {
        ctx.fillRect(key.x - spill, tip, key.width + spill * 2, tail - tip);
      }
    }
    ctx.restore();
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
      const radius = Math.min(5, w / 3);
      if (note.state !== 'missed') {
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath();
        ctx.roundRect(x + 3, bottom - h + 4, w, h, radius);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.roundRect(x, bottom - h, w, h, radius);
      if (note.state === 'missed') {
        ctx.strokeStyle = WRONG;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        continue;
      }
      const colour = hit ? HIT : key.black ? colours.black : colours.white;
      // Rounded like a pillow: lit from the left, darker at the right edge.
      const body = ctx.createLinearGradient(x, 0, x + w, 0);
      body.addColorStop(0, shade(colour, 0.3));
      body.addColorStop(0.35, colour);
      body.addColorStop(1, shade(colour, -0.24));
      ctx.fillStyle = body;
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(x + radius, bottom - h + 1, w - radius * 2, 1.5);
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
      lit.set(midi, LIGHTS[light]);
      wanted.delete(midi);
    }

    ctx.fillStyle = '#0b1513';
    ctx.fillRect(0, top, this.width, this.pianoHeight);
    for (const key of this.keys) {
      if (!key.black) this.drawWhiteKey(key, lit.get(key.midi), lit.has(key.midi) && !wanted.has(key.midi));
    }
    for (const key of this.keys) {
      if (key.black) this.drawBlackKey(key, lit.get(key.midi), lit.has(key.midi) && !wanted.has(key.midi));
    }
    for (const key of this.keys) this.drawKeyText(key, wanted.has(key.midi), lit.has(key.midi), label(key.midi));

    // The strip of red felt that sits behind the keys of a real piano, and its shadow.
    ctx.fillStyle = this.vertical(top, top + 16, [0, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']);
    ctx.fillRect(0, top, this.width, 16);
    ctx.fillStyle = this.vertical(top - 4, top + 3, [0, '#d0474b'], [0.4, '#a3282f'], [1, '#6d161c']);
    ctx.fillRect(0, top - 4, this.width, 7);
  }

  /** A key that is down shows less of its front edge and falls into shadow at the back. */
  private drawWhiteKey(key: KeyBox, colour: string | undefined, down: boolean) {
    const { ctx, pianoTop: top, pianoHeight: height } = this;
    const lip = down ? 3 : 10;
    const x = key.x + 0.5;
    const w = key.width - 1;
    const base = colour ?? '#f4f1ea';
    ctx.fillStyle = shade(base, -0.34);
    ctx.beginPath();
    ctx.roundRect(x, top, w, height, [0, 0, 5, 5]);
    ctx.fill();
    ctx.fillStyle = this.vertical(top, top + height, [0, shade(base, down ? -0.3 : -0.14)], [0.55, base], [1, shade(base, 0.35)]);
    ctx.beginPath();
    ctx.roundRect(x, top, w, height - lip, [0, 0, 5, 5]);
    ctx.fill();
    if (down) return;
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(x, top, 1, height - lip - 5);
  }

  private drawBlackKey(key: KeyBox, colour: string | undefined, down: boolean) {
    const { ctx, pianoTop: top } = this;
    const height = this.pianoHeight * 0.63;
    const lip = down ? 5 : 12;
    const { x, width: w } = key;
    const side = Math.min(3, w * 0.14);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.roundRect(x + (down ? 1 : 3), top, w + 1, height + (down ? 2 : 6), [0, 0, 5, 5]);
    ctx.fill();
    ctx.fillStyle = colour ? shade(colour, -0.55) : '#0c1211';
    ctx.beginPath();
    ctx.roundRect(x, top, w, height, [0, 0, 4, 4]);
    ctx.fill();
    ctx.fillStyle = colour
      ? this.vertical(top, top + height, [0, shade(colour, -0.3)], [1, colour])
      : this.vertical(top, top + height, [0, '#1a2422'], [0.75, '#33423e'], [1, '#4a5c57']);
    ctx.beginPath();
    ctx.roundRect(x + side, top, w - side * 2, height - lip, [0, 0, 3, 3]);
    ctx.fill();
  }

  private drawKeyText(key: KeyBox, wanted: boolean, lit: boolean, typed: string | undefined) {
    const { ctx } = this;
    const { black, width } = key;
    const middle = key.x + width / 2;
    const bottom = this.pianoTop + this.pianoHeight * (black ? 0.63 : 1);
    ctx.textAlign = 'center';
    if (wanted) {
      ctx.fillStyle = '#10231f';
      ctx.beginPath();
      ctx.arc(middle, bottom - (black ? 22 : 54), Math.min(5, width / 4), 0, 7);
      ctx.fill();
    }
    if (typed && width >= 9) {
      ctx.fillStyle = black && !lit ? '#dbe6e2' : '#4c5b56';
      ctx.font = `${Math.min(13, width * 0.75)}px ${FONT}`;
      ctx.fillText(typed, middle, bottom - 34);
    }
    if (!black && key.midi % 12 === 0 && width >= 12) {
      ctx.fillStyle = '#4c5b56';
      ctx.font = `${Math.min(12, width * 0.55)}px ${FONT}`;
      ctx.fillText(`C${key.midi / 12 - 1}`, middle, bottom - 17);
    }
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
