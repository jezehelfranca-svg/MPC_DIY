/**
 * DX7 emulator files for the single-file offline build, where /dx7/* URLs do not exist.
 * Only imported when import.meta.env.MODE === 'single'; the virtual module is generated in vite.config.ts.
 */
import { dx7DataUrls } from 'virtual:dx7-assets';

/** Data URL for a `/dx7/...` path, or the path itself when it was not embedded. */
export function inlineDx7Url(url: string): string {
  return dx7DataUrls[url] ?? url;
}
