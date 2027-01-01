export type Section = 'logo' | 'site' | 'colours' | 'cards' | 'pages' | 'icons' | 'organisation' | 'advanced';
export interface Check {
  text: string;
  section?: Section;
  error?: boolean;
}

const RULES: [RegExp, Section, string?][] = [
  [/^The logo is ([\d.]+ times as \w+ as it is \w+), so/, 'logo', 'Your logo is $1, so it is hard to read in a browser tab. Add just the symbol under Logo.'],
  [/^The black and white logo variants lose/, 'logo', 'The black and white versions of your logo lose the detail inside it. Add your own versions under Logo.'],
  [/^The logo fills its whole canvas/, 'logo', 'Your logo has a solid background, so it has no usable black or white version. Use a logo with a transparent background, or add your own versions.'],
  [/^The logo contains live text/, 'logo', 'Your logo contains live text, which may be missing here. In your design app, convert the text to outlines and export it again.'],
  [/^The logo .* renders as an empty picture/, 'logo', 'Your logo draws as an empty picture. If it is made of live text, convert the text to outlines first.'],
  [/^No pages configured/, 'pages', 'There are no pages, so no share cards or head tags are made. Add one under Pages.'],
  [/^The card fonts have no glyph for "(.*)"\./, 'cards', 'The card font cannot draw "$1". Under Share images, add a font for other scripts that can.'],
  [/^Low contrast/, 'colours'],
  [/Noto Sans Arabic/, 'cards'],
  [/([^/]+) is a variable font in a packed format/, 'cards', 'The bold of $1 cannot be used, as the file is a variable font in a packed format. Add the TTF version instead.'],
  [/^Override "(.*)" matches/, 'icons', 'Your replacement for $1 is not used. It may need the full icon set.'],
  [/^Override for/, 'icons'],
  [/^(Cannot read logo|Logo not found)/, 'logo'],
  [/^Cannot read font: (.*)\. Use a TTF/, 'cards', 'The font $1 could not be read. Pick another one under Share images.'],
  [/^(Font not found)/, 'cards'],
  [/^Palette/, 'colours'],
  [/ is only \d+x\d+/, 'logo'],
  [/^og\//, 'pages'],
  [/^social\//, 'cards'],
  [/^\//, 'pages'],
  [/(Organization|LocalBusiness|ProfessionalService|Store|Restaurant) has no/, 'organisation'],
];
const PATHS: Record<string, Section> = { site: 'site', logo: 'logo', colors: 'colours', palette: 'colours', icons: 'icons', social: 'cards', pages: 'pages', organization: 'organisation', overrides: 'icons', publicPath: 'advanced', siteFiles: 'advanced' };

export function toCheck(warning: string): Check {
  if (/(LocalBusiness|ProfessionalService|Store|Restaurant) has no/.test(warning)) return { text: warning, section: 'organisation' };
  for (const [pattern, section, text] of RULES) {
    const match = pattern.exec(warning);
    if (match) return { text: text ? text.replace('$1', match[1] ?? '') : warning, section };
  }
  return { text: warning };
}

/** What the fields are called on screen. */
const LABELS: Record<string, string> = {
  path: 'address', url: 'web address', name: 'name', locale: 'language and country', twitter: 'X handle', datePublished: 'published date', dateModified: 'updated date',
  currency: 'currency', theme: 'main colour', accent: 'accent colour', background: 'background colour', text: 'text colour', sameAs: 'profile links', publicPath: 'folder',
};
const RULE_WORDS: [RegExp, string][] = [
  [/expected "\/"|must start with "\/"/, 'must start with /'],
  [/expected "@"|must start with "@"/, 'must start with @'],
];

/** Turn a config error into one line per field. */
export function toErrors(message: string): Check[] {
  const lines = [...message.matchAll(/✖ (.*?)(?:\n\s*→ at (.*))?(?=\n✖|\n*$)/g)];
  if (!lines.length) return [{ ...toCheck(message), error: true }];
  return lines.map(([, text, path]) => {
    const [top, index] = (path ?? '').split(/[.[\]]+/) as [string, string?];
    const last = (path ?? '').replace(/\[\d+\]$/, '').split('.').pop()!;
    const field = LABELS[last] ?? last;
    const onPage = top === 'pages' && index ? `Page ${Number(index) + 1}: ` : '';
    const capital = (s: string) => s && s[0]!.toUpperCase() + s.slice(1);
    if (/received undefined|Too small/.test(text!)) return { text: `${onPage}${onPage ? 'the' : 'The'} ${field} is empty.`, section: PATHS[top], error: true };
    const words = RULE_WORDS.find(([rule]) => rule.test(text!))?.[1] ?? text;
    return { text: `${onPage}${field ? `${onPage ? field : capital(field)}: ` : ''}${words}`, section: PATHS[top], error: true };
  });
}
