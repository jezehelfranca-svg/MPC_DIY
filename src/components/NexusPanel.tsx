import React, { useState } from 'react';
import { appendMaster, MAX_MASTER_BYTES, readMaster, type NexusRun, type NexusVariant } from '../engine/timeline/nexus';
import type { TimelineSession } from '../engine/timeline/model';

interface Props {
  bpm: number;
  session: TimelineSession | null;
  locked: boolean;
  onCommit: (session: TimelineSession) => void;
}

const control = 'rounded border border-slate-600 bg-slate-900 px-2 py-1 text-slate-100 disabled:opacity-40';
const labels = { raw: 'Raw timing', quantized: 'Quantized', rejected: 'Rejected · muted' };

export function NexusPanel({ bpm, session, locked, onCommit }: Props) {
  const [preset, setPreset] = useState('balanced');
  const [key, setKey] = useState('');
  const [flp, setFlp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [run, setRun] = useState<NexusRun>();
  const [preview, setPreview] = useState<{ file: ReturnType<typeof readMaster>; label: string; muted: boolean }>();
  const local = location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

  function fail(error: unknown) {
    setMessage(error instanceof Error ? error.message : 'MIDI import failed.');
  }

  function select(result: NexusRun, variant: NexusVariant) {
    setPreview(undefined);
    setMessage('');
    try {
      const bytes = Uint8Array.from(atob(result.masters[variant]!), c => c.charCodeAt(0));
      setPreview({ file: readMaster(bytes), label: labels[variant], muted: variant === 'rejected' });
    } catch (error) { fail(error); }
  }

  async function open(file: File) {
    setBusy(true);
    setPreview(undefined);
    setRun(undefined);
    setMessage('');
    try {
      if (file.size > MAX_MASTER_BYTES) throw new Error('MIDI exceeds 8 MiB.');
      const midi = readMaster(new Uint8Array(await file.arrayBuffer()));
      setPreview({ file: midi, label: file.name, muted: /rejected/i.test(file.name) });
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  async function convert() {
    setBusy(true);
    setPreview(undefined);
    setRun(undefined);
    setMessage('Transcribing the configured folder. Keep this tab open.');
    try {
      const response = await fetch('/api/nexus', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MPC-Nexus': '1' },
        body: JSON.stringify({ bpm, key: key.trim(), preset, buildFlp: flp }),
      });
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Start the MPC Express server or choose an existing MIDI file.');
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Local extraction failed.');
      setRun(result);
      select(result, 'raw');
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  function commit() {
    if (!preview || locked || busy) return;
    try {
      const next = appendMaster(session, preview.file, bpm, preview.muted);
      onCommit(next);
      setMessage('Added ' + (next.tracks.length - (session?.tracks.length ?? 0)) + ' tracks at bar 1. Existing clips preserved.');
      setPreview(undefined);
    } catch (error) { fail(error); }
  }

  const tracks = preview?.file.tracks.filter(t => t.notes.length) ?? [];
  return (
    <details className="w-full min-w-0 text-xs text-slate-300" data-testid="nexus-panel">
      <summary className="cursor-pointer font-semibold text-teal-300 py-1">NEXUS · Stem to MIDI</summary>
      <div className="mt-2 flex flex-col gap-2 rounded border border-slate-700 bg-[#0b0e16] p-3">
        <label className="flex flex-wrap items-center gap-2">
          Open an existing All_Instrumental.mid
          <input type="file" accept=".mid,.midi" disabled={busy} className="max-w-full file:cursor-pointer file:bg-slate-700 file:px-2 file:py-1 file:text-white file:rounded"
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void open(file); }} />
        </label>
        {local ? (
          <fieldset disabled={busy} className="flex flex-wrap items-center gap-2 border-t border-slate-700 pt-2">
            <span>Local folder · {bpm} BPM · excludes Vocals and Other</span>
            <select className={control} aria-label="NEXUS preset" value={preset} onChange={e => setPreset(e.target.value)}>
              <option value="balanced">Balanced</option><option value="clean">Clean</option>
            </select>
            <input className={control + ' w-32'} aria-label="Song key" value={key} maxLength={12}
              placeholder="Key from folder" onChange={e => setKey(e.target.value)} />
            <label><input type="checkbox" checked={flp} onChange={e => setFlp(e.target.checked)} /> Build FL projects</label>
            <button type="button" className={control} onClick={convert}>Convert stems</button>
            <p className="w-full text-slate-400">Uses NEXUS_STEM_DIR on this computer. Set the project tempo first. Key example: Db major.</p>
          </fieldset>
        ) : <p>Local extraction requires the MPC server on localhost. MIDI import works offline.</p>}
        {run && <>
          <div className="flex flex-wrap items-center gap-2">
            {(Object.keys(labels) as NexusVariant[]).filter(v => run.masters[v]).map(v =>
              <button type="button" className={control} key={v} onClick={() => select(run, v)}>{labels[v]}</button>)}
          </div>
          <span className="break-all">MIDI_FL_Output/{run.run} {run.projects.join(' · ')}</span>
          {run.warning && <p className="text-amber-300">{run.warning}</p>}
        </>}
        {preview && <>
          <div className="break-all text-white">{preview.label} · {preview.file.bpm} BPM · {tracks.length} tracks · {tracks.reduce((n,t) => n+t.notes.length, 0)} notes</div>
          <div className="break-words">{tracks.map(t => t.name + ' (' + t.notes.length + ')').join(' · ')}</div>
          {preview.file.bpm !== bpm && <p className="text-amber-300">Playback follows the project at {bpm} BPM. Set it to {preview.file.bpm} BPM to match the source.</p>}
          {locked && <p>Stop playback and recording before importing.</p>}
          <button type="button" className="self-start rounded bg-teal-400 px-3 py-1 font-semibold text-slate-950 disabled:opacity-40"
            disabled={busy || locked} onClick={commit}>{preview.muted ? 'Add muted review tracks' : 'Add new tracks at bar 1'}</button>
        </>}
        <span role="status" aria-live="polite">{message}</span>
      </div>
    </details>
  );
}
