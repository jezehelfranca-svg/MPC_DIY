import express from 'express';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fm1Roles, type RebuildOptions, type Fm1Role } from '../../src/engine/harmony/rebuild';
import { dx7Sections, ensembles, type Scoring } from '../../src/engine/harmony/orchestra';

const scripts=fileURLToPath(new URL('.', import.meta.url));
const python=()=>process.env.MPC_REBUILD_PYTHON || (process.platform==='win32'?'python':'python3');
const jobs=new Map<string,Job>();
const outputs=['mix.wav','voice.wav','band.wav','crte.wav','song.mpc.json','chords.mid','band.mid','dx7.wav','dx7.mid','fm1.wav','fm1.mid'];
interface Job {
  id:string; dir:string; options:RebuildOptions; percent:number; label:string;
  child?:ChildProcess; result?:object; expires:number; cancelled?:boolean;
}
const ttl=60*60*1000;
async function discard(job:Job){
  jobs.delete(job.id);
  job.cancelled=true;
  if(job.child) {
    const child=job.child;
    await new Promise<void>(resolve=>{child.once('close',()=>resolve());child.kill();});
  }
  await rm(job.dir,{recursive:true,force:true,maxRetries:4,retryDelay:250});
}
function phase(job:Job,command:string,args:string[],fallback:string) {
  return new Promise<void>((resolve,reject)=>{
    const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],
      env:{...process.env,PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'}});
    job.child=child;
    let error='';
    child.stderr.on('data',b=>{error=(error+b.toString()).slice(-1200);});
    createInterface({input:child.stdout}).on('line',s=>{
      try {
        const {percent,label}=JSON.parse(s);
        if(Number.isInteger(percent)&&typeof label==='string'){
          job.percent=percent;job.label=label;
        }
      } catch { /* Ignore informational messages from audio libraries. */ }
    });
    child.once('error',()=>reject(Error('Local audio tools unavailable. Check MPC_REBUILD_PYTHON and SONG_REBUILD.md.')));
    child.once('close',code=>{
      job.child=undefined;
      if(code===0&&!job.cancelled) resolve();
      else {
        if(!job.cancelled) console.error('Rebuild worker:',error);
        reject(Error(job.percent<0?job.label:fallback));
      }
    });
  });
}
async function run(job:Job) {
  try {
    await phase(job,python(),['-B',join(scripts,'analyse.py'),job.dir],
      'Separation failed. Check the local Demucs installation and available memory.');
    if(job.cancelled)return;
    await phase(job,process.execPath,['--import','tsx',join(scripts,'render.ts'),job.dir],
      'The instruments could not render. Check available memory and disk space.');
    job.result=JSON.parse(await readFile(join(job.dir,'result.json'),'utf8'));
    job.percent=100;job.label='Ready to play';
  } catch(err) {
    job.percent=-1;job.label=err instanceof Error?err.message:'Could not rebuild song.';
  } finally {
    job.expires=Date.now()+ttl;
    for (const name of ['source','voice.raw','reference.raw']) await rm(join(job.dir,name),{force:true}).catch(()=>{});
  }
}

export function installRebuild(app:express.Express){
  const api=express.Router();
  api.use((req,res,next)=>{
    const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'');
    const host=req.headers.host??'';
    if(!local||!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)||
       (req.headers.origin && req.headers.origin!==`http://${host}`)||
       (req.method!=='GET'&&req.get('X-MPC-Studio')!=='1')){
      res.sendStatus(403);return;
    }
    res.set('Cache-Control','no-store');
    next();
  });
  api.get('/',(_req,res)=>{res.json({local:true});});
  api.post('/',express.raw({type:'application/octet-stream',limit:'200mb'}),async(req,res)=>{
    if(!Buffer.isBuffer(req.body)||!req.body.length){res.status(400).json({error:'Choose an audio file.'});return;}
    const {title,mode,drums,tempo,blend}=req.query;
    const reconstruction=req.query.reconstruction??'reimagine';
    const scoring=req.query.scoring??'none';
    const fm1=req.query.fm1??'off';
    if((reconstruction!=='faithful' && reconstruction!=='enhanced' && reconstruction!=='reimagine')
      ||typeof scoring!=='string'||!['none',...Object.keys(dx7Sections),...Object.keys(ensembles)].includes(scoring)
      ||typeof fm1!=='string'||!(fm1==='off'||Object.hasOwn(fm1Roles,fm1))
      ||typeof title!=='string'||!title.trim()||typeof mode!=='string'||!['drift','swarm','walk','chop'].includes(mode)
      ||typeof blend!=='string'||!/^\d{1,3}$/.test(blend)||Number(blend)>100||
      (tempo!==''&&(!Number.isFinite(Number(tempo))||Number(tempo)<40||Number(tempo)>240))){
      res.status(400).json({error:'Check tempo and instrument settings.'});return;
    }
    if([...jobs.values()].some(j=>j.child||j.percent>=0&&j.percent<100)||jobs.size>=4){
      res.status(409).json({error:'A rebuild is active or the local queue is full. Finish or clear an earlier song.'});return;
    }
    const options:RebuildOptions={reconstruction,title:title.trim().slice(0,72),mode:mode as RebuildOptions['mode'],drums:drums==='true',
      tempo:tempo?Number(tempo):null,blend:Number(blend),scoring:scoring as Scoring,fm1:fm1 as Fm1Role};
    const id=randomUUID();
    const job:Job={id,dir:'',options,percent:2,label:'Preparing audio',expires:Date.now()+ttl};
    jobs.set(id,job);
    try{
      job.dir=await mkdtemp(join(tmpdir(),'mpc-rebuild-'));
      await writeFile(join(job.dir,'options.json'),JSON.stringify(options));
      await writeFile(join(job.dir,'source'),req.body);
      if(res.destroyed){await discard(job);return;}
      res.json({id});
      void run(job);
    }catch{
      jobs.delete(id);
      if(job.dir) await discard(job).catch(()=>{});
      if(!res.headersSent)res.status(500).json({error:'Could not prepare local audio. Check free disk space.'});
    }
  });
  api.get('/:id',(req,res)=>{
    const job=jobs.get(req.params.id);
    if(!job){res.status(404).json({error:'Session expired. Rebuild the recording again.'});return;}
    res.json({percent:job.percent,label:job.label,result:job.result,options:job.options});
  });
  api.get('/:id/:name',(req,res)=>{
    const job=jobs.get(req.params.id);
    if(!job?.result||!outputs.includes(req.params.name)){res.sendStatus(404);return;}
    job.expires=Date.now()+ttl;
    res.sendFile(join(job.dir,req.params.name),{cacheControl:false});
  });
  api.delete('/:id',async(req,res)=>{
    const job=jobs.get(req.params.id);
    if(job) await discard(job).catch(()=>console.warn('Could not clear rebuild temp files.'));
    res.sendStatus(204);
  });
  setInterval(()=>{
    for(const j of jobs.values()) if(Date.now()>j.expires && j.dir)void discard(j).catch(()=>{});
  },60000).unref();
  app.use('/api/rebuild',api);
}
