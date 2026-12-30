import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {dataDirectory,studioHome} from '../lib/config.mjs';

export function backup(){
  const source=path.join(dataDirectory(),'production-log.json');
  if(!fs.existsSync(source))return null;
  const content=fs.readFileSync(source,'utf8');
  const value=JSON.parse(content);
  if(value.schema!==1||!Array.isArray(value.stories))throw new Error('Kho bài lỗi; giữ file gốc, kiểm tra bản .bak.');
  const folder=path.join(studioHome(),'backups');fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const file=path.join(folder,'production-log-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');
  fs.writeFileSync(file,content,{mode:0o600,flag:'wx'});return file;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(backup()||'Chưa có kho bài để sao lưu.')}catch(error){console.error(error.message);process.exitCode=1}
}
