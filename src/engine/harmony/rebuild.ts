import type { InstrumentId, NoteEvent } from './types';
import type { PlayMode } from '../granular/types';
import type { Scoring } from './orchestra';
import type { TimelineTrack, TimelineClip, TimelineSession } from '../timeline/model';

export const fm1Roles={chords:'Warm chords',bass:'Bass doubles',arp:'Broken chords'} as const;
export type Fm1Role='off'|keyof typeof fm1Roles;
export type RebuildOptions = {
  fm1?: Fm1Role;
  title: string; tempo: number | null; drums: boolean; mode: PlayMode; blend: number; scoring: Scoring;
};
export type SongAnalysis = {
  frames: number; bpm: number; confident: boolean; weakVoice: boolean;
  chords: { time: number; end: number; name: string; notes: number[]; bass: number; strength: number; singing?: boolean; melody?: number }[];
  hits: [number, number, number][];
};
export type SongPart = {
  id: string; name: string; kind: TimelineTrack['kind']; instrument: InstrumentId;
  channel: number; program: number; gain: number; pan: number; notes: NoteEvent[];
};
export const SONG_RATE = 44100;

export function arrangeSong(data: SongAnalysis): SongPart[] {
  const beat = 60/data.bpm;
  const seconds = data.frames/SONG_RATE;
  const part = (id:string, name:string, kind:SongPart['kind'], instrument:InstrumentId,
    channel:number, program:number, gain:number, pan:number): SongPart =>
    ({id,name,kind,instrument,channel,program,gain,pan,notes:[]});
  const keys = part('keys','Harmony · Keys','chords','keys',0,4,.85,-.16);
  const guitar = part('guitar','Nylon guitar','arp','sd:aria-sounds-nylon-guitar',1,24,.59,.26);
  const bass = part('bass','Sub bass','bass','subBass',2,33,.48,0);
  const drums = part('drums','Brush kit','drums','kitJazzBrush',9,0,1.05,0);
  const pad = part('pad','CRTE notes · alternate pad','chords','pad',3,48,.34,.08);
  function add(p:SongPart, time:number, midi:number, length:number, velocity:number) {
    const duration = Math.min(length, seconds-time);
    if (duration >= .035) p.notes.push({time:time/beat, duration:duration/beat, midi, velocity});
  }
  // Common tones can sustain across multiple beats. Never bridge a detected rest.
  const spans: SongAnalysis['chords'] = [];
  for (const c of data.chords) {
    if(!c.singing && c.melody!=null && !c.notes.includes(c.melody))
      add(keys,c.time,c.melody,(c.end-c.time)*.92,.28+.32*c.strength);
    const prev = spans.at(-1);
    if (prev && prev.name===c.name && Math.abs(prev.end-c.time)<.005 && c.end-prev.time<=beat*4+.12) {
      prev.end = c.end;
      prev.singing ||= c.singing;
      prev.strength = .6*prev.strength+.4*c.strength;
    } else spans.push({...c});
  }
  spans.forEach(({time,end,notes,bass:low,strength,singing},i)=>{
    const length = end-time, v = .27+.46*strength;
    const [a,b,c] = notes;
    for (const [j,m] of notes.entries()) {
      add(pad,time,m,length,v*(j===1?.91:1));
      add(keys,time+.012*j,m,Math.min(beat*1.65,length*.86),v*(j===2?.93:.78));
    }
    add(bass,time+.007,low,Math.min(length*.88,beat*2.55),v*.95);
    if (length>beat*2.65) add(bass,time+2.65*beat,low+12,Math.min(length-2.65*beat,beat*.65),v*.6);
    const line = i%2 ? [c,b,a,b,c,b,a] : [b,a,c,a,b,c,b];
    for (let step=1;step*beat/2<length-.055;step++) {
      const pos = time+step*beat/2;
      if(step%2===1) add(guitar,pos+.012,line[(step-1)%line.length],Math.min(end-pos-.012,.78),v*(singing?.45:.75));
      else if(!singing||step===4) add(keys,pos+.006,step===4?b:c,Math.min(end-pos-.006,.87*beat),v*.72);
    }
  });
  for (const [t,m,level] of data.hits) add(drums,t,m,.13,(.28+.57*level)*(m===42?.65:1));
  keys.notes.sort((a,b)=>a.time-b.time);
  return [keys,guitar,bass,drums,pad].filter(p=>p.notes.length);
}

export function fm1Part(role:Fm1Role='off',parts:SongPart[]):SongPart|undefined {
  if(role==='off')return;
  const source=parts.find(p=>p.id===(role==='bass'?'bass':'pad'));
  if(!source)return;
  const notes:NoteEvent[]=[];
  if(role==='arp'){
    for(let i=0;i<source.notes.length;i+=3){
      const chord=source.notes.slice(i,i+3);
      const {time,duration}=chord[0];
      for(let j=0;j*.5<duration-.04;j++){
        const n=chord[[0,1,2,1][j%4]%chord.length];
        notes.push({...n,time:time+j*.5,duration:Math.min(.4,duration-j*.5),velocity:n.velocity*(j%2?.78:1)});
      }
    }
  }else{
    for(const n of source.notes)notes.push({...n,duration:n.duration*.965});
  }
  if(!notes.length)return;
  return {...source,id:'fm1',name:'FM-1 · '+fm1Roles[role],kind:role==='chords'?'chords':role,
    channel:10,program:role==='bass'?38:89,gain:role==='bass'?.042:.036,pan:0,notes};
}

export function createSongTimeline(title:string, data:SongAnalysis, parts:SongPart[],
  peaks:{voice:number[];crte:number[];dx7?:number[];fm1?:number[]}, mode:PlayMode, bandGain:number, dx7Name='Orchestra',fm1Name='FM-1'): TimelineSession {
  const seconds = data.frames/SONG_RATE;
  const totalTicks = Math.ceil(seconds*data.bpm*8);
  const s:TimelineSession = {id:'rebuild',name:title,bpm:data.bpm,sourceType:'custom',swing:50,totalTicks,
    loopEnabled:false,loopStartTick:0,loopEndTick:totalTicks,tracks:[],clips:[],sectionMarkers:[]};
  const base = {armed:false,monitor:false,muted:false,solo:false,pan:0,gain:1,reverbSend:0,delaySend:0};
  function clip(trackId:string,id:string,name:string,startTick:number,lengthTicks:number):TimelineClip {
    return {id,trackId,name,startTick,lengthTicks,sourceRevision:1,sourceOffsetTicks:0,
      gain:1,muted:false,loop:false,loopLengthTicks:lengthTicks,quantizeGridTicks:0,notes:[]};
  }
  for (const id of ['voice','crte','dx7','fm1'] as const) {
    const takeId = id+'-take', waveformPeaks = peaks[id];
    if(!waveformPeaks)continue;
    const name = id==='voice'?'Original vocal':id==='fm1'?fm1Name:id==='dx7'?`DX7 · ${dx7Name}`:`CRTE · ${mode}`;
    s.tracks.push({...base,id,name,kind:'audio',inputSource:'audio',color:id==='voice'?'sky':id==='fm1'?'violet':id==='dx7'?'rose':'emerald',
      instrument:'audio',midiChannel:0,midiProgram:0,takeLanesExpanded:false,
      takeLanes:[{id:takeId,name,audioAssetId:id,recordedAt:new Date().toISOString(),startTick:0,
        lengthTicks:totalTicks,durationSec:seconds,sampleRate:SONG_RATE,channels:id==='fm1'?1:2,latencyCompMs:0,waveformPeaks}],
      compRegions:[{id:id+'-region',takeId,startTick:0,endTick:totalTicks,gain:1,muted:false}]});
    s.clips.push({...clip(id,'aclip-'+id+'-region',name,0,totalTicks),clipType:'audio',instrument:'audio',
      audioAssetId:id,audioOffsetSec:0,audioDurationSec:seconds,waveformPeaks,sourceTakeId:takeId});
  }
  for(const p of parts){
    s.tracks.push({...base,id:p.id,name:p.name,kind:p.kind,color:p.id==='pad'?'violet':'amber',
      inputSource:p.kind==='drums'?'pads':'keys',muted:p.id==='pad',gain:Math.min(1.4,p.gain*bandGain),
      pan:p.pan,reverbSend:p.id==='keys'||p.id==='guitar'?.15:0,
      instrument:p.instrument,midiChannel:p.channel,midiProgram:p.program});
    const blocks = new Map<number,TimelineClip>();
    for (const n of p.notes) {
      const tick=Math.min(totalTicks-1,Math.round(n.time*480));
      const start=Math.floor(tick/15360)*15360;
      const durationTicks=Math.min(totalTicks-tick,Math.max(1,Math.round(n.duration*480)));
      let block=blocks.get(start);
      if (!block) {
        block=clip(p.id,p.id+'-'+start,p.name,start,Math.min(15360,totalTicks-start));
        block.clipType='midi';
        blocks.set(start,block);
      }
      block.lengthTicks=Math.max(block.lengthTicks,tick-start+durationTicks);
      block.notes.push({id:block.id+'-'+block.notes.length,midi:n.midi,startTick:tick-start,
        rawStartTick:tick-start,durationTicks,velocity:n.velocity,channel:p.channel});
    }
    s.clips.push(...blocks.values());
  }
  for(let tick=0;tick<totalTicks;tick+=15360) {
    const c=data.chords.find(x=>x.end*data.bpm*8>tick);
    s.sectionMarkers.push({id:'s'+tick,tick,name:`Bar ${tick/1920+1} · ${c?.name??'End'}`,sceneId:'part'+tick,color:'sky'});
  }
  return s;
}
