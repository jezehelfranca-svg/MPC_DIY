# Third-party notices for the offline build

The single-file offline build (`npm run build:single`) packs these third-party items into one HTML file.

| Item | Author | Licence | Source |
| --- | --- | --- | --- |
| PROBLEM 6 v1.8.0 firmware (`prophet67-1.8.0.fwsc`) | swtdr34mz | MPL-2.0 (https://www.mozilla.org/MPL/2.0/), file included unmodified | https://github.com/swtdr34mz-afk/PROBLEM-6 |
| FM-1 emulator (`public/fm1/`: wasm and worklet) | Joakim Eriksson | MIT, see `public/fm1/LICENSE` | bundled in this repo |
| DX7 emulator (`public/dx7/`: worklet, wasm, voice banks) | Jari Kleimola and others | MIT, see `public/dx7/LICENSE` | bundled in this repo |
| FM-1 firmware catalog (download links) | thefirmwarehub.com | CC-BY-4.0 | https://thefirmwarehub.com |
| JetBrains Mono, Outfit, Plus Jakarta Sans fonts | their authors | SIL OFL 1.1 via `@fontsource/*` | https://fontsource.org |

Other cartridges listed in the FM-1 screen are not packed in; they are downloaded from thefirmwarehub.com when you load them, so they need a network.

The DX7 voice banks (`factory_rom*.syx`) are the classic factory DX7 patch sets that circulate widely with open-source DX7 emulators. They are already in this public repo; their rights holder is not stated in the LICENSE file above.
