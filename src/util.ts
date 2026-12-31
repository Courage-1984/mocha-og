export class MochaError extends Error {}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const dataUri = (buf: Buffer, mime = 'image/png') => `data:${mime};base64,${buf.toString('base64')}`;

/** Collects non-fatal problems so commands can report them together. */
export class Report {
  readonly warnings: string[] = [];
  warn(message: string) {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }
}
