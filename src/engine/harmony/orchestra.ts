import type { SongAnalysis, SongPart } from './rebuild';
import type { NoteEvent } from './types';

// Slots are zero-based bank indices, matching the DX7 host.
export const dx7Sections={
  strings:{rom:'4a',slot:13,name:'String ensemble',program:48,pan:-.27,gain:1},
  quartet:{rom:'4a',slot:12,name:'String quartet',program:48,pan:-.1,gain:.85},
  viola:{rom:'4a',slot:14,name:'Violas',program:41,pan:.22,gain:.84},
  low:{rom:'4a',slot:15,name:'Low strings',program:42,pan:.16,gain:.58},
  pizzicato:{rom:'4a',slot:17,name:'Pizzicato strings',program:45,pan:.26,gain:.77},
  harp:{rom:'3a',slot:18,name:'Harp',program:46,pan:.32,gain:.64},
  horns:{rom:'4a',slot:7,name:'Horns',program:60,pan:-.15,gain:.48},
  flute:{rom:'2a',slot:1,name:'Flute',program:73,pan:.37,gain:.39},
  oboe:{rom:'2a',slot:2,name:'Oboe',program:68,pan:-.23,gain:.48},
  clarinet:{rom:'2a',slot:3,name:'Clarinet',program:71,pan:.19,gain:.6},
  orchestra:{rom:'1a',slot:6,name:'Orchestra',program:48,pan:0,gain:.85},
  chimes:{rom:'1a',slot:24,name:'Orchestral chimes',program:14,pan:.31,gain:.43},
} as const;
export type Dx7Section=keyof typeof dx7Sections;
export const ensembles={
  symphonic:{name:'Symphonic',parts:['strings','low','harp','horns','flute']},
  chamber:{name:'Chamber',parts:['quartet','pizzicato','clarinet']},
  woodwinds:{name:'Woodwinds',parts:['oboe','flute','clarinet']},
} as const;
export type Scoring='none'|Dx7Section|keyof typeof ensembles;

export function orchestraParts(scoring:Scoring,parts:SongPart[],data?:SongAnalysis):SongPart[]{
  if(scoring==='none')return [];
  const group=scoring in ensembles?ensembles[scoring as keyof typeof ensembles]:null;
  const choices:readonly Dx7Section[]=group?group.parts:[scoring as Dx7Section];
  const pad=parts.find(p=>p.id==='pad')!;
  const lows=parts.find(p=>p.id==='bass')!;
  const roots=lows.notes.filter(n=>n.midi<=47);
  const voices:SongPart[]=[];
  for(const key of choices) {
    const config=dx7Sections[key];
    const notes:NoteEvent[]=[];
    for(let i=0;i<pad.notes.length;i+=3){
      const [a,b,c]=pad.notes.slice(i,i+3);
      if(!a||!b||!c)continue;
      const len=a.duration;
      const singing=group&&data?.chords.some(c=>c.singing&&c.end*data.bpm/60>a.time+.01&&c.time*data.bpm/60<a.time+len-.01);
      const add=(midi:number,offset:number,duration:number,dyn:number)=>{
        if(len-offset<.055)return;
        notes.push({midi,time:a.time+offset,duration:Math.min(len-offset,duration)*.955,
          velocity:Math.min(.95,a.velocity*dyn)});
      };
      const index=i/3;
      switch(key){
        case 'harp':case 'pizzicato':{
          const order=index%2?[b.midi,c.midi,a.midi+12,c.midi]:[a.midi,b.midi,c.midi,b.midi];
          for(let k=0;k<len*2-.05;k+=singing?2:1)add(order[k%4]+(key==='harp'&&!singing?12:0),k*.5,.84,k%2?.84:1.04);
          break;
        }
        case 'low':add(roots.find(n=>Math.abs(n.time-a.time)<.06)?.midi??a.midi-12,0,len,1.1);break;
        case 'flute':case 'oboe':case 'clarinet':{
          if(singing&&key==='flute'&&group===ensembles.symphonic)break;
          const top=key==='flute'?c.midi+12:key==='oboe'?b.midi+12:a.midi;
          if(!group||key==='clarinet'||index%3===(key==='oboe'?1:0)||len>=2)
            add(top,key==='flute'?Math.max(0,len-1.28):0,len,.85);
          break;
        }
        case 'chimes':if(index%3===0)add(c.midi+12,0,.64,.86);break;
        case 'horns':
          if(!singing&&(!group||a.velocity>.58||index===0)){
            add(a.midi,0,len,.97);add(c.midi,0,len,.91);
          }
          break;
        default:
          for(const n of [a,b,c])add(n.midi,0,len,1);
      }
    }
    if(notes.length)voices.push({id:key,name:'DX7 · '+config.name,kind:'chords',instrument:'pad',
      channel:4+voices.length,program:config.program,gain:group?config.gain:1,pan:config.pan,notes});
  }
  return voices;
}
