import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function studioHome(env=process.env){
  return path.resolve(env.THREAD_STUDIO_HOME || path.join(os.homedir(),'.thread-content-studio'));
}
export function dataDirectory(env=process.env){
  return path.resolve(env.DATA_DIR || path.join(studioHome(env),'data'));
}
export function readSettings(env=process.env){
  const file=path.join(studioHome(env),'settings.json');
  if(!fs.existsSync(file))return {};
  const value=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('settings.json không hợp lệ.');
  return value;
}
export function writeSettings(value,env=process.env){
  const home=studioHome(env);fs.mkdirSync(home,{recursive:true,mode:0o700});
  const file=path.join(home,'settings.json'),temp=file+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});
  fs.renameSync(temp,file);
}
export function studioPort(env=process.env){
  const value=Number(env.PORT || readSettings(env).port || 4188);
  if(!Number.isSafeInteger(value)||value<1024||value>65535)throw new Error('PORT cần nằm trong khoảng 1024–65535.');
  return value;
}
