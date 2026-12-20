import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Express, Request } from 'express';
import type { NexusRun, NexusVariant } from '../src/engine/timeline/nexus';

const execute = promisify(execFile);
const limit = 8 * 1024 * 1024;

export function localRequest(req: { socket: { remoteAddress?: string }; headers: Request['headers'] }): boolean {
  const peer = req.socket.remoteAddress ?? '';
  const host = req.headers.host ?? '';
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)
    && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
    && req.headers.origin === 'http://' + host
    && req.headers['x-mpc-nexus'] === '1';
}

export function options(body: unknown) {
  if (!body || typeof body !== 'object') return null;
  const { bpm, key, preset, buildFlp } = body as Record<string, unknown>;
  if (typeof bpm !== 'number' || !(bpm >= 40 && bpm <= 240) ||
      typeof key !== 'string' || (key && !/^[A-G][#b]? (major|minor)$/.test(key)) ||
      (preset !== 'balanced' && preset !== 'clean') || typeof buildFlp !== 'boolean') return null;
  return ['--preset', preset, '--bpm', String(bpm), '--ppq', '480', '--exclude', 'Other,Vocals',
    '--skip-fl-scripts', ...(key ? ['--key', key] : []), ...(buildFlp ? ['--build-flp'] : [])];
}

export async function readRun(folder: string, buildFlp: boolean): Promise<NexusRun> {
  const root = await realpath(folder);
  async function read(relative: string) {
    const file = await realpath(path.join(root, relative));
    if (!file.startsWith(root + path.sep) || (await stat(file)).size > limit) throw new Error('Invalid run file');
    return readFile(file);
  }
  const json = async (name: string) => JSON.parse((await read(name)).toString('utf8'));
  const done = await json('COMPLETE.json');
  const manifest = await json('manifest.json');
  if (done.status !== 'COMPLETE' || done.run_id !== path.basename(folder) ||
      manifest.run_id !== done.run_id || done.artifact_count !== Object.keys(manifest.artifacts).length) {
    throw new Error('Incomplete run');
  }
  async function checked(name: string) {
    const data = await read(name);
    const record = manifest.artifacts[name];
    if (record?.bytes !== data.length || createHash('sha256').update(data).digest('hex') !== record.sha256) {
      throw new Error('Invalid artifact');
    }
    return data;
  }
  const report = JSON.parse((await checked('extraction_report.json')).toString('utf8'));
  const before = report.source_hashes_before;
  const after = report.source_hashes_after;
  if (report.ppq !== 480 || report.run_id !== done.run_id || !report.input_integrity_verified ||
      !Object.keys(before).length || Object.keys(before).length !== Object.keys(after).length ||
      !Object.keys(before).every(k => before[k] === after[k] && after[k] === manifest.source_wav_sha256[k])) {
    throw new Error('Source verification failed');
  }
  const masters: NexusRun['masters'] = {};
  const projects: string[] = [];
  for (const name of Object.keys(manifest.artifacts)) {
    const match = /^(raw|quantized)\/[^/\\]+_All_Instrumental\.mid$/i.exec(name);
    const variant = match?.[1] as NexusVariant | undefined;
    if (variant) masters[variant] = (await checked(name)).toString('base64');
    if (/^rejected_notes\/[^/\\]+_All_Rejected_Audit\.mid$/.test(name)) {
      masters.rejected = (await checked(name)).toString('base64');
    }
    if (buildFlp && /^[^/\\]+\.flp$/i.test(name)) {
      await checked(name);
      projects.push(name);
    }
  }
  if (!masters.raw || !masters.quantized || (buildFlp && projects.length !== 2)) throw new Error('Missing output');
  return { run: done.run_id, masters, projects,
    warning: report.tempo_grid?.drift_warning_message || undefined };
}

export function installNexus(app: Express) {
  let busy = false;
  app.post('/api/nexus', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!localRequest(req)) return void res.status(403).json({ error: 'Use the local MPC server.' });
    const engine = process.env.NEXUS_ENGINE_DIR;
    const stems = process.env.NEXUS_STEM_DIR;
    if (!engine || !stems || !path.isAbsolute(engine) || !path.isAbsolute(stems)) {
      return void res.status(503).json({ error: 'Set NEXUS_ENGINE_DIR and NEXUS_STEM_DIR, then restart the local server.' });
    }
    const args = options(req.body);
    if (!args) return void res.status(400).json({ error: 'Check the tempo, key and preset.' });
    if (busy) return void res.status(409).json({ error: 'A NEXUS run is already in progress.' });
    busy = true;
    try {
      const python = path.join(engine, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
      const folder = path.join(stems, 'MIDI_FL_Output', 'run_' + stamp + '_' + randomUUID().slice(0, 8));
      await execute(python, ['-B', path.join(engine, 'extract_stems.py'), '--stem-dir', stems,
        '--output-dir', folder, ...args], {
        cwd: engine, timeout: 30 * 60_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      });
      res.json(await readRun(folder, req.body.buildFlp));
    } catch (err) {
      console.error('NEXUS extraction failed', err instanceof Error ? err.message : 'Unknown error');
      res.status(500).json({ error: 'NEXUS failed. Check the server log, Python environment and FL presets. Existing MIDI can still be imported.' });
    } finally {
      busy = false;
    }
  });
}
