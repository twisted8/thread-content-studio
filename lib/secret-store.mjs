import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {studioHome} from './config.mjs';

const execFileAsync=promisify(execFile);
export const credentialAccount=()=>os.userInfo().username;

export async function writeSecretBatch(values,{execute=executeSecurity,account=credentialAccount()}={}){
  const before=new Map();
  for(const service of Object.keys(values)){
    try{before.set(service,await execute(['find-generic-password','-w','-s',service,'-a',account]))}
    catch(error){if(Number(error.code)!==44)throw new Error('Không đọc được cấu hình cũ. Chưa thay đổi credential.');before.set(service,null)}
  }
  const changed=[];
  try{
    for(const [service,value] of Object.entries(values)){
      changed.push(service);
      if(value===null){try{await execute(['delete-generic-password','-s',service,'-a',account])}catch(error){if(Number(error.code)!==44)throw error}}
      else await execute(['add-generic-password','-U','-s',service,'-a',account,'-w',value]);
    }
  }catch{
    let failed=false;
    for(const service of changed.reverse()){
      try{
        const value=before.get(service);
        if(value===null){try{await execute(['delete-generic-password','-s',service,'-a',account])}catch(error){if(Number(error.code)!==44)throw error}}
        else await execute(['add-generic-password','-U','-s',service,'-a',account,'-w',value]);
      }catch{failed=true}
    }
    throw new Error(failed?'Không lưu được cấu hình và chưa khôi phục đủ credential cũ. Cấu hình lại trước khi đăng.':'Không lưu được cấu hình. Credential cũ đã được khôi phục.');
  }
}

// Keep the existing injected Keychain interface so the publishing regression
// tests cover both production credential consumers and their failure handling.
export async function executeSecurity(args,{platform=process.platform,home=studioHome()}={}){
  if(platform==='darwin'){
    try{return (await execFileAsync('/usr/bin/security',args,{encoding:'utf8',maxBuffer:1024*1024})).stdout}
    catch(error){throw Object.assign(new Error('Không truy cập được Keychain.'),{code:error.code})}
  }
  const service=args[args.indexOf('-s')+1],account=args[args.indexOf('-a')+1];
  if(!service?.startsWith('thread-content-studio.')||!account)throw new Error('Credential không hợp lệ.');
  const file=path.join(home,'credentials.json');
  let items={};
  if(fs.existsSync(file)){
    const stat=fs.lstatSync(file);
    if(stat.isSymbolicLink()||!stat.isFile()||(platform!=='win32'&&(stat.mode&0o077)))throw new Error('Quyền credentials.json không hợp lệ; yêu cầu 0600.');
    try{items=JSON.parse(fs.readFileSync(file,'utf8'))}catch{throw new Error('Kho credential không đọc được. Giữ file gốc và cấu hình lại.')}
    if(!items||typeof items!=='object'||Array.isArray(items))throw new Error('Kho credential không hợp lệ.');
  }
  const key=JSON.stringify([service,account]);
  if(args[0]==='find-generic-password'){
    if(!Object.hasOwn(items,key))throw Object.assign(new Error('Chưa có credential.'),{code:44});
    return items[key];
  }
  if(args[0]==='add-generic-password')items[key]=args[args.indexOf('-w')+1];
  else if(args[0]==='delete-generic-password'){
    if(!Object.hasOwn(items,key))throw Object.assign(new Error('Chưa có credential.'),{code:44});
    delete items[key];
  }else throw new Error('Thao tác credential không được hỗ trợ.');
  fs.mkdirSync(home,{recursive:true,mode:0o700});
  const temp=file+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(temp,JSON.stringify(items)+'\n',{mode:0o600,flag:'wx'});fs.renameSync(temp,file)}
  finally{fs.rmSync(temp,{force:true})}
  return '';
}
