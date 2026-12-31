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
export const toBytes = (text: string) => new TextEncoder().encode(text);

/** Collects non-fatal problems so commands can report them together. */
export class Report {
  readonly warnings: string[] = [];
  warn(message: string) {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }
}
