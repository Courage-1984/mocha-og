import type { ComponentChildren } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';

const TYPES: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', zip: 'application/zip' };
const typeOf = (name: string) => TYPES[name.split('.').pop()!.toLowerCase()] ?? 'text/plain';
export const toBlob = (data: Uint8Array, name: string) => new Blob([data as BlobPart], { type: typeOf(name) });

export function download(data: Uint8Array, name: string) {
  const url = URL.createObjectURL(toBlob(data, name));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Files are only ever shown through <img>, where scripts inside an SVG cannot run. */
export function Picture({ data, name, alt, class: className }: { data?: Uint8Array; name: string; alt: string; class?: string }) {
  const url = useMemo(() => (data ? URL.createObjectURL(toBlob(data, name)) : undefined), [data, name]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url ? <img src={url} alt={alt} class={className} /> : <span class={`waiting ${className ?? ''}`} aria-hidden="true" />;
}

interface FieldProps {
  label: string;
  value: string | number | undefined;
  onChange(value: string): void;
  hint?: string;
  type?: 'text' | 'url' | 'email' | 'tel' | 'date';
  placeholder?: string;
  area?: boolean;
  error?: string;
  max?: number;
  /** Show the number keyboard on phones. */
  decimal?: boolean;
}
export function Field({ label, value, onChange, hint, type = 'text', placeholder, area, error, max, decimal }: FieldProps) {
  const id = useId();
  const length = String(value ?? '').length;
  const shared = { id, value: value ?? '', placeholder, 'aria-describedby': hint || error ? `${id}-hint` : undefined, 'aria-invalid': error ? true : undefined };
  return (
    <div class="field">
      <label for={id}>
        {label}
        {max ? <span class={length > max ? 'count over' : 'count'}>{length}/{max}</span> : null}
      </label>
      {area ? <textarea {...shared} rows={3} onInput={(e) => onChange(e.currentTarget.value)} /> : <input {...shared} type={type as 'text'} inputMode={decimal ? 'decimal' : undefined} onInput={(e) => onChange(e.currentTarget.value)} />}
      {(error || hint) && <p id={`${id}-hint`} class={error ? 'hint bad' : 'hint'}>{error || hint}</p>}
    </div>
  );
}

/** "12.05", "12,50" and "1,200.50" as people write them. */
export function parseNumber(text: string): number | undefined {
  const plain = text.trim().replace(/[\s\u00a0']/g, '');
  const point = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(plain) ? plain.replaceAll(',', '') : plain.replace(',', '.');
  return /^\d+(\.\d*)?$|^\.\d+$/.test(point) ? Number(point) : undefined;
}

/** Keeps the text as typed, so that "12.0" can still become "12.05". */
export function NumberField({ label, value, onChange }: { label: string; value: number | '' | undefined; onChange(value: number | ''): void }) {
  const [text, setText] = useState(String(value ?? ''));
  useEffect(() => { if ((parseNumber(text) ?? '') !== (value ?? '')) setText(String(value ?? '')); }, [value]);
  const bad = text.trim() !== '' && parseNumber(text) === undefined;
  return <Field label={label} value={text} decimal error={bad ? 'Use numbers only, such as 12.50' : undefined} onChange={(t) => { setText(t); onChange(parseNumber(t) ?? ''); }} />;
}

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange(v: T): void }) {
  const name = useId();
  return (
    <fieldset class="choice">
      <legend>{label}</legend>
      <div>
        {options.map(([key, text]) => (
          <label key={key}>
            <input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Like Choice, with a small drawing of each option. `look` names its style. */
export function Looks<T extends string>({ label, value, options, onChange, colors }: { label: string; value: T; options: [T, string][]; onChange(v: T): void; colors?: { theme: string; background: string; text: string } }) {
  const name = useId();
  const style = colors && { '--t': colors.theme, '--b': colors.background, '--x': colors.text };
  return (
    <fieldset class="looks" style={style as never}>
      <legend>{label}</legend>
      <div>
        {options.map(([key, text]) => (
          <label key={key}>
            <input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} />
            <span class={`look ${key}`} aria-hidden="true"><i /><b /><b /><em /></span>
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Slider({ label, value, max, onChange }: { label: string; value: number; max: number; onChange(v: number): void }) {
  const id = useId();
  return (
    <div class="field">
      <label for={id}>{label}<span class="count">{value}%</span></label>
      <input id={id} type="range" min={0} max={max} value={value} onInput={(e) => onChange(Number(e.currentTarget.value))} />
    </div>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label class="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      {label}
    </label>
  );
}

export async function readFiles(list: FileList | File[], limitMb = 25): Promise<{ name: string; data: Uint8Array }[]> {
  const out = [];
  for (const file of list) {
    if (file.size > limitMb * 1024 * 1024) throw new Error(`${file.name} is larger than ${limitMb} MB.`);
    out.push({ name: file.webkitRelativePath || file.name, data: new Uint8Array(await file.arrayBuffer()) });
  }
  return out;
}

interface DropProps {
  label: string;
  accept: string;
  multiple?: boolean;
  limitMb?: number;
  onFiles(files: { name: string; data: Uint8Array }[]): void;
  onError(message: string): void;
  children?: ComponentChildren;
  class?: string;
}
export function Drop({ label, accept, multiple, limitMb, onFiles, onError, children, class: className }: DropProps) {
  const [over, setOver] = useState(false);
  const take = async (list: FileList | null | undefined) => {
    if (!list?.length) return;
    try {
      onFiles(await readFiles(multiple ? list : [list[0]!], limitMb));
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <label
      class={`drop ${over ? 'over' : ''} ${className ?? ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer?.files); }}
    >
      <input type="file" accept={accept} multiple={multiple} onChange={(e) => { const input = e.currentTarget; void take(input.files).then(() => (input.value = '')); }} />
      {children}
      <span>{label}</span>
    </label>
  );
}

export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: [T, ComponentChildren][]; value: T; onChange(v: T): void }) {
  const list = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const at = (tabs.findIndex(([k]) => k === value) + step + tabs.length) % tabs.length;
    onChange(tabs[at]![0]);
    (list.current!.children[at] as HTMLElement).focus();
  };
  return (
    <div class="tabs" role="tablist" aria-label={label} ref={list} onKeyDown={move}>
      {tabs.map(([key, text]) => (
        <button key={key} role="tab" type="button" id={`tab-${key}`} aria-controls="results" aria-selected={key === value} tabIndex={key === value ? 0 : -1} onClick={() => onChange(key)}>{text}</button>
      ))}
    </div>
  );
}
