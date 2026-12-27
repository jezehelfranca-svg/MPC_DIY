import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { parseDx7Sysex } from '../../src/engine/dx7/dx7Engine';
import { SONG_RATE, type SongPart } from '../../src/engine/harmony/rebuild';
import type { NoteEvent } from '../../src/engine/harmony/types';
import { dx7Sections, type Dx7Section } from '../../src/engine/harmony/orchestra';

interface Processor {
  dispatch(msg:{type:'patch';bytes:Uint8Array}|{type:'midi';status:number;data1:number;data2:number}):void;
  process(input:never[],output:Float32Array[][]):boolean;
}

// Run precisely the same bundled WebDX7 processor as the emulator tab. Only the
// three fixed application assets execute here. No user plugin or firmware input.
async function createProcessor():Promise<Processor>{
  let ProcessorClass!:new()=>Processor;
  let complete!:(value:void)=>void, fail!:(reason:Error)=>void;
  const ready=new Promise<void>((resolve,reject)=>{complete=resolve;fail=reject;});
  class OfflineProcessor {
    port={postMessage:(m:{type:string;message:string})=>{
      if(m.type==='ready')complete();
      if(m.type==='error')fail(Error(m.message));
    }};
  }
  const scope=createContext({AudioWorkletGlobalScope:{},sampleRate:SONG_RATE,
    AudioWorkletProcessor:OfflineProcessor,registerProcessor:(_name:string,value:typeof ProcessorClass)=>{ProcessorClass=value;},
    console,TextDecoder,TextEncoder,setTimeout,clearTimeout,performance});
  for(const path of ['wasm/dx7.wasm.js','wasm/dx7.js','dx7-worklet.js']){
    const code=readFileSync(new URL('../../public/dx7/'+path,import.meta.url),'utf8');
    runInContext(code,scope,{filename:path});
  }
  const processor=new ProcessorClass();
  const timer=setTimeout(()=>fail(Error('DX7 initialization timed out')),10000);
  try { await ready;return processor; } finally { clearTimeout(timer); }
}

export async function renderDx7Voice(key:Dx7Section, notes:NoteEvent[], bpm:number, frames:number) {
  const patch=dx7Sections[key];
  const bytes=readFileSync(new URL('../../public/dx7/banks/factory_rom'+patch.rom+'.syx',import.meta.url));
  const bank=parseDx7Sysex(new Uint8Array(bytes));
  const voice=bank.ok?bank.patches[patch.slot]:null;
  if(!voice?.rawPacked)throw Error('Missing DX7 voice '+patch.name);
  const synth=await createProcessor();
  synth.dispatch({type:'patch',bytes:voice.rawPacked});
  const events=notes.flatMap(n=>[
    {frame:Math.round(n.time*60/bpm*SONG_RATE),status:144,note:n.midi,velocity:Math.max(1,Math.round(n.velocity*127))},
    {frame:Math.round((n.time+n.duration)*60/bpm*SONG_RATE),status:128,note:n.midi,velocity:0}
  ]).sort((a,b)=>a.frame-b.frame||a.status-b.status);
  const buffer=new Float32Array(frames),block=new Float32Array(128);
  const outs=[[block]];
  let cursor=0;
  for(let i=0;i<frames;i+=128) {
    while(cursor<events.length&&events[cursor].frame<i+64) {
      const e=events[cursor++];
      synth.dispatch({type:'midi',status:e.status,data1:e.note,data2:e.velocity});
    }
    synth.process([],outs);
    buffer.set(block.subarray(0,Math.min(128,frames-i)),i);
  }
  return buffer;
}

export async function renderOrchestra(tracks:SongPart[],bpm:number,frames:number){
  const output=[new Float32Array(frames),new Float32Array(frames)];
  for(const part of tracks) {
    const wave=await renderDx7Voice(part.id as Dx7Section,part.notes,bpm,frames);
    let energy=0,peak=0;
    for(const x of wave){energy+=x*x;peak=Math.max(peak,Math.abs(x));}
    if(!Number.isFinite(peak)||peak<1e-7)throw Error('Silent DX7 voice '+part.name);
    const scale=part.gain*Math.min(.32/peak,(tracks.length>1?.042:.065)/Math.sqrt(energy/frames));
    for(let c=0;c<2;c++){
      const pan=Math.sqrt(1+(c?1:-1)*part.pan)*scale;
      const lag=c===0?2017:2609;
      for(let i=0;i<frames;i++) {
        const x=wave[i]+(i>=lag?.18*wave[i-lag]:0)+(i>=lag*3?.08*wave[i-lag*3]:0);
        output[c][i]+=x*pan*Math.min(1,(frames-i-1)/(.12*SONG_RATE));
      }
    }
  }
  return output;
}
