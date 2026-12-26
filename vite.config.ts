import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {viteSingleFile} from 'vite-plugin-singlefile';

export default defineConfig(({mode}) => {
  // `npm run build:single` -> dist-single/index.html: one minified, self-contained
  // file (JS, CSS, fonts inlined) that runs offline from file://.
  const single = mode === 'single';
  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(single
        ? [
            viteSingleFile({removeViteModuleLoader: true}),
            {
              // DX7 emulator worklet, wasm and voice banks as data URLs keyed by their public path.
              name: 'dx7-inline-assets',
              resolveId(id: string) {
                return id === 'virtual:dx7-assets' ? '\0virtual:dx7-assets' : null;
              },
              load(id: string) {
                if (id !== '\0virtual:dx7-assets') return null;
                const root = path.resolve(__dirname, 'public/dx7');
                const out: Record<string, string> = {};
                for (const dir of ['', 'wasm', 'banks']) {
                  for (const name of fs.readdirSync(path.join(root, dir))) {
                    if (!/\.(js|syx)$/.test(name)) continue;
                    const mime = name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
                    const key = ['/dx7', dir, name].filter(Boolean).join('/');
                    out[key] = `data:${mime};base64,${fs.readFileSync(path.join(root, dir, name)).toString('base64')}`;
                  }
                }
                return `export const dx7DataUrls = ${JSON.stringify(out)};`;
              },
            },
            {
              // FM-1 emulator assets (wasm, worklet, optional bundled firmware) as data URLs: no /fm1/* path exists on file://.
              name: 'fm1-inline-assets',
              resolveId(id: string) {
                return id === 'virtual:fm1-assets' ? '\0virtual:fm1-assets' : null;
              },
              load(id: string) {
                if (id !== '\0virtual:fm1-assets') return null;
                const b64 = (f: string, mime: string) => `data:${mime};base64,${fs.readFileSync(f).toString('base64')}`;
                const fwDir = path.resolve(__dirname, 'src/engine/fm1/bundled-firmware');
                const fw: Record<string, string> = {};
                if (fs.existsSync(fwDir)) {
                  for (const name of fs.readdirSync(fwDir)) {
                    if (/\.(fwsc|bin)$/i.test(name)) fw[name] = b64(path.join(fwDir, name), 'application/octet-stream');
                  }
                }
                return [
                  `export const wasmDataUrl = ${JSON.stringify(b64(path.resolve(__dirname, 'public/fm1/fm1_web.wasm'), 'application/wasm'))};`,
                  `export const workletDataUrl = ${JSON.stringify(b64(path.resolve(__dirname, 'public/fm1/worklet.js'), 'text/javascript'))};`,
                  `export const firmwareDataUrls = ${JSON.stringify(fw)};`,
                ].join('\n');
              },
            },
            {
              name: 'strip-remote-fonts',
              transformIndexHtml(html: string): string {
                return html
                  .replace(/\s*<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>/g, '')
                  .replace(/\s*<link[^>]*href="\/(manifest\.json|apple-touch-icon\.png)"[^>]*>/g, '');
              },
            },
          ]
        : []),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error || single) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    ...(single ? {build: {outDir: 'dist-single', copyPublicDir: false, minify: true, cssMinify: true}} : {}),
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
