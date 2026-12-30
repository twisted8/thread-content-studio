import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {root,run} from './common.mjs';

const all=['browser-smoke','production-log-scroll-browser','sample-guide-browser','strategy-browser','style-browser','tracking-browser','publishing-browser'];
const selected=process.argv.slice(2),tests=selected.length?selected:all;
for(const name of tests)if(!all.includes(name))throw new Error('Unknown browser test: '+name);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'thread-studio-browser-'));
try{
  for(const name of tests){
    const socket=net.createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
    const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
    const env={...process.env,THREAD_STUDIO_HOME:path.join(temp,name,'home'),DATA_DIR:path.join(temp,name,'data'),PORT:String(port),TEST_URL:'http://127.0.0.1:'+port};
    const child=spawn(process.execPath,['tests/fixture-server.mjs'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
    let logs='';child.stdout.on('data',value=>{logs+=value});child.stderr.on('data',value=>{logs+=value});
    try{
      let ready=false;
      for(let i=0;i<60;i++){
        try{const response=await fetch(env.TEST_URL+'/api/health',{signal:AbortSignal.timeout(500)});if(response.ok){ready=true;break}}catch{}
        if(child.exitCode!==null)break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      if(!ready)throw new Error('Fixture not ready: '+logs);
      console.log('\nBrowser: '+name);
      await run(process.execPath,['tests/'+name+'.cjs'],{env});
    }finally{
      if(child.exitCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');await closed}
    }
  }
}catch(error){console.error(error.message);process.exitCode=1}
finally{fs.rmSync(temp,{recursive:true,force:true})}
