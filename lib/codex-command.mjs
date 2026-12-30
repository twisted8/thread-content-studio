import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execFileAsync=promisify(execFile);
export function subscriptionEnvironment(source=process.env){
  const env={...source};
  delete env.CODEX_API_KEY;delete env.OPENAI_API_KEY;
  return env;
}
// npm installs a .cmd shim on Windows. Execute its JS entry with Node instead
// of running user-supplied prompts or file paths through cmd.exe.
export function commandForCodexPath(file,{platform=process.platform,exists=fs.existsSync,node=process.execPath}={}){
  if(/\.m?js$/i.test(file))return {file:node,prefix:[file]};
  if(platform==='win32'&&/\.cmd$/i.test(file)){
    const entry=path.win32.join(path.win32.dirname(file),'node_modules','@openai','codex','bin','codex.js');
    if(!exists(entry))throw new Error('Không tìm thấy Codex CLI cạnh npm shim. Cài lại @openai/codex.');
    return {file:node,prefix:[entry]};
  }
  return {file,prefix:[]};
}
export async function codexCommand(env=process.env){
  if(env.CODEX_BIN)return commandForCodexPath(env.CODEX_BIN);
  if(process.platform!=='win32')return {file:'codex',prefix:[]};
  const {stdout}=await execFileAsync('where.exe',['codex'],{env,encoding:'utf8',timeout:10000,windowsHide:true});
  const file=stdout.split(/\r?\n/).map(line=>line.trim()).find(line=>/\.(?:exe|cmd)$/i.test(line));
  if(!file)throw new Error('Chưa tìm thấy Codex CLI.');
  return commandForCodexPath(file);
}
