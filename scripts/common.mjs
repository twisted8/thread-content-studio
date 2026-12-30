import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dataDirectory,studioPort} from '../lib/config.mjs';

export const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const execFileAsync=promisify(execFile);
export const npmCommand=process.platform==='win32'?'npm.cmd':'npm';
export function run(command,args,options={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd:root,stdio:'inherit',shell:process.platform==='win32'&&command===npmCommand,...options});
    child.once('error',()=>reject(new Error('Không chạy được '+command+'.')));
    child.once('exit',code=>code===0?resolve():reject(new Error(command+' dừng với mã '+code+'.')));
  });
}
export async function health(){
  try{
    const response=await fetch('http://127.0.0.1:'+studioPort()+'/api/health',{signal:AbortSignal.timeout(1200)});
    return response.ok?await response.json():null;
  }catch{return null}
}
export function runningPid(){
  const lock=path.join(dataDirectory(),'.server-lock');
  try{const pid=Number(fs.readFileSync(lock,'utf8'));if(!Number.isSafeInteger(pid)||pid<1)return null;process.kill(pid,0);return pid}catch{return null}
}
export function openBrowser(url){
  const command=process.platform==='darwin'?'open':process.platform==='win32'?'rundll32':'xdg-open';
  const args=process.platform==='win32'?['url.dll,FileProtocolHandler',url]:[url];
  const child=spawn(command,args,{stdio:'ignore',detached:true});
  child.on('error',()=>console.log('Mở trình duyệt tại '+url));child.unref();
}
