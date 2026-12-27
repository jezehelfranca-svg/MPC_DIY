import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { SONG_RATE as rate, type SongPart } from '../../src/engine/harmony/rebuild';
const asset=(name:string)=>new URL('../../'+name,import.meta.url);
const bytes=(file:string)=>Uint8Array.from(readFileSync(asset(file))).buffer;
type Worklet={
  bootToken:number;
  boot:(options:object,token:number)=>Promise<void>;
  port:{onmessage:(event:object)=>void};
  process:(input:never[],output:Float32Array[][])=>boolean;
};

async function boot(){
  let Processor!:new()=>Worklet;
  runInNewContext(readFileSync(asset('public/fm1/worklet.js'),'utf8'),{
    sampleRate:rate,performance,
    AudioWorkletProcessor:class {
      port={postMessage(m:{type:string;message:string}){if(m.type==='error')throw Error(m.message)}};
    },
    registerProcessor:(_:string,ctor:typeof Processor)=>{Processor=ctor;},
  });
  const synth=new Processor();
  await synth.boot({wasm:bytes('public/fm1/fm1_web.wasm'),
    package:bytes('src/engine/fm1/bundled-firmware/prophet67-1.8.0.fwsc'),
    mhz:120,seq:1,jit:true},synth.bootToken);
  return synth;
}

// PROBLEM 6 runs its own audio clock at 44.1 kHz. Keep the firmware live
// across the whole score so envelopes and voice allocation survive changes.
export async function renderFm1(part:SongPart,bpm:number,frames:number,report?:(fraction:number)=>void){
  const synth=await boot();
  const samplesPerBeat=rate*60/bpm;
  const events=part.notes.flatMap(n=>[
    {at:Math.round(n.time*samplesPerBeat),bytes:[144,n.midi,Math.max(1,Math.round(n.velocity*127))]},
    {at:Math.round((n.time+n.duration)*samplesPerBeat),bytes:[128,n.midi,0]}
  ]).sort((a,b)=>a.at-b.at||a.bytes[0]-b.bytes[0]);
  const out=[new Float32Array(128),new Float32Array(128)];
  const pcm=new Float32Array(frames);
  // Allow the cartridge to boot and compensate for the firmware's DMA queue.
  for(let i=0;i<345;i++)synth.process([], [out]);
  let next=0,peak=0,energy=0;
  const latency=304;
  for(let i=0;i<frames+latency;i+=128){
    while(next<events.length&&events[next].at<i+64){
      synth.port.onmessage({data:{type:'midi',bytes:events[next++].bytes}});
    }
    synth.process([], [out]);
    if(i%220544===0)report?.(i/frames);
    for(let j=0;j<128;j++){
      const t=i+j-latency;
      if(t<0||t>=frames)continue;
      const x=(out[0][j]+out[1][j])*.5;
      pcm[t]=x;
      peak=Math.max(peak,Math.abs(x));
      energy+=x*x;
    }
  }
  if(!Number.isFinite(peak)||peak<1e-7)throw Error('FM-1 cartridge produced no audio');
  const gain=Math.min(.24/peak,part.gain/Math.sqrt(energy/frames));
  for(let i=0;i<frames;i++)pcm[i]*=gain*Math.min(1,(frames-i-1)/(.08*rate));
  return pcm;
}
