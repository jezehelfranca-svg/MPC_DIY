import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { sanitizePatch } from './src/engine/patchDesigner.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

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

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MPC Key Studio server listening on http://localhost:${PORT}`);
  });
}

startServer();
