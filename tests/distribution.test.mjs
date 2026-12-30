import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {studioHome,dataDirectory,studioPort} from '../lib/config.mjs';
import {executeSecurity,writeSecretBatch} from '../lib/secret-store.mjs';
import {makeServer} from '../server.mjs';
import {requireSubscription} from '../lib/diagnostics.mjs';
import {commandForCodexPath,subscriptionEnvironment} from '../lib/codex-command.mjs';

const execFileAsync=promisify(execFile);
const temporary=()=>fs.mkdtempSync(path.join(os.tmpdir(),'thread-distribution-'));
const service='thread-content-studio.threads-token';
const args=(operation,account,value)=>[operation,'-s',service,'-a',account,...(value===undefined?[]:['-w',value])];

test('subscription child processes cannot inherit API-key overrides from the shell',()=>{
  const source={PATH:'test-path',CODEX_API_KEY:'test-secret-1',OPENAI_API_KEY:'test-secret-2',CODEX_HOME:'profile'};
  assert.deepEqual(subscriptionEnvironment(source),{PATH:'test-path',CODEX_HOME:'profile'});
  assert.equal(source.CODEX_API_KEY,'test-secret-1');
});

test('Windows Codex npm shim runs its JS entry without passing through a shell',()=>{
  const shim='C:\\Users\\Test User\\AppData\\Roaming\\npm\\codex.cmd';
  const entry='C:\\Users\\Test User\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js';
  const command=commandForCodexPath(shim,{platform:'win32',node:'node-test',exists:file=>file===entry});
  assert.deepEqual(command,{file:'node-test',prefix:[entry]});
  assert.throws(()=>commandForCodexPath(shim,{platform:'win32',exists:()=>false}));
});

test('AI refuses API-key login instead of unexpectedly charging API usage',()=>{
  assert.doesNotThrow(()=>requireSubscription({codexInstalled:true,signedIn:true,authMethod:'chatgpt'}));
  assert.throws(()=>requireSubscription({codexInstalled:true,signedIn:true,authMethod:'apiKey'}),error=>error.code==='AI_AUTH_METHOD');
  assert.throws(()=>requireSubscription({codexInstalled:true,signedIn:false,authMethod:'none'}),error=>error.code==='AI_AUTH');
});

test('default data lives outside the checkout; explicit profiles and ports are validated',()=>{
  assert.equal(studioHome({}),path.join(os.homedir(),'.thread-content-studio'));
  const home=temporary();
  try{
    const env={THREAD_STUDIO_HOME:home};
    assert.equal(dataDirectory(env),path.join(home,'data'));assert.equal(studioPort(env),4188);
    assert.equal(dataDirectory({...env,DATA_DIR:path.join(home,'custom')}),path.join(home,'custom'));
    for(const PORT of ['0','-1','99999','hello'])assert.throws(()=>studioPort({...env,PORT}));
  }finally{fs.rmSync(home,{recursive:true,force:true})}
});

test('portable credentials isolate accounts, restrict permissions, and never accept another namespace',async()=>{
  const home=temporary(),options={home,platform:process.platform==='darwin'?'linux':process.platform};
  try{
    await executeSecurity(args('add-generic-password','alice','private-value'),options);
    assert.equal(await executeSecurity(args('find-generic-password','alice'),options),'private-value');
    await assert.rejects(()=>executeSecurity(args('find-generic-password','bob'),options),error=>error.code===44);
    const file=path.join(home,'credentials.json');
    if(process.platform!=='win32'){
      assert.equal(fs.statSync(file).mode&0o777,0o600);
      fs.chmodSync(file,0o644);
      await assert.rejects(()=>executeSecurity(args('find-generic-password','alice'),options),/0600/);
      fs.chmodSync(file,0o600);
    }
    await assert.rejects(()=>executeSecurity(['find-generic-password','-s','another-app.token','-a','alice'],options));
    await executeSecurity(args('delete-generic-password','alice'),options);
    await assert.rejects(()=>executeSecurity(args('find-generic-password','alice'),options),error=>error.code===44);
    fs.writeFileSync(file,'{"secret":"do-not-print-this"');
    await assert.rejects(()=>executeSecurity(args('find-generic-password','alice'),options),error=>!error.message.includes('do-not-print-this'));
  }finally{fs.rmSync(home,{recursive:true,force:true})}
});

test('credential setup rolls back every changed item when a later write fails',async()=>{
  const first='thread-content-studio.threads-user-id',second='thread-content-studio.threads-token';
  const items=new Map([[first,'old-user'],[second,'old-token']]);let failed=false;
  const execute=async args=>{
    const key=args[args.indexOf('-s')+1];
    if(args[0]==='find-generic-password')return items.get(key);
    const value=args[args.indexOf('-w')+1];
    if(key===second&&value==='new-token'&&!failed){failed=true;throw Error('secret-error-must-not-leak')}
    items.set(key,value);return '';
  };
  await assert.rejects(()=>writeSecretBatch({[first]:'new-user',[second]:'new-token'},{execute,account:'test-user'}),error=>/khôi phục/.test(error.message)&&!error.message.includes('secret-error'));
  assert.equal(items.get(first),'old-user');assert.equal(items.get(second),'old-token');
});

test('new installation starts without personal stories or learned style; local diagnostics rejects foreign origins',async()=>{
  const dir=temporary(),{server}=makeServer({dataDir:dir});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const root='http://127.0.0.1:'+server.address().port;
  try{
    const state=await(await fetch(root+'/api/state')).json();
    assert.deepEqual(state.stories,[]);assert.deepEqual(state.styleProfile.principles,[]);assert.equal(state.styleProfile.enabled,false);
    const health=await(await fetch(root+'/api/health')).json();
    assert.equal(health.app,'thread-content-studio');assert.equal(health.version,'1.1.0');assert.equal(health.dataDirectory,dir);
    assert.equal((await fetch(root+'/api/setup',{headers:{origin:'https://other.example'}})).status,403);
    for(const name of ['credentials.json','settings.json','.env','data/production-log.json'])assert.equal((await fetch(root+'/'+name)).status,404);
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})}
});

test('backup command preserves the complete log outside the checkout and excludes credentials',async()=>{
  const home=temporary(),dir=path.join(home,'data');fs.mkdirSync(dir);
  const value={schema:1,stories:[{id:'one',title:'Bài riêng'}],jobs:[],styleProfile:{principles:['Giọng riêng']}};
  fs.writeFileSync(path.join(dir,'production-log.json'),JSON.stringify(value));
  fs.writeFileSync(path.join(home,'credentials.json'),'not part of backup');
  try{
    const {stdout}=await execFileAsync(process.execPath,['scripts/backup.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,THREAD_STUDIO_HOME:home,DATA_DIR:dir}});
    const file=stdout.trim();assert.equal(path.dirname(file),path.join(home,'backups'));
    assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),value);
    assert.equal(fs.readdirSync(path.dirname(file)).length,1);
  }finally{fs.rmSync(home,{recursive:true,force:true})}
});
