# Bundled WAM plugins – credits & licenses

Source: npm package `wam-community@0.4.9` (`dist/plugins/burns-audio/{delay,distortion,simpleEQ}/index.js`),
which redistributes `burns-audio-wam@0.2.x` (https://github.com/boourns/burns-audio-wam),
the "stock" plugins of https://sequencer.party by Tom Burns.
Declared license (npm `burns-audio-wam` package.json): **MIT**. Files are unmodified webpack
builds; any patching (import.meta.url, data: worklet URLs, descriptor injection) happens at
load time in `../wamLoader.ts`. Each bundle also embeds `@webaudiomodules/sdk` (MIT) and `preact` (MIT).

| File | Plugin | Identifier |
|---|---|---|
| delay.js.txt | Simple Delay | com.sequencerParty.simpleDelay |
| distortion.js.txt | Simple Distortion | com.sequencerParty.simpleDistortion |
| simpleEq.js.txt | Simple EQ | com.sequencerParty.simpleEQ |
| polySynth.js.txt | WAM Poly Synth (built-in, MIT) | com.mpcDiy.polySynth |
| fmBass.js.txt | WAM FM Bass (built-in, MIT) | com.mpcDiy.fmBass |
| fm4op.js.txt | WAM FM 4-Op (built-in, MIT) | com.mpcDiy.fm4op |
| shimmerReverb.js.txt | Shimmer Reverb (built-in, MIT) | com.mpcDiy.shimmerReverb |
| tapeDelay.js.txt | Tape Delay (built-in, MIT) | com.mpcDiy.tapeDelay |

Note: the upstream Sequencer Party repo contains no standalone LICENSE file; the MIT declaration is from package metadata. `polySynth.js.txt`, `fmBass.js.txt`, `fm4op.js.txt`, `shimmerReverb.js.txt` and `tapeDelay.js.txt` are authored in-repo under MIT license.

## MIT License (Tom Burns / Sequencer Party; WebAudioModules Working Group for the SDK; Jason Miller for preact)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
