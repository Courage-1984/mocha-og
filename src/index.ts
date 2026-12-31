/// <reference types="node" preserve="true" />
export { build, inject, validate, type BuildResult, type InjectOptions } from './build.js';
export { defineConfig, loadConfig, resolveConfig } from './config/load.js';
export type { Config, Page, UserConfig } from './config/schema.js';
export { extractColors, parsePalette, type Palette, type Swatch } from './palette/index.js';
export { h, img, type CardContext, type CardTemplate, type Element } from './social/types.js';
export { MochaError } from './util.js';
