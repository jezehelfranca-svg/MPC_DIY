/**
 * Assets for the single-file offline build (`npm run build:single`), where /fm1/* URLs do not exist.
 * Only imported when import.meta.env.MODE === 'single'; the virtual module is generated in vite.config.ts.
 * Firmware files dropped into ./bundled-firmware (e.g. prophet67-1.8.0.fwsc) are embedded too, so those
 * cartridges boot without a network.
 */
import { wasmDataUrl, workletDataUrl, firmwareDataUrls } from 'virtual:fm1-assets';

export const inlineWasmUrl: string = wasmDataUrl;
export const inlineWorkletUrl: string = workletDataUrl;

export async function inlineFirmware(fileName: string): Promise<ArrayBuffer | null> {
  const url = firmwareDataUrls[fileName];
  if (!url) return null;
  return (await fetch(url)).arrayBuffer();
}
