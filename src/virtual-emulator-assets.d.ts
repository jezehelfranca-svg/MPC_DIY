declare module 'virtual:fm1-assets' {
  export const wasmDataUrl: string;
  export const workletDataUrl: string;
  export const firmwareDataUrls: Record<string, string>;
}
declare module 'virtual:dx7-assets' {
  /** Keyed by the public URL, e.g. `/dx7/dx7-worklet.js`. */
  export const dx7DataUrls: Record<string, string>;
}
