import React, { useEffect, useRef, useState } from 'react';
import './RebuildSong.css';
import { dx7Sections, ensembles, type Scoring } from '../engine/harmony/orchestra';
import { fm1Roles, type Fm1Role, type SongAnalysis, type Reconstruction } from '../engine/harmony/rebuild';
import { AudioLines, CircleCheck, Download, FileAudio2, Layers3, LockKeyhole, Upload, X } from 'lucide-react';

import type { RevisionReport } from '../engine/harmony/revision';

const approaches = {
  faithful: ['Faithful','Follow detected bass, lead and drum timing with sustained chords. Skip generated fills.'],
  enhanced: ['Enhanced','Clean up short, uncertain notes and test a second performance against the original backing’s dynamics. This takes longer.'],
  reimagine: ['Reimagine','Write new guitar and keyboard patterns around the detected chords and groove.'],
} satisfies Record<Reconstruction, [string,string]>;

interface Status {
  percent:number; label:string;
  result?:{bpm:number;duration:number;confident:boolean;weakVoice:boolean;chords:string[];changes:number;notes:number;dx7Name?:string;voices?:string[];fm1Name?:string;
    reconstruction?:Reconstruction;
    transcription?:{bass:number;lead:number;drums:number;chordBass:boolean};
    revision?:RevisionReport;
    map?:Pick<SongAnalysis['chords'][number],'time'|'end'|'name'|'notes'|'bass'>[]};
  options?:{title:string;mode:string;blend:number;tempo:number|null};
}
const base='/api/rebuild';
const headers={'X-MPC-Studio':'1'};
const baseOutputs=[['mix.wav','Full mix'],['band.wav','Instrumental'],['voice.wav','Vocal'],['crte.wav','CRTE']];
const baseDownloads=[['song.mpc.json','Project'],['band.mid','Band MIDI'],['chords.mid','Chord MIDI']];
const storage='mpc-rebuild-job';
const pitch=(m:number)=>['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][m%12]+(Math.floor(m/12)-1);
async function request(url:string,init?:RequestInit){
  const resp=await fetch(url,init);
  if(!resp.headers.get('content-type')?.includes('application/json'))throw Error('Start MPC Key Studio with the local launcher to rebuild a song.');
  const data=await resp.json();
  if(!resp.ok)throw Error(data.error||'Could not start the rebuild.');
  return data;
}

export function RebuildSong({open,onClose,onOpenProject}:{
  open:boolean;onClose:()=>void;onOpenProject:(file:File,destination:'timeline'|'orbit')=>Promise<void>;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const player=useRef<HTMLAudioElement>(null);
  const [online,setOnline]=useState<boolean|null>(null);
  const [file,setFile]=useState<File|null>(null);
  const [id,setId]=useState(()=>sessionStorage.getItem(storage)||'');
  const [state,setState]=useState<Status|null>(null);
  const [error,setError]=useState('');
  const [reconstruction,setReconstruction]=useState<Reconstruction>('reimagine');
  const [mode,setMode]=useState('drift');
  const [scoring,setScoring]=useState<Scoring>('symphonic');
  const [fm1,setFm1]=useState<Fm1Role>('off');
  const [original,setOriginal]=useState('');
  const [position,setPosition]=useState(0);
  useEffect(()=>{
    if(!file||!id){setOriginal('');return;}
    const url=URL.createObjectURL(file);
    setOriginal(url);
    return ()=>URL.revokeObjectURL(url);
  },[file,id]);
  const [blend,setBlend]=useState(78);
  const [tempo,setTempo]=useState('');
  const [drums,setDrums]=useState(true);
  const [loading,setLoading]=useState(false);
  const [stem,setStem]=useState('mix.wav');
  const upload=useRef<AbortController|null>(null);
  const resume=useRef({time:0,play:false});
  const result=state?.result;
  const counts=result?.transcription;
  const revision=result?.revision;
  const current=result?.map?.find(c=>position>=c.time&&position<c.end);
  const outputs=[...baseOutputs], downloads=[...baseDownloads];
  if(original)outputs.splice(1,0,['original','Original']);
  if(result?.dx7Name){outputs.push(['dx7.wav','DX7']);downloads.push(['dx7.mid','DX7 MIDI']);}
  if(result?.fm1Name){outputs.push(['fm1.wav','FM-1']);downloads.push(['fm1.mid','FM-1 MIDI']);}
  const group=Object.hasOwn(ensembles,scoring)?ensembles[scoring as keyof typeof ensembles]:null;
  const filename=(name:string)=>`${state?.options?.title||'Rebuild'} - ${name}`;
  const path=(name:string)=>`${base}/${id}/${name}`;
  useEffect(()=>{
    if(!open){player.current?.pause();dialog.current?.close();return;}
    dialog.current?.showModal();
    if(location.protocol==='file:'){setOnline(false);return;}
    request(base).then(x=>setOnline(!!x.local)).catch(()=>setOnline(false));
  },[open]);
  useEffect(()=>{
    if(!id||!open||!online)return;
    let active=true,timer:number;
    async function poll(){
      try{
        const status=await request(base+'/'+id);
        if(!active)return;
        setState(status);setError('');
        if(!status.result && status.percent>=0)timer=window.setTimeout(poll,1200);
      }catch(e){if(active)setError((e as Error).message);}
    }
    void poll();
    return ()=>{active=false;clearTimeout(timer);};
  },[open,id,online]);

  function select(f?:File){
    if(!f)return;
    setError('');
    if(!f.size||f.size>200*1024*1024){setFile(null);setError('Choose a nonempty file up to 200 MB.');return;}
    setFile(f);
  }
  async function start(){
    if(!file||loading)return;
    setLoading(true);setError('');
    const controller=new AbortController();upload.current=controller;
    const params=new URLSearchParams({title:file.name.replace(/\.[^.]+$/,'').slice(0,72)||'Song',reconstruction,mode,scoring,fm1,blend:String(blend),tempo,drums:String(drums)});
    try{
      const data=await request(base+'?'+params,{method:'POST',body:file,signal:controller.signal,
        headers:{...headers,'Content-Type':'application/octet-stream'}});
      setId(data.id);sessionStorage.setItem(storage,data.id);
      setState({percent:2,label:'Preparing your recording'});
    }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
    finally{upload.current=null;setLoading(false);}
  }
  async function clear(){
    upload.current?.abort();player.current?.pause();
    if(id)await fetch(base+'/'+id,{method:'DELETE',headers}).catch(()=>{});
    sessionStorage.removeItem(storage);
    setState(null);setId('');setFile(null);setError('');setStem('mix.wav');setPosition(0);
    resume.current={time:0,play:false};
  }
  async function edit(destination:'timeline'|'orbit'){
    if(!window.confirm('Open the rebuilt timeline and replace the current project? Save your current work first.'))return;
    setLoading(true);setError('');
    try{
      const r=await fetch(path('song.mpc.json'));
      if(!r.ok)throw Error('The project expired. Rebuild the song to open it again.');
      await onOpenProject(new File([await r.blob()],filename('song.mpc.json')),destination);
      onClose();
    }catch(e){setError((e as Error).message);}
    finally{setLoading(false);}
  }
  return <dialog ref={dialog} className="song-rebuild" aria-labelledby="rebuild-heading" onCancel={onClose}
    onKeyDown={e=>e.stopPropagation()}>
    <div className="flex items-center gap-3">
      <span className="song-emblem"><AudioLines size={23}/></span>
      <div className="flex-1"><p className="song-kicker">Harmony Lab + CRTE</p>
        <h2 id="rebuild-heading" className="font-display text-xl font-bold">Rebuild song</h2></div>
      <button aria-label="Close rebuild" onClick={onClose}><X size={17}/></button>
    </div>
    {online===false ? <div className="song-panel"><h3>Open the local studio</h3>
      <p>Double-click <strong>Start Song Studio.cmd</strong> in the project folder. Open Rebuild song in the browser window it launches. The standalone HTML can play existing projects.</p>
      <a href="http://127.0.0.1:4318/" target="_blank" rel="noreferrer">Open running studio</a>
    </div> : !id ? <>
      <p>Keep the recorded vocal. Build a new backing from the song’s timing, bass notes and chords.</p>
      <fieldset disabled={loading} className="grid gap-4 min-w-0">
        <label className="song-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!loading)select(e.dataTransfer.files[0]);}}>
          <input className="sr-only" type="file" accept="audio/*,.m4a,.aac,.flac,.wav,.mp3,.ogg,.aif,.aiff,.webm"
            onChange={e=>select(e.target.files?.[0])}/>
          {file?<FileAudio2 size={27}/>:<Upload size={26}/>}
          <strong className="max-w-full truncate">{file?.name||'Choose or drop a song'}</strong>
          <span>{file?`${(file.size/1048576).toFixed(1)} MB · Choose another file`:'WAV, MP3, M4A, FLAC and more · 3 seconds to 10 minutes · 200 MB'}</span>
        </label>
        <div>
          <div className="song-approach" role="group" aria-label="Reconstruction mode">
            {(Object.keys(approaches) as Reconstruction[]).map(key=>
              <button key={key} type="button" aria-pressed={reconstruction===key}
                onClick={()=>setReconstruction(key)}>{approaches[key][0]}</button>)}
          </div>
          <p className="mt-2" aria-live="polite">{approaches[reconstruction][1]}</p>
          {reconstruction!=='reimagine'&&<p>Estimates one bass line and one upper line. Switch DX7 and FM-1 off for a smaller band.</p>}
        </div>
        <div>
          <label>DX7 emulator · orchestral layer
            <select value={scoring} onChange={e=>setScoring(e.target.value as Scoring)}>
              <option value="none">Off</option>
              <optgroup label="Ensembles">{Object.entries(ensembles).map(([k,v])=>
                <option key={k} value={k}>{v.name}</option>)}</optgroup>
              <optgroup label="Individual DX7 voices">{Object.entries(dx7Sections).map(([k,v])=>
                <option key={k} value={k}>{v.name}</option>)}</optgroup>
            </select>
          </label>
          {group&&<p className="mt-1">{group.parts.map(k=>dx7Sections[k].name).join(' · ')}</p>}
        </div>
        <div>
          <label>FM-1 emulator · PROBLEM 6
            <select value={fm1} onChange={e=>setFm1(e.target.value as Fm1Role)}>
              <option value="off">Off</option>
              {Object.entries(fm1Roles).map(([id,name])=><option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          {fm1!=='off'&&<p className="mt-1">Adds a separate synth track. Rendering the cartridge takes extra time.</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label>Tempo (BPM)<input type="number" min="40" max="240" step="any" placeholder="Auto detect"
            value={tempo} onChange={e=>setTempo(e.target.value)}/></label>
          <label>CRTE motion<select value={mode} onChange={e=>setMode(e.target.value)}>
            {['Drift','Swarm','Walk','Chop'].map(m=><option key={m} value={m.toLowerCase()}>{m}</option>)}</select></label>
        </div>
        <label>CRTE blend <span className="float-right font-mono text-emerald-300">{100-blend}% grains · {blend}% synth</span>
          <input type="range" min={0} max={100} value={blend} onChange={e=>setBlend(+e.target.value)}/></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={drums} onChange={e=>setDrums(e.target.checked)}/>Recreate detected drums with Harmony Lab</label>
      </fieldset>
      <p className="song-hint"><LockKeyhole size={15}/>Local processing only. Isolation can leave some backing sound. Chords and timing are estimates.</p>
      <button className="song-main" disabled={!online||!file||loading||!!tempo&&(+tempo<40||+tempo>240)} onClick={start}>
        <Layers3 size={16}/>{loading?'Preparing file…':'Rebuild instrumental'}</button>
      {loading&&<button onClick={clear}>Cancel</button>}
    </> : result ? <>
      <div className="song-panel">
        <h3 className="flex gap-2 items-center"><CircleCheck className="text-emerald-300 shrink-0" size={17}/><span className="truncate">{state.options?.title}</span></h3>
        <p><strong>{approaches[result.reconstruction??'reimagine'][0]}</strong> · {result.bpm} BPM · {result.changes} chord changes · {result.notes.toLocaleString()} notes · CRTE {state.options?.mode}</p>
        {counts&&<div className="song-analysis">
          <p>{counts.bass} bass notes{counts.chordBass?' (from chords)':''} · {counts.lead} lead notes · {counts.drums} drum hits</p>
          {!counts.lead&&<p>No clear lead detected. No lead part was added.</p>}
          {revision&&<p>{revision.accepted
            ? 'Adjusted '+revision.changedNotes+' MIDI velocities.'
            : 'Kept the first performance.'} Dry band dynamics error {revision.before.toFixed(3)} → {revision.after.toFixed(3)} (lower is closer).</p>}
        </div>}
        {result.dx7Name&&<p><strong>DX7 {result.dx7Name}</strong> · {result.voices?.join(' · ')}</p>}
        {result.fm1Name&&<p><strong>{result.fm1Name}</strong> · PROBLEM 6</p>}
        {result.map?<div className="flex flex-wrap gap-2 items-center">
          <span className="song-chip">{current?.name??'Rest'}</span>
          {current&&<p>Bass {pitch(current.bass)} · {current.notes.map(pitch).join('  ')}</p>}
        </div>:<div className="flex flex-wrap gap-1">{result.chords.map((name,i)=><span className="song-chip" key={i}>{name}</span>)}</div>}
        <div className="flex flex-wrap gap-1">{outputs.map(([name,label])=><button key={name} aria-pressed={stem===name}
          onClick={()=>{if(name===stem)return;const audio=player.current;
            if(audio)resume.current={time:audio.currentTime,play:!audio.paused};setStem(name);}}>{label}</button>)}</div>
        <audio ref={player} controls preload="metadata" className="w-full h-10" src={stem==='original'?original:path(stem)}
          onTimeUpdate={e=>setPosition(e.currentTarget.currentTime)}
          onLoadedMetadata={e=>{const a=e.currentTarget;a.currentTime=resume.current.time;
            if(resume.current.play&&open)void a.play().catch(()=>{});resume.current={time:0,play:false};}}/>
        {stem==='original'?<p>Original recording · The chord display follows the rebuilt band.</p>:
          <a href={path(stem)} download={filename(stem)}><Download size={15}/>Save {outputs.find(o=>o[0]===stem)?.[1]} WAV</a>}
      </div>
      {result.weakVoice&&<p role="alert">Little vocal was detected. Check the vocal track before saving.</p>}
      {!result.confident&&!state.options?.tempo&&<p>Tempo was uncertain. Try a manual BPM if the accompaniment drifts.</p>}
      <button className="song-main" onClick={()=>edit('timeline')} disabled={loading}>{loading?'Opening…':'Open in Sequencer'}</button>
      <button onClick={()=>edit('orbit')} disabled={loading}>Open in Harmony Lab · Orbit Pluck</button>
      <div className="flex gap-2 flex-wrap">{downloads.map(([name,label])=><a key={name} href={path(name)} download={filename(name)}><Download size={14}/>{label}</a>)}</div>
      <p>Use Play Timeline to edit the band. Import Chord MIDI in Harmony Lab to audition another sound. Save your files before clearing this session or closing the local server.</p>
      <button onClick={clear} disabled={loading}>Clear results and start over</button>
    </> : <>
      <div className="song-panel" aria-live="polite">
        <h3>{state?.label||'Checking local session…'}</h3>
        {!error&&(state?.percent??0)>=0&&<><progress className="w-full accent-emerald-400" max="100" value={state?.percent??0}/>
          <p>{state?.percent??0}% · You can close this panel while the local studio is running. Results expire after an hour.</p></>}
      </div>
      <button onClick={clear}>{(state?.percent??0)<0||error?'Start over':'Cancel rebuild'}</button>
    </>}
    {error&&<p role="alert" className="text-rose-300">{error}</p>}
  </dialog>;
}
