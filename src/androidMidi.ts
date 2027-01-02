/** What the Android app adds to the page. Its other side is android/java. */
interface Bridge {
  /** Opens keyboards, and asks for Bluetooth if it is allowed to ask. */
  start(ask: boolean): void;
  keepAwake(on: boolean): void;
}

export type SearchState = 'off' | 'searching' | 'none' | 'denied' | 'bluetoothOff' | 'unsupported';

export const androidApp = (globalThis as { AndroidMidi?: Bridge }).AndroidMidi;

/**
 * Cuts a stream of MIDI bytes into messages of up to three bytes. Android may deliver several together,
 * and a message may leave out its first byte if it is the same as before.
 */
export class MidiStream {
  private message: number[] = [];
  private status = 0;

  read(bytes: number[]): Uint8Array<ArrayBuffer>[] {
    const done: Uint8Array<ArrayBuffer>[] = [];
    for (const byte of bytes) {
      // Clock ticks can come in the middle of another message.
      if (byte >= 0xf8) continue;
      if (byte >= 0x80) {
        // System messages are not needed, and end any repeating.
        this.status = byte < 0xf0 ? byte : 0;
        this.message = [];
        continue;
      }
      if (!this.status) continue;
      this.message.push(byte);
      const kind = this.status & 0xf0;
      if (this.message.length < (kind === 0xc0 || kind === 0xd0 ? 1 : 2)) continue;
      done.push(Uint8Array.of(this.status, ...this.message));
      this.message = [];
    }
    return done;
  }
}

/** Keyboards connected through the Android app, in the shape of the browser's own MIDI access. */
export class AndroidAccess {
  readonly inputs = new Map<string, MIDIInput>();
  search: SearchState = 'off';
  onstatechange: (() => void) | null = null;
  private readonly streams = new Map<string, MidiStream>();

  constructor() {
    (globalThis as { onAndroidMidi?: unknown }).onAndroidMidi = (
      ...[kind, id, detail, bytes]:
        | ['added', number, string, undefined?]
        | ['removed', number, undefined?, undefined?]
        | ['state', SearchState, undefined?, undefined?]
        | ['data', number, string, number[]]
    ) => {
      if (kind === 'data') {
        const stream = this.streams.get(detail) ?? new MidiStream();
        this.streams.set(detail, stream);
        const input = this.inputs.get(String(id));
        for (const data of stream.read(bytes)) input?.onmidimessage?.({ data } as MIDIMessageEvent);
        return;
      }
      if (kind === 'added') {
        this.search = 'none';
        this.inputs.set(String(id), { id: String(id), name: detail, state: 'connected', onmidimessage: null } as unknown as MIDIInput);
      } else if (kind === 'removed') this.inputs.delete(String(id));
      else this.search = id;
      this.onstatechange?.();
    };
  }
}
