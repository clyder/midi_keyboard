import { AndroidAccess, androidApp, type SearchState } from './androidMidi';

export interface KeyHandler {
  down(midi: number, velocity: number): void;
  up(midi: number): void;
  pedal(down: boolean): void;
  /** The pitch wheel, from -1 (all the way down) to 1. */
  bend(wheel: number): void;
  /** The modulation wheel, from 0 to 1. */
  modulation(wheel: number): void;
}

export type MidiStatus =
  | { state: SearchState }
  | { state: 'connected'; names: string[] }
  | { state: 'busy'; names: string[] };

/** Listens to every connected MIDI keyboard. */
export class MidiInput {
  private access: MIDIAccess | AndroidAccess | null = null;
  private readonly held = new Map<string, Set<number>>();

  constructor(
    private readonly keys: KeyHandler,
    private readonly onStatus: (status: MidiStatus) => void,
  ) {}

  /** Connects straight away if the browser was given permission before. */
  async connectIfAllowed() {
    if (androidApp) return this.connectInApp(false);
    if (!navigator.requestMIDIAccess) return this.onStatus({ state: 'unsupported' });
    this.onStatus({ state: 'off' });
    try {
      const permission = await navigator.permissions.query({ name: 'midi' as PermissionName });
      if (permission.state === 'granted') await this.connect();
    } catch {
      // This browser cannot say in advance, so wait for the button.
    }
  }

  async connect() {
    if (androidApp) return this.connectInApp(true);
    if (!navigator.requestMIDIAccess) return this.onStatus({ state: 'unsupported' });
    if (!this.access) {
      try {
        this.access = await navigator.requestMIDIAccess();
      } catch {
        return this.onStatus({ state: 'denied' });
      }
      this.access.onstatechange = () => void this.refresh();
    }
    await this.refresh();
  }

  /** Every call looks for Bluetooth keyboards again. */
  private async connectInApp(ask: boolean) {
    if (!this.access) {
      this.access = new AndroidAccess();
      this.access.onstatechange = () => void this.refresh();
      await this.refresh();
    }
    androidApp!.start(ask);
  }

  private async refresh() {
    const present = [...this.access!.inputs.values()].filter((i) => i.state !== 'disconnected');
    for (const [id, notes] of this.held) {
      if (present.some((i) => i.id === id)) continue;
      // Unplugged mid-note: do not leave notes ringing.
      notes.forEach((n) => this.keys.up(n));
      this.keys.pedal(false);
      this.keys.bend(0);
      this.keys.modulation(0);
      this.held.delete(id);
    }
    const busy: string[] = [];
    const names: string[] = [];
    for (const input of present) {
      const name = input.name || 'MIDI keyboard';
      input.onmidimessage = (e) => this.message(input.id, e.data);
      try {
        // MIDI added to a browser by an app may leave this out.
        await input.open?.();
        names.push(name);
      } catch {
        busy.push(name);
      }
    }
    if (names.length) this.onStatus({ state: 'connected', names });
    else if (busy.length) this.onStatus({ state: 'busy', names: busy });
    else this.onStatus({ state: this.access instanceof AndroidAccess ? this.access.search : 'none' });
  }

  private message(id: string, data: Uint8Array | null) {
    if (!data || data.length < 3) return;
    const [status, a, b] = data;
    const held = this.held.get(id) ?? new Set<number>();
    this.held.set(id, held);
    const kind = status & 0xf0;
    if (kind === 0x90 && b > 0) {
      held.add(a);
      this.keys.down(a, b);
    } else if (kind === 0x80 || kind === 0x90) {
      held.delete(a);
      this.keys.up(a);
    } else if (kind === 0xb0 && a === 64) {
      this.keys.pedal(b >= 64);
    } else if (kind === 0xb0 && a === 1) {
      this.keys.modulation(b / 127);
    } else if (kind === 0xe0) {
      // 14 bits with 8192 at rest. The top half is one step shorter than the bottom.
      const value = ((b << 7) | a) - 8192;
      this.keys.bend(value / (value > 0 ? 8191 : 8192));
    }
  }
}

// Physical key positions, so this works on any keyboard layout.
const OFFSETS: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8,
  KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};

/** Lets the computer keyboard stand in for a piano. */
export class ComputerKeys {
  /** The note played by the leftmost key. */
  base = 60;
  labels: Record<string, string> = Object.fromEntries(
    [...Object.keys(OFFSETS), 'KeyZ', 'KeyX'].map((c) => [c, c === 'Semicolon' ? ';' : c.slice(3)]),
  );
  private readonly held = new Map<string, number>();

  constructor(
    private readonly keys: KeyHandler,
    private readonly onChange: () => void,
  ) {
    addEventListener('keydown', (e) => this.keydown(e));
    addEventListener('keyup', (e) => this.release(e.code));
    addEventListener('blur', () => [...this.held.keys()].forEach((c) => this.release(c)));
    void this.readLayout();
  }

  /** What to print on a piano key, if a computer key plays it. */
  labelFor(midi: number): string | undefined {
    const code = Object.keys(OFFSETS).find((c) => OFFSETS[c] === midi - this.base);
    return code && this.labels[code];
  }

  private async readLayout() {
    const layout = await (
      navigator as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }
    ).keyboard?.getLayoutMap().catch(() => undefined);
    if (!layout) return;
    for (const code of Object.keys(this.labels)) {
      this.labels[code] = layout.get(code)?.toUpperCase() ?? this.labels[code];
    }
    this.onChange();
  }

  private keydown(e: KeyboardEvent) {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target instanceof HTMLSelectElement || document.querySelector('dialog[open]')) return;
    if (e.code === 'KeyZ' || e.code === 'KeyX') {
      this.base = Math.min(96, Math.max(24, this.base + (e.code === 'KeyZ' ? -12 : 12)));
      this.onChange();
      return;
    }
    const offset = OFFSETS[e.code];
    if (offset === undefined || this.held.has(e.code)) return;
    this.held.set(e.code, this.base + offset);
    this.keys.down(this.base + offset, 90);
  }

  private release(code: string) {
    const midi = this.held.get(code);
    if (midi === undefined) return;
    this.held.delete(code);
    this.keys.up(midi);
  }
}
