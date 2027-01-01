import type { SiteAudit } from '../../src/audit/index.js';
import type { Palette } from '../../src/palette/index.js';

export type Files = Record<string, Uint8Array>;
/** Config as typed so far. It may not be valid yet. */
export type Draft = Record<string, any>;

/** Sent when a request was dropped for a newer one. Ask again if the answer is still needed. */
export const STALE = 'stale';

export interface Preview {
  files: Files;
  palette: Palette;
  warnings: string[];
  /** Colours found in the logo, most used first. */
  colors: { hex: string; share: number }[];
  /** False while there is more to draw: covers, and the cards of other pages. */
  done: boolean;
}

export interface HtmlPlan {
  pages: { file: string; status: 'change' | 'same' | 'skipped'; kept: string[]; iconsOnly?: boolean; reason?: string }[];
  /** Existing asset files that ours would replace. */
  clashes: string[];
  /** What was done differently because of files the site already has. */
  notes: string[];
}

export interface SiteReport {
  before: SiteAudit;
  /** The same site with mocha-og's tags and files. Only there when the project is ready. */
  after?: SiteAudit;
  plan?: HtmlPlan;
}
export interface SitePictures {
  image?: { name: string; data: Uint8Array };
  icon?: { name: string; data: Uint8Array };
}

export interface Requests {
  files: { in: { files: Files }; out: void };
  /** `page` is the one on screen, which is drawn first. */
  preview: { in: { config: Draft; page: number }; out: Preview | undefined };
  all: { in: { config: Draft }; out: { files: Files; warnings: string[] } };
  pack: { in: { config: Draft }; out: Uint8Array };
  size: { in: { data: Uint8Array }; out: { width: number; height: number } };
  loadSite: { in: { files: { name: string; data: Uint8Array }[] }; out: { pages: number; others: number } };
  auditSite: { in: { config?: Draft; replace: boolean }; out: SiteReport };
  sitePictures: { in: { name: string; after: boolean }; out: SitePictures };
  packSite: { in: { config: Draft; replace: boolean; overwrite: boolean }; out: Uint8Array };
  exportProject: { in: { config: Draft }; out: Uint8Array };
  importProject: { in: { name: string; data: Uint8Array }; out: { config: Draft; files: Files } };
}
export type Kind = keyof Requests;
export type Message = { id: number; kind: Kind; payload: any };
export type Reply = { id: number; partial?: boolean; result?: any; error?: string; /** The engine crashed and cannot be used again. */ broken?: boolean };
