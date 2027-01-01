export class MochaError extends Error {}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function dataUri(data: Uint8Array, mime = 'image/png'): string {
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}
export const toText = (data: Uint8Array) => new TextDecoder().decode(data);
/** Text of an HTML file, or nothing when it is not UTF-8. Rewriting such a file would damage it. */
export function decodeHtml(data: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return undefined;
  }
}
/** The readable form of a path. One with broken % codes stays as it is. */
export function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
export const toBytes = (text: string) => new TextEncoder().encode(text);

/** Short fingerprint that is the same in Node and the browser. Not for security. */
export function hash(data: Uint8Array | string): string {
  let h = 0x811c9dc5;
  const bytes = typeof data === 'string' ? toBytes(data) : data;
  for (const byte of bytes) h = Math.imul(h ^ byte, 0x01000193);
  return (h >>> 0).toString(36) + bytes.length.toString(36);
}

/** Collects non-fatal problems so commands can report them together. */
export class Report {
  readonly warnings: string[] = [];
  warn(message: string) {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }
}
