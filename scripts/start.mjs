import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {dataDirectory,studioPort} from '../lib/config.mjs';
import {root,health,openBrowser} from './common.mjs';

try{
  const dir=dataDirectory(),port=studioPort(),url='http://localhost:'+port;
  let ready=await health();
  if(ready&&(ready.app!=='thread-content-studio'||ready.dataDirectory!==dir))throw new Error('Cổng này đang chạy một tool/kho dữ liệu khác. Chọn PORT khác.');
  if(!ready){
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const log=fs.openSync(path.join(dir,'server.log'),'a',0o600);
    let child;
    try{child=spawn(process.execPath,[path.join(root,'server.mjs')],{cwd:root,env:process.env,detached:true,stdio:['ignore',log,log]});child.on('error',()=>{});child.unref()}
    finally{fs.closeSync(log)}
    for(let attempt=0;attempt<50;attempt++){
      ready=await health();if(ready)break;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    if(ready?.app!=='thread-content-studio'||ready?.dataDirectory!==dir)throw new Error('Không khởi động được tool. Xem '+path.join(dir,'server.log'));
  }
  console.log('Thread Content Studio đang chạy: '+url);
  console.log('Dừng bằng npm run stop. Dữ liệu: '+dir);
  if(process.argv.includes('--open'))openBrowser(url);
}catch(error){console.error(error.message);process.exitCode=1}
