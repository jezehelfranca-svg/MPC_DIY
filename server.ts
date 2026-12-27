import 'dotenv/config';
import { installRebuild } from './scripts/rebuild/service.ts';
import { installNexus } from './scripts/nexusBridge.ts';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { sanitizePatch } from './src/engine/patchDesigner.ts';
import {
  AI_VIDEO_AUDIO_MIME_TYPES,
  MAX_AI_MEDIA_BYTES,
  MAX_MIX_TRACKS,
  sanitizeAudioToMidiResult,
  sanitizeMixAssistResult,
  sanitizeVideoToKitResult,
  type MixAssistTrackInfo,
} from './src/engine/ai/multimodal.ts';
import { isUsbModeRequest, parseUsbModeStatusOutput } from './src/engine/usbMode.ts';
import type { TrackKind } from './src/engine/timeline/model.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const LARGE_BODY_LIMIT = '25mb';
const USB_MODE_SCRIPT = path.resolve(__dirname, 'scripts', 'usb-mode.sh');
const TRACK_KINDS: readonly TrackKind[] = ['chords', 'arp', 'bass', 'drums', 'keys', 'pads', 'audio'];
const WAV_MIME_ALIASES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave']);
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

interface MediaPart {
  mimeType: string;
  /** Validated base64 payload (no data-URL prefix). */
  data: string;
  bytes: number;
}

interface MediaPartError {
  error: string;
}

/** Validates one `{ mimeType, data }` upload: MIME allowlist, strict base64, decoded size, optional WAV magic. */
function readMediaPart(
  raw: unknown,
  label: string,
  opts: { allowed: ReadonlySet<string>; requireWav?: boolean; budgetBytes: number }
): MediaPart | MediaPartError {
  if (typeof raw !== 'object' || raw === null) return { error: `${label} is required.` };
  const { mimeType, data } = raw as { mimeType?: unknown; data?: unknown };
  if (typeof mimeType !== 'string' || typeof data !== 'string' || !data) {
    return { error: `${label} must include a mimeType and base64 data.` };
  }
  let mime = mimeType.split(';')[0].trim().toLowerCase();
  if (opts.requireWav && WAV_MIME_ALIASES.has(mime)) mime = 'audio/wav';
  if (!opts.allowed.has(mime)) return { error: `${label}: unsupported MIME type "${mime.slice(0, 40)}".` };
  const estimated = Math.floor((data.length * 3) / 4);
  if (estimated > opts.budgetBytes) {
    return { error: `${label} exceeds the ${Math.round(MAX_AI_MEDIA_BYTES / 1024 / 1024)} MB limit.` };
  }
  if (data.length % 4 !== 0 || !BASE64_RE.test(data)) return { error: `${label} is not valid base64.` };
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const bytes = (data.length / 4) * 3 - pad;
  if (bytes <= 0) return { error: `${label} is empty.` };
  if (bytes > opts.budgetBytes) {
    return { error: `${label} exceeds the ${Math.round(MAX_AI_MEDIA_BYTES / 1024 / 1024)} MB limit.` };
  }
  if (opts.requireWav) {
    const head = Buffer.from(data.slice(0, 16), 'base64');
    if (head.length < 12 || head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') {
      return { error: `${label} is not a RIFF/WAVE file.` };
    }
  }
  return { mimeType: mime, data, bytes };
}

function isMediaError(v: MediaPart | MediaPartError): v is MediaPartError {
  return 'error' in v;
}

function noGeminiKey(res: express.Response, what: string): void {
  res.status(503).json({
    error: `Gemini API key is not configured; ${what} will use the local DSP fallback. Configure GEMINI_API_KEY for AI analysis.`,
    fallbackRecommended: true,
  });
}

function createGenAI(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } });
}

function parseGeminiJson(response: { text?: string | undefined }): unknown {
  const rawText = (response.text ?? '').trim();
  if (!rawText) throw new Error('Gemini returned an empty response.');
  return JSON.parse(rawText);
}

function usbModeExec(mode: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      '/bin/bash',
      [USB_MODE_SCRIPT, mode],
      { timeout: 20_000, maxBuffer: 256 * 1024, env: { ...process.env, LC_ALL: 'C' } },
      (err, stdout, stderr) => {
        if (err) {
          const e = err as Error & { stderr?: string };
          e.stderr = String(stderr ?? '');
          reject(e);
          return;
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      }
    );
  });
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  installRebuild(app);
  // Large-body parsers are mounted per route and BEFORE the global parser (which skips already-parsed bodies),
  // so every other route keeps the default 1 MB cap.
  for (const largeRoute of ['/api/ai/video-to-kit', '/api/ai/mix-assist', '/api/ai/audio-to-midi']) {
    app.use(largeRoute, express.json({ limit: LARGE_BODY_LIMIT }));
  }
  app.use(express.json({ limit: '1mb' }));
  installNexus(app);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, geminiConfigured: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post('/api/ai/design-patch', async (req, res) => {
    const { prompt, currentPatch } = req.body ?? {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: 'Gemini API key is not configured in Settings > Secrets. Switch to Instant Built-In mode or configure GEMINI_API_KEY.',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Current synth patch:\n${JSON.stringify(currentPatch ?? {})}\n\nUser sound design request: "${prompt.trim()}"\nDesign or refine the synthesizer patch JSON to match the request.`,
        config: {
          systemInstruction:
            'You are a hardware synthesizer and MPC Key sound designer. Return a valid, musical synthesizer patch JSON object matching the exact schema.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              description: { type: Type.STRING },
              oscillator: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  spread: { type: Type.NUMBER },
                },
                required: ['type', 'spread'],
              },
              envelope: {
                type: Type.OBJECT,
                properties: {
                  attack: { type: Type.NUMBER },
                  decay: { type: Type.NUMBER },
                  sustain: { type: Type.NUMBER },
                  release: { type: Type.NUMBER },
                },
                required: ['attack', 'decay', 'sustain', 'release'],
              },
              filter: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  frequency: { type: Type.NUMBER },
                  Q: { type: Type.NUMBER },
                  envOctaves: { type: Type.NUMBER },
                  envAttack: { type: Type.NUMBER },
                  envDecay: { type: Type.NUMBER },
                },
                required: ['type', 'frequency', 'Q', 'envOctaves', 'envAttack', 'envDecay'],
              },
              effects: {
                type: Type.OBJECT,
                properties: {
                  chorus: { type: Type.NUMBER },
                  delay: { type: Type.NUMBER },
                  delayTime: { type: Type.NUMBER },
                  reverb: { type: Type.NUMBER },
                  distortion: { type: Type.NUMBER },
                },
                required: ['chorus', 'delay', 'delayTime', 'reverb', 'distortion'],
              },
            },
            required: ['name', 'description', 'oscillator', 'envelope', 'filter', 'effects'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      const patch = sanitizePatch(parsed);
      res.json({ patch });
    } catch (err: any) {
      const msg = err?.message || 'Failed to generate synth patch with Gemini.';
      res.status(500).json({ error: msg });
    }
  });

  // POST /api/ai/video-to-kit — body: { mimeType, data (base64), fileName? }
  app.post('/api/ai/video-to-kit', async (req, res) => {
    const media = readMediaPart(req.body, 'Media', {
      allowed: new Set<string>(AI_VIDEO_AUDIO_MIME_TYPES),
      budgetBytes: MAX_AI_MEDIA_BYTES,
    });
    if (isMediaError(media)) {
      res.status(400).json({ error: media.error });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      noGeminiKey(res, 'Video -> Kit');
      return;
    }
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.slice(0, 80) : '';
    try {
      const response = await createGenAI(apiKey).models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: media.mimeType, data: media.data } },
              {
                text:
                  `Analyze this clip${fileName ? ` ("${fileName}")` : ''} and turn its most useful sounds into a 16-pad drum/sample kit. ` +
                  'Pick up to 16 distinct sounds (hits, impacts, tones, voices, textures). For each give the slice region as normalized 0..1 ' +
                  'positions in the clip audio, a short name, a representative frame time in seconds, and sound-design values: ' +
                  'pitchSemitones (-12..12), decayMs (50..2500), cutoffHz (120..18000), gain (0..1.4), pan (-1..1). ' +
                  'Optionally add a 16-step starterPattern using pad indexes (0..15) and step numbers (0..15) and an estimated bpm.',
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'You are an MPC sample-chopping assistant. Return only JSON matching the schema; never invent audio that is not in the clip.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              bpm: { type: Type.NUMBER },
              pads: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    name: { type: Type.STRING },
                    shortLabel: { type: Type.STRING },
                    startNorm: { type: Type.NUMBER },
                    endNorm: { type: Type.NUMBER },
                    frameTimeSec: { type: Type.NUMBER },
                    pitchSemitones: { type: Type.NUMBER },
                    decayMs: { type: Type.NUMBER },
                    cutoffHz: { type: Type.NUMBER },
                    gain: { type: Type.NUMBER },
                    pan: { type: Type.NUMBER },
                  },
                  required: ['index', 'name', 'startNorm', 'endNorm', 'pitchSemitones', 'decayMs', 'cutoffHz', 'gain', 'pan'],
                },
              },
              starterPattern: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    padIndex: { type: Type.INTEGER },
                    steps: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                  },
                  required: ['padIndex', 'steps'],
                },
              },
            },
            required: ['title', 'summary', 'pads'],
          },
        },
      });
      const kit = sanitizeVideoToKitResult(parseGeminiJson(response), 'gemini');
      if (kit.pads.length === 0) {
        res.status(502).json({ error: 'Gemini returned no usable pads.', fallbackRecommended: true });
        return;
      }
      res.json({ kit });
    } catch (err: any) {
      res
        .status(500)
        .json({ error: err?.message || 'Failed to analyze media with Gemini.', fallbackRecommended: true });
    }
  });

  // POST /api/ai/mix-assist — body: { loop, drums?, synth? (each { mimeType: audio/wav, data }), tracks: [{ id, name, kind, gain, pan, eq*Db }], bpm? }
  app.post('/api/ai/mix-assist', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const wavOnly = new Set(['audio/wav']);
    let remaining = MAX_AI_MEDIA_BYTES;
    const parts: { label: string; part: MediaPart }[] = [];
    for (const [key, label] of [
      ['loop', 'Bounced loop'],
      ['drums', 'Drum stem'],
      ['synth', 'Synth stem'],
    ] as const) {
      if (key !== 'loop' && (body[key] === undefined || body[key] === null)) continue;
      const part = readMediaPart(body[key], label, { allowed: wavOnly, requireWav: true, budgetBytes: remaining });
      if (isMediaError(part)) {
        res.status(400).json({ error: part.error });
        return;
      }
      remaining -= part.bytes;
      parts.push({ label, part });
    }
    const rawTracks = Array.isArray(body.tracks) ? body.tracks.slice(0, MAX_MIX_TRACKS) : [];
    const tracks: MixAssistTrackInfo[] = [];
    for (const t of rawTracks) {
      if (typeof t !== 'object' || t === null) continue;
      const { id, name, kind, gain, pan, eqLowDb, eqMidDb, eqHighDb } = t as Record<string, unknown>;
      if (typeof id !== 'string' || !id || id.length > 80 || !TRACK_KINDS.includes(kind as TrackKind)) continue;
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
      tracks.push({
        id,
        name: typeof name === 'string' ? name.slice(0, 60) : id,
        kind: kind as TrackKind,
        gain: n(gain),
        pan: n(pan),
        eqLowDb: n(eqLowDb),
        eqMidDb: n(eqMidDb),
        eqHighDb: n(eqHighDb),
      });
    }
    if (tracks.length === 0) {
      res.status(400).json({ error: 'At least one valid timeline track is required.' });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      noGeminiKey(res, 'AI Mix Coach');
      return;
    }
    const bpm = typeof body.bpm === 'number' && Number.isFinite(body.bpm) ? Math.round(body.bpm) : undefined;
    try {
      const response = await createGenAI(apiKey).models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              ...parts.flatMap(({ label, part }) => [
                { text: `${label}:` },
                { inlineData: { mimeType: part.mimeType, data: part.data } },
              ]),
              {
                text:
                  `Mix the following timeline tracks${bpm ? ` (project tempo ${bpm} BPM)` : ''}. Tracks (JSON): ${JSON.stringify(tracks)}\n` +
                  'Listen to the bounced loop (and stems if present) and recommend, for each track id, gain (0..1.4), pan (-1..1), ' +
                  'eqLowDb (low shelf @120 Hz), eqMidDb (peaking @1 kHz), eqHighDb (high shelf @8 kHz), all -12..12 dB, ' +
                  'optional reverbSend/delaySend (0..1) and a one-sentence reason. Fix masking, harshness, muddiness and headroom. ' +
                  'Use the exact trackId values given.',
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'You are a mixing engineer coaching a beatmaker. Return only JSON matching the schema; make small, musical moves.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              tracks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    trackId: { type: Type.STRING },
                    trackName: { type: Type.STRING },
                    gain: { type: Type.NUMBER },
                    pan: { type: Type.NUMBER },
                    eqLowDb: { type: Type.NUMBER },
                    eqMidDb: { type: Type.NUMBER },
                    eqHighDb: { type: Type.NUMBER },
                    reverbSend: { type: Type.NUMBER },
                    delaySend: { type: Type.NUMBER },
                    reason: { type: Type.STRING },
                  },
                  required: ['trackId', 'gain', 'pan', 'eqLowDb', 'eqMidDb', 'eqHighDb', 'reason'],
                },
              },
            },
            required: ['summary', 'tracks'],
          },
        },
      });
      const recommendation = sanitizeMixAssistResult(
        parseGeminiJson(response),
        'gemini',
        new Set(tracks.map((t) => t.id))
      );
      if (recommendation.tracks.length === 0) {
        res.status(502).json({ error: 'Gemini returned no usable mix recommendations.', fallbackRecommended: true });
        return;
      }
      res.json({ recommendation });
    } catch (err: any) {
      res
        .status(500)
        .json({ error: err?.message || 'Failed to analyze the mix with Gemini.', fallbackRecommended: true });
    }
  });

  // POST /api/ai/audio-to-midi — body: { mimeType: audio/wav, data (base64), bpm? }
  app.post('/api/ai/audio-to-midi', async (req, res) => {
    const media = readMediaPart(req.body, 'Audio', {
      allowed: new Set(['audio/wav']),
      requireWav: true,
      budgetBytes: MAX_AI_MEDIA_BYTES,
    });
    if (isMediaError(media)) {
      res.status(400).json({ error: media.error });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      noGeminiKey(res, 'Audio -> MIDI');
      return;
    }
    const rawBpm = Number(req.body?.bpm);
    const bpm = Number.isFinite(rawBpm) ? Math.min(240, Math.max(40, Math.round(rawBpm))) : 120;
    try {
      const response = await createGenAI(apiKey).models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: media.mimeType, data: media.data } },
              {
                text:
                  `Transcribe the pitched content of this audio to MIDI notes at ${bpm} BPM. For each note give pitch (MIDI 24..108), ` +
                  'startBeat (quarter-note beats from the start, >= 0), duration (beats, 0.0625..16) and velocity (0.1..1). ' +
                  `Return at most 512 notes, ordered by startBeat, and set bpm to ${bpm}.`,
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'You are an expert music transcriber. Return only JSON matching the schema; skip unpitched noise.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              bpm: { type: Type.NUMBER },
              notes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    pitch: { type: Type.INTEGER },
                    startBeat: { type: Type.NUMBER },
                    duration: { type: Type.NUMBER },
                    velocity: { type: Type.NUMBER },
                  },
                  required: ['pitch', 'startBeat', 'duration', 'velocity'],
                },
              },
            },
            required: ['summary', 'bpm', 'notes'],
          },
        },
      });
      const result = sanitizeAudioToMidiResult(parseGeminiJson(response), 'gemini');
      if (result.notes.length === 0) {
        res.status(502).json({ error: 'Gemini found no pitched notes.', fallbackRecommended: true });
        return;
      }
      res.json({ result });
    } catch (err: any) {
      res
        .status(500)
        .json({ error: err?.message || 'Failed to transcribe audio with Gemini.', fallbackRecommended: true });
    }
  });

  // POST /api/system/usb-mode — body: { mode: 'device' | 'host' | 'status' } (default 1 MB body limit)
  app.post('/api/system/usb-mode', async (req, res) => {
    const mode: unknown = req.body?.mode;
    if (typeof mode !== 'string' || !isUsbModeRequest(mode)) {
      res.status(400).json({ ok: false, error: "mode must be one of 'device', 'host' or 'status'." });
      return;
    }
    if (process.platform !== 'linux') {
      res.json({
        ok: false,
        unsupportedPlatform: true,
        mode,
        message: 'USB mode switching is only available on Raspberry Pi / Linux.',
      });
      return;
    }
    if (!existsSync(USB_MODE_SCRIPT)) {
      res.status(500).json({ ok: false, mode, message: 'scripts/usb-mode.sh is missing.' });
      return;
    }
    try {
      const first = await usbModeExec(mode);
      const statusOutput = mode === 'status' ? first.stdout : (await usbModeExec('status').catch(() => null))?.stdout ?? '';
      const status = parseUsbModeStatusOutput(statusOutput);
      res.json({
        ok: true,
        mode,
        message: mode === 'status' ? 'USB mode status read.' : `USB switched to ${mode} mode.`,
        status,
      });
    } catch (err: any) {
      const detail = String(err?.stderr || err?.message || 'usb-mode.sh failed')
        .split(/\r?\n/)
        .map((l: string) => l.trim())
        .filter(Boolean)
        .pop();
      res.status(500).json({ ok: false, mode, message: (detail ?? 'usb-mode.sh failed').slice(0, 300) });
    }
  });

  // JSON errors for API routes (oversized bodies, malformed JSON) instead of Express's default HTML page.
  app.use('/api', (err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status = Number(err?.status) || 500;
    const message =
      status === 413 ? 'Request body too large.' : status === 400 ? 'Malformed JSON request body.' : 'Internal server error.';
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, process.env.MPC_LOCAL_ONLY === '1' ? '127.0.0.1' : '0.0.0.0', () => {
    console.log(`MPC Key Studio server listening on http://localhost:${PORT}`);
    if (process.env.MPC_OPEN_BROWSER === '1' && process.platform === 'win32' && process.env.MPC_LOCAL_ONLY === '1') {
      execFile('explorer.exe', [`http://127.0.0.1:${PORT}/`]);
    }
  });
}

startServer();
