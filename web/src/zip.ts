import { unzipSync, zipSync, type Zippable } from 'fflate';
import { MochaError } from '../../src/util.js';

const MB = 1024 * 1024;
const MAX_FILES = 5000;
const MAX_TOTAL = 300 * MB;

/** Read a zip, refusing paths that point outside it and archives that unpack to a huge size. */
export function unzip(data: Uint8Array): Map<string, Uint8Array> {
  let count = 0;
  let total = 0;
  let entries;
  try {
    entries = unzipSync(data, {
      filter({ name, originalSize }) {
        if (name.endsWith('/') || /(^|\/)(__MACOSX|node_modules|\.git)\//.test(name)) return false;
        if (/^([/\\]|[a-z]:)|(^|[/\\])\.\.([/\\]|$)/i.test(name)) throw new MochaError(`The zip has an unsafe path: ${name}`);
        if (++count > MAX_FILES) throw new MochaError(`The zip has more than ${MAX_FILES} files.`);
        if ((total += originalSize) > MAX_TOTAL) throw new MochaError(`The zip unpacks to more than ${MAX_TOTAL / MB} MB.`);
        return true;
      },
    });
  } catch (e) {
    throw e instanceof MochaError ? e : new MochaError('This zip file cannot be read.');
  }
  return new Map(Object.entries(entries).map(([name, file]) => [name.replaceAll('\\', '/'), file]));
}

/** Pictures are compressed already, so they are stored as they are. */
export function zip(files: Iterable<[string, Uint8Array]>): Uint8Array {
  const input: Zippable = {};
  for (const [name, data] of files) input[name] = [data, { level: /\.(png|jpe?g|webp|woff2?|ico|zip|mp4|gif)$/i.test(name) ? 0 : 6 }];
  return zipSync(input);
}
