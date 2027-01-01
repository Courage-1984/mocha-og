import { platform } from '../platform/index.js';
import { MochaError } from '../util.js';

/** From hb-subset.h. */
const DOWNGRADE_CFF2 = 0x4000;

interface Tool {
  memory: WebAssembly.Memory;
  malloc(size: number): number;
  free(at: number): void;
  [name: `hb_${string}`]: (...values: number[]) => number;
}

let tool: Promise<Tool> | undefined;
/** HarfBuzz, loaded when the first variable font turns up. */
const load = () => (tool ??= (async () => {
  const { instance } = await WebAssembly.instantiate(await platform().fontTool());
  (instance.exports._initialize as () => void)();
  return instance.exports as unknown as Tool;
})().catch((e) => { tool = undefined; throw e; }));

/** Turn a variable font into a plain one, with each axis set to a value. */
export async function pin(data: Uint8Array, axes: [tag: string, value: number][]): Promise<Uint8Array> {
  const hb = await load();
  const at = hb.malloc(data.length);
  new Uint8Array(hb.memory.buffer).set(data, at);
  const blob = hb.hb_blob_create!(at, data.length, 2, 0, 0);
  const face = hb.hb_face_create!(blob, 0);
  const input = hb.hb_subset_input_create_or_fail!();
  let result = 0;
  let out = 0;
  try {
    hb.hb_subset_input_keep_everything!(input);
    // Variable OpenType fonts store outlines in a newer way that the card renderer cannot read.
    hb.hb_subset_input_set_flags!(input, hb.hb_subset_input_get_flags!(input) | DOWNGRADE_CFF2);
    for (const [tag, value] of axes) hb.hb_subset_input_pin_axis_location!(input, face, [...tag].reduce((n, c) => n * 256 + c.charCodeAt(0), 0), value);
    result = hb.hb_subset_or_fail!(face, input);
    if (!result) throw new MochaError('This variable font could not be read.');
    out = hb.hb_face_reference_blob!(result);
    const start = hb.hb_blob_get_data!(out, 0);
    return new Uint8Array(hb.memory.buffer).slice(start, start + hb.hb_blob_get_length!(out));
  } finally {
    if (out) hb.hb_blob_destroy!(out);
    if (result) hb.hb_face_destroy!(result);
    hb.hb_subset_input_destroy!(input);
    hb.hb_face_destroy!(face);
    hb.hb_blob_destroy!(blob);
    hb.free(at);
  }
}
