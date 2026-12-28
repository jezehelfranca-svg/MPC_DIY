import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SONG_RATE as rate, type SongAnalysis } from '../../src/engine/harmony/rebuild';
import { parseProjectJsonString, decodeProjectAudio } from '../../src/engine/projectStore';

// This test exercises the real offline synth, PCM encoder and project loader without any private audio.
for (const mode of ['faithful','enhanced','reimagine']) {
  test('Render and reload '+mode+' mode on the original vocal clock', t => {
    const dir=mkdtempSync(join(tmpdir(),'rebuild-test-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const path=(name:string)=>join(dir,name);
    const data:SongAnalysis={
      frames:rate*3,bpm:120,confident:true,weakVoice:false,hits:[[.25,36,.6]],
      chords:[{time:.5,end:1.5,notes:[60,64,67],bass:36,name:'C',strength:.85}],
      transcription:{
        bass:[{time:.5,end:1,midi:36,velocity:.5,confidence:.91}],
        lead:[{time:.7,end:1.3,midi:76,velocity:.7,confidence:.8}],
      },
    };
    const voice=new Float32Array(data.frames*2);
    voice[2*rate]=.3;
    voice[2*rate+1]=-.15;
    writeFileSync(path('voice.raw'),voice);
    if(mode==='enhanced') writeFileSync(path('reference.raw'),new Float32Array(data.frames).fill(.2,rate/2,rate));
    writeFileSync(path('analysis.json'),JSON.stringify(data));
    writeFileSync(path('options.json'),JSON.stringify({
      title:'Fixture', reconstruction:mode, scoring:'none',mode:'drift',blend:78,drums:true,fm1:'off'
    }));
    const job=spawnSync(process.execPath,['--import','tsx',fileURLToPath(new URL('./render.ts',import.meta.url)),dir],
      {encoding:'utf8',timeout:90000});
    assert.equal(job.status,0,job.stderr);
    const result=JSON.parse(readFileSync(path('result.json'),'utf8'));
    assert.equal(result.reconstruction,mode);
    assert.equal(Boolean(result.revision),mode==='enhanced');
    if(result.revision) assert.ok(result.revision.before>=result.revision.after);
    const parsed=parseProjectJsonString(readFileSync(path('song.mpc.json'),'utf8'));
    assert.ok(parsed.ok);
    const timeline=parsed.project.timelineSession!;
    assert.equal(timeline.clips.find(c=>c.trackId==='voice')?.startTick,0);
    assert.equal(timeline.tracks.find(track=>track.id==='pad')?.muted,true);
    const channels=decodeProjectAudio(parsed.project).voice.channels;
    assert.equal(channels[0].length,data.frames);
    assert.equal(channels[0].findIndex(x=>x!==0),rate);
    assert.ok(Math.abs(channels[0][rate]+2*channels[1][rate])<.0001);
    const midi=readFileSync(path('band.mid'));
    assert.equal(midi.toString('ascii',0,4),'MThd');
    assert.equal(midi.readUInt16BE(10),1+timeline.tracks.filter(t=>!t.muted && t.kind!=='audio').length);
    const band=readFileSync(path('band.wav'));
    assert.equal(band.length,44+4*data.frames);
    assert.ok(band.subarray(44).some(x=>x!==0));
  });
}
