import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OfflineAudioContext as NodeContext } from 'node-web-audio-api';
import { arrangeSong, createSongTimeline, SONG_RATE as sr, type SongAnalysis, type RebuildOptions } from '../../src/engine/harmony/rebuild';
import { reviseBacking, type RevisionReport } from '../../src/engine/harmony/revision';
import { createRng } from '../../src/engine/harmony/random';
import { noiseBuffer, playNote } from '../../src/engine/harmony/instruments';
import { writeMidiFile } from '../../src/engine/harmony/midiFile';
import { dx7Sections, ensembles, orchestraParts } from '../../src/engine/harmony/orchestra';
import { renderOrchestra } from './dx7';
import { renderFm1 } from './fm1';
import { fm1Part } from '../../src/engine/harmony/rebuild';
import { CrteGranularSynth } from '../../src/engine/granular/crteSynth';
import { createDefaultPatch } from '../../src/engine/granular/dice';
import { analyzeGranularSample, buildStarterGranularPool, DEFAULT_CIRCLE_B, encodePcm16Wav, layoutSonicMap } from '../../src/engine/granular/crteEngine';

// This process has its own graph, random stream and sample buffers for just one song.
globalThis.OfflineAudioContext = NodeContext as unknown as typeof OfflineAudioContext;
const file = (name:string) => join(process.argv[2],name);
const data:SongAnalysis=JSON.parse(readFileSync(file('analysis.json'),'utf8'));
const options:RebuildOptions=JSON.parse(readFileSync(file('options.json'),'utf8'));
const {frames,bpm}=data;
const duration=frames/sr;
const reconstruction=options.reconstruction??'reimagine';
let parts=arrangeSong(data,reconstruction);
if (!parts.some(p=>p.id==='pad')) throw Error('No playable harmony found.');
const orchestra=orchestraParts(options.scoring??'none',parts,data);

const selection={...dx7Sections,...ensembles};
const dx7Name=options.scoring&&options.scoring!=='none'?selection[options.scoring].name:undefined;
if(orchestra.length){
  for(const part of parts){
    if(part.id==='guitar')part.gain*=.46;
    if(part.id==='keys')part.gain*=.76;
    if(part.id==='bass')part.gain*=.76;
  }
}
const pad=parts.find(p=>p.id==='pad')!;
let revision:RevisionReport|undefined;
let backing:Float32Array[];
const progress=(percent:number,label:string)=>console.log(JSON.stringify({percent,label}));
const stereo=()=>[new Float32Array(frames),new Float32Array(frames)];
const texture=stereo();
const beat=60/bpm;
function accumulate(target:Float32Array[], buffer:AudioBuffer, offset:number) {
  for(let channel=0;channel<2;channel++) {
    const input=buffer.getChannelData(channel);
    for(let i=0;i<Math.min(input.length,frames-offset);i++) target[channel][offset+i]+=input[i];
  }
}

let pass=0;
async function render(band:typeof parts) {
  const output=stereo();
  const first=++pass===1;
  const span=(options.fm1 && options.fm1!=='off'?13:36)/(reconstruction==='enhanced'?2:1);
  const crte=new CrteGranularSynth();
  const pool=buildStarterGranularPool(sr).filter(s=>['starter-warm-pad','starter-rhodes'].includes(s.id));
  const nodes=layoutSonicMap(pool.map(s=>analyzeGranularSample(s.samples,s.sampleRate,s.id,s.name)));
  const ctx=new OfflineAudioContext(2,256,sr);
  for(const s of pool) {
    const buf=ctx.createBuffer(1,s.samples.length,sr);
    buf.getChannelData(0).set(s.samples);
    crte.setBuffer(s.id,buf);
  }
  const warm=nodes.find(n=>n.id==='starter-warm-pad')!;
  const patch=createDefaultPatch();
  patch.blend=options.blend/100;
  patch.mode=options.mode;
  Object.assign(patch.synth,{detune:5,attack:.34,release:.58,cutoff:1550,drive:.04,subLevel:.09});
  Object.assign(patch.grains,{position:.38,spread:.12,density:10,size:.17,cutoff:1950});
  crte.updateState({nodes,circleA:{x:warm.x,y:warm.y,radius:.18,gain:.8,enabled:true},circleB:DEFAULT_CIRCLE_B,patch});
  crte.setCursor(warm.x,warm.y);
  // Partition by note onset, then overlap-add full releases. Even long songs stay bounded.
  for(let t=0;t<duration;t+=8){
    progress(55+Math.floor(span*((pass-1)+t/duration)),first?'Rendering Harmony Lab and CRTE':'Checking revised MIDI dynamics');
    const offset=Math.max(0,t-.25);
    const local=(p:typeof pad)=>p.notes.filter(n=>n.time*beat>=t && n.time*beat<t+8)
      .map(n=>({...n,time:n.time-offset/beat}));
    const notes=local(pad);
    if(first && notes.length) {
      const seconds=Math.max(...notes.map(n=>(n.time+n.duration)*beat))+.6;
      const sound=await crte.renderOfflineTexture({bpm,bars:seconds/(4*beat),progression:notes,heldMidis:[],sampleRate:sr});
      if(!sound) throw Error('CRTE could not render this progression');
      accumulate(texture,sound,offset*sr);
    }
    const scheduled=band.map(p=>({p,notes:local(p)})).filter(g=>g.notes.length);
    if(!scheduled.length) continue;
    const end=Math.max(...scheduled.flatMap(g=>g.notes.map(n=>(n.time+n.duration)*beat)))+3;
    const room=new OfflineAudioContext(2,Math.ceil(sr*end),sr);
    // Use the same brush noise in both passes so only the velocities change.
    if (reconstruction==='enhanced' && scheduled.some(({p})=>p.kind==='drums'))
      noiseBuffer(room,createRng(404+t));
    for(const {p,notes} of scheduled) {
      const gain=room.createGain(),pan=room.createStereoPanner();
      gain.gain.value=p.gain;
      pan.pan.value=p.pan;
      gain.connect(pan).connect(room.destination);
      for(const n of notes) playNote(room,gain,p.instrument,n.midi,n.time*beat,n.duration*beat,n.velocity);
    }
    accumulate(output,await room.startRendering(),offset*sr);
  }
  return output;
}

async function buildBand() {
  if (reconstruction!=='enhanced') {
    backing=await render(parts.filter(p=>p!==pad));
    return;
  }
  const raw=readFileSync(file('reference.raw'));
  if(raw.byteLength!==frames*4) throw Error('Backing reference length mismatch');
  const reference=new Float32Array(raw.buffer,raw.byteOffset,frames);
  const chosen=await reviseBacking(reference,parts,bpm,render,sr);
  parts=chosen.parts;
  backing=chosen.audio;
  revision=chosen.report;
}

function asset(samples:Float32Array[]) {
  const pcm=Buffer.allocUnsafe(frames*2*samples.length);
  const peaks=new Array(256).fill(0);
  for (let c=0;c<samples.length;c++) for(let i=0;i<frames;i++) {
    const x=samples[c][i], b=Math.floor(i*256/frames);
    peaks[b]=Math.max(peaks[b],Math.abs(x));
    pcm.writeInt16LE(Math.round(32767*x),2*(c*frames+i));
  }
  return {peaks,asset:{channels:samples.length,sampleRate:sr,length:frames,scale:1,pcm16Base64:pcm.toString('base64')}};
}
function level(samples:Float32Array[]) {
  let energy=0;
  for(const ch of samples) for(const x of ch) energy+=x*x;
  return Math.sqrt(energy/(frames*2));
}
async function finish(){
  const fmPart=fm1Part(options.fm1,parts);
  const fm1=fmPart?await renderFm1(fmPart,bpm,frames,f=>progress(68+Math.floor(22*f),'Playing FM-1 · PROBLEM 6')):undefined;
  let dx7:Float32Array[]|undefined;
  if(orchestra.length){
    progress(91,'Performing the DX7 orchestral parts');
    dx7=await renderOrchestra(orchestra,bpm,frames);
  }
  progress(92,'Balancing the instruments');
  const raw=readFileSync(file('voice.raw'));
  if(raw.length!==frames*8) throw Error('Vocal length mismatch');
  const input=new Float32Array(raw.buffer,raw.byteOffset,2*frames);
  const voice=stereo(), mix=stereo();
  const padGain=Math.min(2,(dx7?.032:.054)/Math.max(.001,level(texture)));
  for(let c=0;c<2;c++){
    const delay=c?5309:3907;
    for(let i=0;i<frames;i++){
      voice[c][i]=input[i*2+c];
      const fade=Math.min(1,(frames-i-1)/(.05*sr));
      texture[c][i]*=padGain*fade;
      const echo=i>=delay?.11*backing[c][i-delay]:0;
      backing[c][i]=(backing[c][i]+echo)*fade+texture[c][i]+(dx7?.[c][i]??0)+(fm1?.[i]??0);
    }
  }
  const target=Math.max(.07,Math.min(.14,.9*level(voice)));
  const balance=Math.min(2.5,target/Math.max(.001,level(backing)));
  let peak=0;
  if(fm1)for(let i=0;i<frames;i++){
    fm1[i]*=balance;
    peak=Math.max(peak,Math.abs(fm1[i]));
  }
  for(let c=0;c<2;c++) for(let i=0;i<frames;i++) {
    backing[c][i]*=balance;
    texture[c][i]*=balance;
    if(dx7)dx7[c][i]*=balance;
    mix[c][i]=backing[c][i]+voice[c][i];
    peak=Math.max(peak,Math.abs(mix[c][i]),Math.abs(voice[c][i]),Math.abs(backing[c][i]),Math.abs(texture[c][i]),Math.abs(dx7?.[c][i]??0));
  }
  if(!Number.isFinite(peak)||!peak) throw Error('Invalid render');
  // One common gain leaves pitch, phrasing, dynamics and the sample alignment intact.
  const gain=Math.min(3,.85/peak);
  for(const [name,samples] of Object.entries({mix,voice,band:backing,crte:texture,...(dx7?{dx7}:{}),...(fm1?{fm1:[fm1]}:{})})){
    for(const ch of samples) for(let i=0;i<frames;i++) ch[i]*=gain;
    writeFileSync(file(name+'.wav'),encodePcm16Wav(samples,sr));
  }
  progress(96,'Packing the editable timeline');
  const v=asset(voice),p=asset(texture),d=dx7?asset(dx7):null;
  const f=fm1?asset([fm1]):null;
  const timelineSession=createSongTimeline(options.title,data,parts,{voice:v.peaks,crte:p.peaks,dx7:d?.peaks,fm1:f?.peaks},options.mode,gain*balance,dx7Name,fmPart?.name);
  const project={schemaVersion:2,name:options.title,savedAt:new Date().toISOString(),padBanks:{},
    sequences:[{id:'song',name:'Use Play Timeline',stepsCount:16,bpm,swing:50,
      tracks:[{id:'kick',label:'A01',type:'pad',padId:'A01',color:'rose',muted:false,steps:Array(16).fill(0)}]}],
    activeSequenceId:'song',songBlocks:[],liveLayers:[],patch:{},padAudioRefs:{},
    mixer:{drumVolume:1,synthVolume:1,masterVolume:.84,drumMuted:false,synthMuted:false},
    audioAssets:{voice:v.asset,crte:p.asset,...(d?{dx7:d.asset}:{}),...(f?{fm1:f.asset}:{})},timelineSession};
  writeFileSync(file('song.mpc.json'),JSON.stringify(project));
  const allParts=[...parts.filter(p=>p.id!=='pad'),...orchestra,...(fmPart?[fmPart]:[])];
  if(fmPart)writeFileSync(file('fm1.mid'),writeMidiFile({bpm,ppq:480,endTick:timelineSession.totalTicks,tracks:[{...fmPart,channel:0}]}));
  writeFileSync(file('band.mid'),writeMidiFile({bpm,ppq:480,endTick:timelineSession.totalTicks,tracks:allParts}));
  if(dx7)writeFileSync(file('dx7.mid'),writeMidiFile({bpm,ppq:480,endTick:timelineSession.totalTicks,tracks:orchestra}));
  writeFileSync(file('chords.mid'),writeMidiFile({bpm,ppq:480,endTick:timelineSession.totalTicks,tracks:[pad]}));
  const names=data.chords.filter((c,i,list)=>!i||list[i-1].name!==c.name).map(c=>c.name);
  const bass=parts.find(p=>p.id==='bass');
  const transcription=reconstruction==='reimagine'?undefined:{
    bass:bass?.notes.length??0, chordBass:bass?.name.startsWith('Chord bass')??false,
    lead:parts.find(p=>p.id==='guitar')?.notes.length??0,
    drums:parts.find(p=>p.id==='drums')?.notes.length??0,
  };
  writeFileSync(file('result.json'),JSON.stringify({reconstruction,transcription,revision,bpm,duration,confident:data.confident,weakVoice:data.weakVoice,
    map:data.chords.map(({name,time,end,notes,bass})=>({name,time,end,notes,bass})),
    fm1Name:fmPart?.name,dx7Name,voices:orchestra.map(p=>p.name.slice(6)),chords:names.slice(0,8),changes:names.length,notes:allParts.reduce((n,p)=>n+p.notes.length,0)}));
}
await buildBand();
await finish();
