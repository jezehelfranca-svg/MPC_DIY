import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeSong, createSongTimeline, fm1Part, SONG_RATE, type SongAnalysis, type TranscribedNote } from './rebuild';
import { orchestraParts } from './orchestra';
import { writeMidiFile } from './midiFile';

function note(time:number,end:number,midi:number,velocity=.72,confidence=.8): TranscribedNote {
  return {time,end,midi,velocity,confidence};
}
function song(bpm=120): SongAnalysis {
  return {bpm, frames:4*SONG_RATE, confident:true, weakVoice:false, hits:[[.12,36,.7],[1.25,42,.5]],
    chords:[
      {time:0,end:1.5,name:'C',notes:[60,64,67],bass:36,strength:.85,melody:76},
      {time:2,end:3.5,name:'Dm',notes:[62,65,69],bass:38,strength:.6,singing:true},
    ],
    transcription:{bass:[note(.125,.625,40),note(.875,1.5,43)],lead:[note(.25,.75,74),note(2.0625,2.5,77)]},
  };
}

test('omitting reconstruction preserves Reimagine fills and ignores transcribed lines',()=>{
  const data=song();
  const legacy=arrangeSong({...data,transcription:undefined});
  assert.deepEqual(arrangeSong(data),legacy);
  assert.deepEqual(arrangeSong(data,'reimagine'),legacy);
  assert.equal(legacy.find(p=>p.id==='guitar')!.notes[0].midi,64);
  assert.ok(legacy.find(p=>p.id==='keys')!.notes.some(n=>n.midi===76));
  assert.ok(legacy.find(p=>p.id==='bass')!.notes.some(n=>n.midi===48));
});

test('Faithful keeps original note boundaries, rests and drum timing with no generated fills',()=>{
  const data=song(), original=structuredClone(data);
  const parts=arrangeSong(data,'faithful');
  const notes=(id:string)=>parts.find(p=>p.id===id)!.notes;
  assert.deepEqual(notes('guitar'),[
    {midi:74,time:.5,duration:1,velocity:.72},
    {midi:77,time:4.125,duration:.875,velocity:.72},
  ]);
  assert.deepEqual(notes('bass').map(n=>[n.midi,n.time,n.duration]),[[40,.25,1],[43,1.75,1.25]]);
  assert.deepEqual(notes('drums').map(n=>[n.midi,n.time]),[[36,.24],[42,2.5]]);
  for (const id of ['keys','pad']) {
    assert.deepEqual(notes(id).map(n=>n.midi),[60,64,67,62,65,69]);
    assert.deepEqual(notes(id).map(n=>n.time),[0,0,0,4,4,4]);
    assert.ok(notes(id).every(n=>n.duration===3));
  }
  assert.deepEqual(data,original);
});

test('Enhanced rejects brief weak notes, joins fragments and controls peaks without quantizing accents',()=>{
  const data=song();
  data.transcription!.lead=[
    note(.813,.905,80,.98,.46),note(.113,.4,70,.95,.46),note(.42,.65,70,.55,.8),
    note(1.138,1.23,72,.55,.8),note(1.23,1.5,72,.65,.8),
  ];
  const original=structuredClone(data);
  const notes=arrangeSong(data,'enhanced').find(p=>p.id==='guitar')!.notes;
  assert.deepEqual(notes.map(n=>[n.time,n.midi]),[[.226,70],[2.276,72],[2.46,72]]);
  assert.equal(notes[0].duration,(.65-.113)*2);
  assert.ok(notes[0].velocity>.75 && notes[0].velocity<.95);
  assert.equal(notes[1].velocity,.55);
  assert.equal(arrangeSong(data,'faithful').find(p=>p.id==='guitar')!.notes.length,5);
  assert.deepEqual(data,original);
});

test('without transcription both modes use chord bass, retain rests and support FM-1 and DX7',()=>{
  const data=song();
  delete data.transcription;
  for (const mode of ['faithful','enhanced'] as const) {
    const parts=arrangeSong(data,mode);
    assert.equal(parts.some(p=>p.id==='guitar'),false);
    const bass=parts.find(p=>p.id==='bass')!;
    assert.match(bass.name,/fallback/);
    assert.deepEqual(bass.notes.map(n=>[n.midi,n.time,n.duration]),[[36,0,3],[38,4,3]]);
    assert.equal(fm1Part('bass',parts)?.notes.length,2);
    assert.equal(fm1Part('arp',parts)?.notes.length,12);
    assert.ok(orchestraParts('symphonic',parts,data).every(p=>p.notes.length>0));
  }
});

test('invalid timing is rejected and malformed events cannot poison the MIDI output',()=>{
  for (const bpm of [0,NaN,Infinity,1e12]) assert.throws(()=>arrangeSong(song(bpm),'faithful'),RangeError);
  assert.throws(()=>arrangeSong({...song(),frames:0},'enhanced'),RangeError);
  const data=song();
  data.transcription!.lead=[
    note(-1,0,70),note(0,.4,128),note(.5,1,60.5),note(.6,.5,77),note(2,3,75,NaN),
    note(0,Infinity,77),note(2,2.5,80,.3,2),note(3.5,6,72),note(5,7,65),
  ];
  data.chords.push({...data.chords[1],time:3.5,end:4,notes:[65,NaN,72]});
  data.hits.push([3.7,38,NaN],[3.85,128,.5]);
  const parts=arrangeSong(data,'enhanced');
  assert.deepEqual(parts.find(p=>p.id==='guitar')!.notes,[{midi:72,time:7,duration:1,velocity:.72}]);
  assert.equal(parts.find(p=>p.id==='pad')!.notes.length,6);
  assert.equal(parts.find(p=>p.id==='drums')!.notes.length,2);
  for (const n of parts.flatMap(p=>p.notes)) {
    assert.ok(n.time>=0 && n.duration>0 && n.time+n.duration<=8);
    assert.ok(n.velocity>0 && n.velocity<=1 && n.midi>=0 && n.midi<=127);
  }
});

test('switching reconstruction at fractional tempo leaves the vocal take and clock aligned to MIDI',()=>{
  const data=song(97.35), voice=[.2,.55,.17];
  for (const mode of ['faithful','enhanced','reimagine'] as const) {
    const parts=arrangeSong(data,mode);
    const session=createSongTimeline('Test',data,parts,{voice,crte:[.3]},'drift',.83);
    const vocal=session.tracks.find(t=>t.id==='voice')!;
    const take=vocal.takeLanes![0];
    const clip=session.clips.find(c=>c.trackId==='voice')!;
    assert.equal(vocal.gain,1);
    assert.equal(vocal.muted,false);
    assert.equal(take.durationSec,4);
    assert.equal(take.sampleRate,SONG_RATE);
    assert.equal(take.channels,2);
    assert.equal(take.latencyCompMs,0);
    assert.deepEqual(take.waveformPeaks,voice);
    assert.equal(clip.audioAssetId,'voice');
    assert.equal(clip.startTick,0);
    assert.equal(clip.audioOffsetSec,0);
    assert.equal(clip.lengthTicks,Math.ceil(4*data.bpm*8));
    assert.equal(session.tracks.find(t=>t.id==='pad')!.muted,true);
    if (mode!=='reimagine') {
      const lead=session.clips.find(c=>c.trackId==='guitar')!;
      assert.equal(lead.notes[1].startTick,Math.round(2.0625*data.bpm*8));
    }
    const midi=writeMidiFile({bpm:data.bpm,tracks:parts,endTick:session.totalTicks});
    assert.deepEqual([...midi.slice(8,14)],[0,1,0,parts.length+1,1,224]);
    assert.equal(Buffer.from(midi).includes('Original vocal'),false);
  }
});

test('consecutive hits on the same pitch release before MIDI reattack at 480 PPQ',()=>{
  const data=song(97.35);
  data.hits=[[.1,42,.4],[.2,42,.6],[.2,42,.8],[.2,36,.8]];
  data.transcription!.lead=[note(.1,.2,71),note(.2,.4,71)];
  const parts=arrangeSong(data,'faithful');
  for (const [id,midi] of [['drums',42],['guitar',71]] as const) {
    const notes=parts.find(p=>p.id===id)!.notes.filter(n=>n.midi===midi);
    assert.equal(notes.length,2);
    assert.equal(Math.round(notes[0].time*480)+Math.round(notes[0].duration*480),Math.round(notes[1].time*480));
  }
});
