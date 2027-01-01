import { Picture } from './ui.js';

export const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

/** A shared link as LinkedIn, Facebook and Slack show it. */
export function Post({ host, title, description, image, name, alt, missing, caption }: { host: string; title: string; description: string; image?: Uint8Array; name: string; alt: string; missing?: string; caption?: string }) {
  return (
    <figure class="post">
      {missing ? <span class="nothing">{missing}</span> : <Picture data={image} name={name} alt={alt} />}
      <div><small>{host}</small><b>{title}</b><p>{description}</p></div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

interface IconProps {
  icon?: Uint8Array;
  name: string;
  /** There is no icon at all, rather than one still being drawn. */
  none?: boolean;
}
const Icon = ({ icon, name, none }: IconProps) => (none ? <span class="blank" aria-hidden="true" /> : <Picture data={icon} name={name} alt="" />);

export const Tab = ({ title, dark, ...icon }: { title: string; dark?: boolean } & IconProps) => (
  <div class={dark ? 'browser dark' : 'browser'}><div class="tab"><Icon {...icon} /><span>{title}</span><i aria-hidden="true">×</i></div></div>
);

/** A search result. */
export const Result = ({ site, address, title, description, ...icon }: { site: string; address: string; title: string; description?: string } & IconProps) => (
  <div class="search">
    <div class="who"><Icon {...icon} /><span>{site}<small>{address}</small></span></div>
    <b>{cut(title, 60)}</b>
    <p>{cut(description || 'With no description, search engines pick text from the page.', 158)}</p>
  </div>
);
