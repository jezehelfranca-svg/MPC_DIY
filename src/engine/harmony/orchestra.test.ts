import test from 'node:test';
import assert from 'node:assert/strict';
import { dx7Sections, ensembles, orchestraParts } from './orchestra';
import { arrangeSong, createSongTimeline, SONG_RATE, type SongAnalysis } from './rebuild';
import { collectAudioPlaybackSlicesInWindow } from '../timeline/audioTracks';
import { renderDx7Voice } from '../../../scripts/rebuild/dx7';
import { renderFm1 } from '../../../scripts/rebuild/fm1';
import { fm1Part } from './rebuild';

const song:SongAnalysis={frames:SONG_RATE*4,bpm:90,confident:true,weakVoice:false,hits:[],
  chords:[{name:'C',notes:[55,60,64],time:.1,end:2.75,bass:36,strength:.8}]};
const band=arrangeSong(song);

test('FM-1 follows the chord map, uses a free MIDI channel and mutes independently',()=>{
  assert.equal(fm1Part('off',band),undefined);
  const tracks=[...band,...orchestraParts('symphonic',band)];
  for(const mode of ['chords','bass','arp'] as const){
    const part=fm1Part(mode,band)!;
    assert.ok(part.notes.length);
    assert.ok(!tracks.some(p=>p.channel===part.channel));
    for(const n of part.notes){
      assert.ok((mode==='bass'?[36,48]:[55,60,64]).includes(n.midi));
      assert.ok(n.time>=.15&&n.time+n.duration<=2.75*1.5+.00001);
    }
  }
  const session=createSongTimeline('Layers',song,band,{voice:[.1],crte:[.2],dx7:[.33],fm1:[.24]},'drift',.6);
  const audible=()=>collectAudioPlaybackSlicesInWindow(session,960,1200,90,[],true,true).map(x=>x.audioAssetId).sort();
  assert.deepEqual(audible(),['crte','dx7','fm1','voice']);
  session.tracks.find(t=>t.id==='fm1')!.muted=true;
  assert.deepEqual(audible(),['crte','dx7','voice']);
});

test('FM-1 firmware plays middle C at concert pitch with the requested pickup',async()=>{
  const part=fm1Part('chords',band)!;
  part.notes=[{time:.25,duration:1.2,velocity:.8,midi:60}];
  const pcm=await renderFm1(part,60,SONG_RATE*2);
  const onset=pcm.findIndex(x=>Math.abs(x)>.001);
  assert.ok(Math.abs(onset-SONG_RATE*.25)<.02*SONG_RATE,'onset '+onset);
  function power(hz:number){
    let x=0,y=0;
    for(let i=SONG_RATE/2;i<SONG_RATE*1.25;i++){
      const theta=2*Math.PI*hz*i/SONG_RATE;
      x+=Math.cos(theta)*pcm[i];y+=Math.sin(theta)*pcm[i];
    }
    return x*x+y*y;
  }
  assert.ok(power(261.63)>10*Math.max(power(246.94),power(277.18),power(285)));
});

test('measured melody notes leave space for the singer and stay inside the source',()=>{
  const example={...song,chords:[{...song.chords[0],melody:76,end:1.5},{...song.chords[0],time:1.5,melody:76,singing:true}]};
  const keys=arrangeSong(example).find(p=>p.id==='keys')!;
  const high=keys.notes.filter(n=>n.midi===76);
  assert.equal(high.length,1);
  assert.ok(high[0].time+high[0].duration<=2.25);
});

test('DX7 arrangements keep unique MIDI channels and give the player an off switch',()=>{
  assert.deepEqual(orchestraParts('none',band),[]);
  for(const k of Object.keys(ensembles) as (keyof typeof ensembles)[]){
    const tracks=orchestraParts(k,band);
    assert.deepEqual(tracks.map(t=>t.id),ensembles[k].parts);
    assert.equal(new Set(tracks.map(t=>t.channel)).size,tracks.length);
    for(const track of tracks){
      assert.notEqual(track.channel,9);
      assert.ok(track.notes.length);
      for(const n of track.notes)assert.ok(n.time>=.15 && n.time+n.duration<=2.75*1.5);
    }
  }
});
test('DX7 audio is independently schedulable and mutes without affecting vocal and CRTE',()=>{
  const session=createSongTimeline('Symphonic',song,band,{voice:[.1],crte:[.2],dx7:[.33]},'drift',.6,'Symphonic');
  const audible=()=>collectAudioPlaybackSlicesInWindow(session,960,1200,90,[],true,true).map(x=>x.audioAssetId).sort();
  assert.deepEqual(audible(),['crte','dx7','voice']);
  session.tracks.find(t=>t.id==='dx7')!.muted=true;
  assert.deepEqual(audible(),['crte','voice']);
});
test('all twelve bundled DX7 orchestral voices produce distinct audio through the emulator',async()=>{
  const sounds=new Set<string>();
  for(const key of Object.keys(dx7Sections) as (keyof typeof dx7Sections)[]){
    const pcm=await renderDx7Voice(key,[{time:.15,midi:60,velocity:.8,duration:.65}],90,SONG_RATE);
    assert.ok(pcm.every(Number.isFinite));
    assert.ok(pcm.some(x=>Math.abs(x)>.001),key);
    sounds.add(pcm.slice(9000,9100).join(','));
  }
  assert.equal(sounds.size,12);
});
