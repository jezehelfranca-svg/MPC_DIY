import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeSong, createSongTimeline, SONG_RATE, type SongAnalysis } from './rebuild';
import { collectTimelineEventsInWindow } from '../timeline/playback';
import { collectAudioPlaybackSlicesInWindow } from '../timeline/audioTracks';
import { writeMidiFile } from './midiFile';

const chord={name:'C/E',notes:[55,60,64],bass:40,strength:.75};
const song:SongAnalysis={frames:SONG_RATE*12,bpm:120,confident:true,weakVoice:false,
  hits:[[2.12,36,.9],[2.78,38,.77]],chords:[
    {...chord,time:1,end:1.5},{...chord,time:1.5,end:2},{...chord,time:3,end:3.5},
    {...chord,time:11.7,end:12}
  ]};

test('rebuild preserves pickups and rests, joins sustained chords and respects source duration',()=>{
  const parts=arrangeSong(song);
  const pad=parts.find(p=>p.id==='pad')!;
  assert.deepEqual(pad.notes.filter(n=>n.midi===60).map(n=>n.time),[2,6,23.4]);
  assert.equal(pad.notes[0].duration,2);
  assert.equal(parts.find(p=>p.id==='bass')!.notes[0].midi,40);
  for(const n of parts.flatMap(p=>p.notes))assert.ok(n.time>=0 && n.time+n.duration<=24.000001);
  assert.equal(song.chords[0].end,1.5);
});

test('rebuild never invents a drum track and keeps measured hit offsets',()=>{
  assert.ok(!arrangeSong({...song,hits:[]}).some(p=>p.kind==='drums'));
  const parts=arrangeSong(song);
  assert.deepEqual(parts.find(p=>p.kind==='drums')!.notes.map(n=>n.time),[4.24,5.56]);
  const midi=writeMidiFile({bpm:song.bpm,tracks:parts});
  assert.equal(String.fromCharCode(...midi.slice(0,4)),'MThd');
  assert.equal(midi[11],parts.length+1);
});

test('timeline seeks the vocal and CRTE together and keeps alternate pad silent',()=>{
  const parts=arrangeSong(song);
  const s=createSongTimeline('Example',song,parts,{voice:[.5],crte:[.2]},'drift',.8);
  const events=collectTimelineEventsInWindow(s,0,s.totalTicks);
  assert.equal(events.length,parts.filter(p=>p.id!=='pad').flatMap(p=>p.notes).length);
  assert.ok(!events.some(e=>e.trackId==='pad'));
  for(const t of [0,2,10]){
    const slices=collectAudioPlaybackSlicesInWindow(s,t*960,t*960+120,song.bpm,[],true,true);
    assert.deepEqual(slices.map(x=>x.audioAssetId).sort(),['crte','voice']);
    for(const a of slices){assert.equal(a.audioOffsetSec,t);assert.equal(a.playDurationSec,12-t);}
  }
});
