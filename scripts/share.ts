// Packs the app and all its sounds into one HTML file. It opens with a double-click and needs no internet,
// server or Node.js. Run it with "npm run share".
// "npm run phone" makes a small file without the sounds, which it downloads when it is opened on the phone.
import { mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { LAYERS } from 'smplr';
import { build, type Rolldown } from 'vite';
import { INSTRUMENTS, OFFLINE_KIT, soundFile } from '../src/instruments.ts';

// "npm run android" uses this to put the page and the sounds as separate files in android/build/assets.
const APP = process.argv.includes('--app');
const ASSETS = 'android/build/assets';
const PHONE = process.argv.includes('--phone');
const OUTPUT = PHONE ? 'share/MIDI Keyboard phone' : 'share/MIDI Keyboard';
const KEPT = 'node_modules/.cache/sounds';
const PIANO = 'https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/samples';

/** Downloads a sound, or uses the copy from last time. */
async function sound(url: string): Promise<Buffer> {
  const copy = `${KEPT}/${encodeURIComponent(url)}`;
  if (existsSync(copy)) return readFileSync(copy);
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status} for ${url}`);
      const data = Buffer.from(await response.arrayBuffer());
      writeFileSync(copy, data);
      return data;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

async function packSounds(): Promise<string[]> {
  mkdirSync(KEPT, { recursive: true });
  const piano = [...new Set(LAYERS.flatMap((layer) => layer.samples.map(([, name]) => name as string)))];
  const wanted = [
    // The addresses have to match the ones smplr asks for.
    ...piano.map((name) => ({ url: `${PIANO}/${name}.ogg`.replace(/#/g, '%23').replace(/ /g, '%20'), base64: true })),
    ...INSTRUMENTS.filter((i) => i.id !== 'grand').map((i) => ({
      url: `https://gleitz.github.io/midi-js-soundfonts/${OFFLINE_KIT}/${i.id}-ogg.js`,
      base64: false,
    })),
  ];
  const packed: string[] = [];
  const next = wanted.entries();
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (const [index, { url, base64 }] of next) {
        if (APP) {
          const file = `${ASSETS}/sounds/${soundFile(url)}`;
          if (existsSync(file)) throw new Error(`Two sounds are called ${file}`);
          writeFileSync(file, await sound(url));
          continue;
        }
        const text = (await sound(url)).toString(base64 ? 'base64' : 'utf8');
        if (/<\/script|<!--/i.test(text)) throw new Error(`${url} cannot be put inside a page`);
        packed[index] = `<script type="text/plain" data-sound="${url}"${base64 ? ' data-base64' : ''}>${text}</script>`;
      }
    }),
  );
  return packed;
}

const licences = ['fflate/LICENSE', '@tonejs/midi/LICENSE.md', 'midi-file/LICENSE.md', 'array-flatten/LICENSE']
  .map((file) => `${file.replace(/\/LICENSE.*/, '')}\n\n${readFileSync(`node_modules/${file}`, 'utf8')}`)
  .concat('smplr by danigb, MIT licence, https://github.com/danigb/smplr')
  .join('\n\n')
  .replace(/--/g, '- -');
const credits = `<p id="credits">Sounds: Fluid R3 GM by Frank Wen (<a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>),
  converted by <a href="https://github.com/gleitz/midi-js-soundfonts">midi-js-soundfonts</a>.
  Grand piano: public domain samples by Akai.</p>`;

if (APP) {
  rmSync(ASSETS, { recursive: true, force: true });
  mkdirSync(`${ASSETS}/sounds`, { recursive: true });
}
const sounds = PHONE ? [] : await packSounds();
const result = (await build({ logLevel: 'warn', build: { write: false } })) as Rolldown.RolldownOutput;
const files = new Map(result.output.map((f) => [f.fileName, String(f.type === 'chunk' ? f.code : f.source)]));
const used = new Set(['index.html']);
const take = (path: string) => {
  const name = path.replace(/^\//, '');
  const text = files.get(name);
  if (text === undefined) throw new Error(`${name} is missing from the build`);
  used.add(name);
  return text;
};
// Replacements are functions so that "$" in the code is kept as it is.
const html = files
  .get('index.html')!
  .replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/, (_, path) => `<style>${take(path)}</style>`)
  .replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (_, path) =>
    `<script type="module">${take(path).replace(/<\/script/gi, '<\\/script')}</script>`)
  .replace(/<p id="octave"><\/p>/, (found) => (PHONE ? found : `${found}\n${credits}`))
  .replace('</body>', () => `${sounds.join('\n')}\n<!--\n${licences}\n-->\n</body>`);
if (used.size !== files.size || used.size !== 3 || html.includes(credits) === PHONE) throw new Error('The page was not packed completely');

if (APP) {
  writeFileSync(`${ASSETS}/index.html`, html);
} else {
  mkdirSync('share', { recursive: true });
  writeFileSync(`${OUTPUT}.html`, html);
  if (!PHONE) writeFileSync(`${OUTPUT}.zip`, zipSync({ 'MIDI Keyboard.html': strToU8(html) }));
  for (const type of PHONE ? ['html'] : ['html', 'zip']) {
    console.log(`${OUTPUT}.${type}: ${(statSync(`${OUTPUT}.${type}`).size / 1e6).toFixed(1)} MB`);
  }
}
