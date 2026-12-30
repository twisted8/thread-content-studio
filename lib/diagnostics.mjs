import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {dataDirectory,studioPort} from './config.mjs';
import {AppError} from './domain.mjs';
import {codexCommand,subscriptionEnvironment} from './codex-command.mjs';

const execFileAsync=promisify(execFile);
export function requireSubscription(status){
  if(!status.codexInstalled)throw new AppError('Chưa có Codex CLI. Chạy npm install -g @openai/codex rồi codex login.',503,'AI_UNAVAILABLE');
  if(!status.signedIn)throw new AppError('Chưa đăng nhập Codex. Chạy codex login và chọn ChatGPT.',401,'AI_AUTH');
  if(status.authMethod!=='chatgpt')throw new AppError('Tool dùng quyền Codex của ChatGPT. Chạy codex logout rồi codex login, chọn ChatGPT; tool không tự dùng API key tính phí.',400,'AI_AUTH_METHOD');
}
export async function diagnostics({env=process.env}={}){
  env=subscriptionEnvironment(env);
  const result={node:process.versions.node,nodeSupported:Number(process.versions.node.split('.')[0])>=22,codexInstalled:false,codexVersion:'',signedIn:false,authMethod:'none',dataDirectory:dataDirectory(env),port:studioPort(env)};
  const options={env,encoding:'utf8',timeout:10000,maxBuffer:1024*1024,windowsHide:true};
  let command;
  try{
    command=await codexCommand(env);
    const {stdout}=await execFileAsync(command.file,[...command.prefix,'--version'],options);
    result.codexInstalled=true;
    result.codexVersion=String(stdout).match(/\d+\.\d+\.\d+(?:[-+][\w.]+)?/)?.[0]||'installed';
  }catch{return result}
  try{
    const {stdout,stderr}=await execFileAsync(command.file,[...command.prefix,'login','status'],options);
    const message=stdout+'\n'+stderr;
    result.authMethod=/chatgpt/i.test(message)?'chatgpt':/api.?key/i.test(message)?'apiKey':'unknown';
    result.signedIn=true;
  }catch{}
  return result;
}
