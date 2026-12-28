import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeSong, createSongTimeline, SONG_RATE, type SongAnalysis } from '../harmony/rebuild';
import { makeOrbit } from './pattern';
import { buildLayers, defaultLayers, layerMidi, layerWindow, readLabSetup } from './layers';
import { layerPlayback, renderLayers } from './layerAudio';
import { addLayerBacking, rebuildPhrase } from './rebuildLayers';
import { serializeProject, deserializeProject, decodeProjectAudio } from '../projectStore';
import { createDefaultPadConfigs, createBlankSequence } from '../sequencerLogic';
import { DEFAULT_PATCH } from '../patchDesigner';

const phrase = { bpm: 120, beats: [2, 2], voiced: [[60,64,67], [62,65,69]] };
function setup() {
  return readLabSetup({slots: defaultLayers(), progression: [{token: '1', beats: 2}, {token: '2', beats: 2}],
    keyRootPc: 0, scaleId: 'major', arpPatternId: 'risingTide', bpm: 120})!;
}
function song() {
  const analysis: SongAnalysis = {frames: SONG_RATE * 5, bpm:120, confident:true, weakVoice:false, hits:[], chords:[
    {time:0, end:1.75, name:'C', notes:[60,64,67], bass:36, strength:.65},
    {time:2.25, end:3, name:'Dm', notes:[62,65,69], bass:38, strength:.5, singing:true},
    {time:3, end:4, name:'C', notes:[60,64,67], bass:36, strength:.6},
  ]};
  return createSongTimeline('Demo', analysis, arrangeSong(analysis), {voice:[.1,.3], crte:[.2]}, 'drift', .8);
}

test('held chords and two timbres share a seeded arp with exact note and velocity alignment', () => {
  const a = setup();
  a.swing = .17; a.humanize = .6;
  const score = buildLayers(makeOrbit(), a, phrase);
  const [pad, keys, modal] = score.tracks;
  assert.equal(pad.notes.length, 6);
  assert.deepEqual(keys.notes, modal.notes);
  assert.equal(modal.hits.length, keys.notes.length);
  assert.equal(keys.notes[8].midi, 62);
  assert.equal(keys.notes[8].time >= 2, true);
  const midi = layerMidi(score);
  assert.deepEqual([...midi.slice(8,14)], [0,1,0,4,1,224]);
  assert.equal(Buffer.from(midi).toString('latin1').split('MTrk').length - 1, 4);
});

test('independent arps, mute, octave and solo do not alter the shared voicing', () => {
  const a = setup();
  a.slots[0].enabled = false;
  a.slots[1].pattern = 'fallingRain';
  a.slots[1].octave = 1;
  const score = buildLayers(makeOrbit(), a, phrase);
  assert.equal(score.tracks.length, 2);
  assert.equal(score.tracks[0].notes[0].midi, 79);
  assert.equal(score.tracks[1].notes[0].midi, 60);
  assert.deepEqual(buildLayers(makeOrbit(), a, phrase, 1).tracks.map(t => t.index), [1]);
  assert.equal(buildLayers(makeOrbit(), a, phrase, 0).tracks.length, 0);
  assert.deepEqual(phrase.voiced[0], [60,64,67]);
});

test('Orbit onsets follow the sounding chord and leave breaks empty, including wrap', () => {
  const a = setup();
  a.slots[2].pattern = 'orbit';
  const p = makeOrbit('First string');
  p.picks[0].speed = 4;
  const score = buildLayers(p, a, {bpm:120, beats:[1,1,2], voiced:[[60],[],[65]]}, 2);
  const events = layerWindow(score, 0, 8);
  assert.deepEqual(events.hits.map(h => [h.beat,h.pitch]), [[0,60],[2,65],[3,65],[4,60],[6,65],[7,65]]);
  assert.deepEqual([...layerWindow(score,0,4).hits, ...layerWindow(score,4,8).hits], events.hits);
  assert.equal(layerWindow({beats:0,bpm:120,tracks:[]},0,4).hits.length, 0);
});

test('native layers schedule alongside modal hits and cancel all live oscillators', () => {
  const score = buildLayers(makeOrbit(), setup(), phrase);
  let starts = 0, stopped = 0;
  const param = () => ({value:0, setValueAtTime(){}, exponentialRampToValueAtTime(){}, linearRampToValueAtTime(){},
    setTargetAtTime(){}, cancelScheduledValues(){}});
  const graph = () => ({gain:param(), pan:param(), frequency:param(), detune:param(), Q:param(),
    connect(to: unknown){return to;}, disconnect(){}, start(){starts++;}, stop(){stopped++;}});
  const output = {context: {currentTime:0, createGain:graph, createStereoPanner:graph, createOscillator:graph, createBiquadFilter:graph}};
  const playback = layerPlayback(() => score);
  const hits = playback.schedule(output as unknown as AudioNode, .05, 0, .2);
  assert.equal(hits.length, 1);
  assert.ok(starts >= 10);
  playback.stop();
  assert.equal(stopped, 2 * starts);
});

test('four modal layers render a finite stereo mix distinct from the solo', async () => {
  const a = setup(), p = makeOrbit();
  p.bars = 1;
  a.slots[0].sound = 'Bowl'; a.slots[1].sound = 'String'; a.slots[3].enabled = true;
  const full = await renderLayers(p, buildLayers(p, a, phrase), () => false, false);
  const solo = await renderLayers(p, buildLayers(p, a, phrase, 1), () => false, false);
  assert.ok(full && solo);
  assert.equal(full[0].length, 88200);
  assert.ok(full.every(c => c.every(v => Number.isFinite(v) && Math.abs(v) <= 1)));
  assert.notDeepEqual(full[0], solo[0]);
  assert.equal(await renderLayers(p, buildLayers(p,a,phrase), () => true, false), null);
});

test('timed Rebuild Song chords preserve leading rests and alignment at a selected bar', () => {
  const source = song();
  const section = rebuildPhrase(source, 2, 1);
  assert.deepEqual(section && {bpm:section.bpm, beats:section.beats, voiced:section.voiced}, {bpm:120, beats:[.5,1.5,2], voiced:[[],[62,65,69],[60,64,67]]});
  const score = buildLayers(makeOrbit(),setup(),section!);
  assert.ok(score.tracks.every(t => t.notes.every(n => n.time >= .5)));
  assert.equal(rebuildPhrase({...source, id:'other'},1,1), null);
});

test('adding a backing track retains all existing tracks, vocal PCM and placement after save/load', () => {
  const source = song(), before = structuredClone(source);
  const audio = [new Float32Array(88200).fill(.1), new Float32Array(88200).fill(-.1)];
  const after = addLayerBacking(source, 2, audio, SONG_RATE, 'layer-demo');
  assert.deepEqual(source,before);
  assert.deepEqual(after.tracks.slice(0,-1),before.tracks);
  assert.deepEqual(after.clips.slice(0,-1),before.clips);
  assert.equal(after.totalTicks, before.totalTicks);
  assert.equal(after.clips.at(-1)?.startTick, 1920);
  assert.equal(after.tracks.at(-1)?.armed,false);
  const seq = createBlankSequence(0,120);
  const voice = new Float32Array([.53,-.42,.01]);
  const original = {sampleRate:SONG_RATE,channels:[voice]};
  const base = {name:'test', sequences:[seq],activeSequenceId:seq.id,padBanks:createDefaultPadConfigs(),
    patch:DEFAULT_PATCH, songBlocks:[],liveLayers:[],mixer:{drumVolume:1,synthVolume:1,masterVolume:1,drumMuted:false,synthMuted:false},
    timelineAudio:{voice:original,crte:original,'layer-demo':{sampleRate:SONG_RATE,channels:audio}}};
  const prev = serializeProject({...base,timelineSession:before});
  const doc = serializeProject({...base,timelineSession:after,layerSetup:setup()});
  assert.deepEqual(prev.audioAssets.voice,doc.audioAssets.voice);
  const parsed = deserializeProject(doc);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.project.layerSetup,setup());
  assert.deepEqual(decodeProjectAudio(parsed.project).voice,decodeProjectAudio(prev).voice);
  assert.deepEqual(rebuildPhrase(parsed.project.timelineSession!,2,1),rebuildPhrase(before,2,1));
  assert.equal(parsed.project.timelineSession!.clips.find(c=>c.audioAssetId==='voice')?.startTick,0);
});

test('stored layer setup rejects invalid sounds and runaway settings', () => {
  const a = readLabSetup({slots:[{sound:'kitMpc808',octave:9,level:50,pan:-20}], progression:[], bpm:0, arpRate:999});
  assert.equal(a?.slots.length,4);
  assert.equal(a?.slots[0].sound,'pad');
  assert.equal(a?.slots[0].octave,2);
  assert.equal(a?.slots[0].level,1);
  assert.equal(a?.arpRate,null);
  assert.equal(a?.bpm,60);
});

test('Orbit doubles the rebuilt MIDI lines with preserved timing, velocity, rests and transposition', async () => {
  const data: SongAnalysis = {
    frames:SONG_RATE*5, bpm:120, confident:true, weakVoice:false, hits:[],
    chords:[{time:0,end:4,name:'C',notes:[60,64,67],bass:36,strength:.7}],
    transcription:{
      lead:[{time:2.25,end:2.75,midi:76,velocity:.63,confidence:.9}],
      bass:[{time:1.75,end:2.5,midi:40,velocity:.58,confidence:.9}],
    },
  };
  const session = createSongTimeline('Layers',data,arrangeSong(data,'enhanced'),{voice:[.1],crte:[.1]},'drift',1);
  session.tracks.find(t=>t.id==='guitar')!.muted=true;
  const part = rebuildPhrase(session,2,1)!;
  const settings=setup(), patch=makeOrbit();
  patch.bars=1;
  settings.slots[0].enabled=false;
  Object.assign(settings.slots[1],{sound:'Bell',pattern:'songBass',octave:1});
  Object.assign(settings.slots[2],{sound:'Orbit',pattern:'songLead'});
  const score=buildLayers(patch,readLabSetup(settings)!,part);
  assert.deepEqual(score.tracks[0].notes,[{midi:52,time:0,duration:1,velocity:.58}]);
  assert.deepEqual(score.tracks[1].notes,[{midi:76,time:.5,duration:1,velocity:.63}]);
  assert.equal(score.tracks[1].hits[0].pitch,76);
  const pcm=await renderLayers(patch,score,()=>false,true);
  assert.ok(pcm?.[0].some(x=>Math.abs(x)>.00001));
  assert.equal(buildLayers(patch,settings,phrase).tracks.length,0);
  session.clips.find(c=>c.trackId==='guitar')!.muted=true;
  assert.equal(buildLayers(patch,settings,rebuildPhrase(session,2,1)!,2).tracks.length,0);
});
