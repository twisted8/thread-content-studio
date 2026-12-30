import readline from 'node:readline/promises';
import {Writable} from 'node:stream';
import {writeSecretBatch} from '../lib/secret-store.mjs';
import {readSettings,writeSettings} from '../lib/config.mjs';
import {runningPid} from './common.mjs';

async function ask(label,{secret=false}={}){
  if(secret)process.stdout.write(label);
  const output=secret?new Writable({write(_chunk,_encoding,callback){callback()}}):process.stdout;
  const rl=readline.createInterface({input:process.stdin,output,terminal:true});
  const interrupted=()=>{rl.close();process.exit(130)};rl.once('SIGINT',interrupted);
  try{return (await rl.question(secret?'':label)).trim()}
  finally{rl.removeListener('SIGINT',interrupted);rl.close();if(secret)process.stdout.write('\n')}
}
const service=name=>'thread-content-studio.'+name;

try{
  if(!process.stdin.isTTY)throw new Error('Chạy npm run configure trong Terminal để nhập credential kín, không qua command history.');
  if(runningPid())throw new Error('Chạy npm run stop trước khi đổi tài khoản hoặc cấu hình media.');
  const kind=process.argv[2]||await ask('Cấu hình threads hay cloudinary? ');
  if(kind==='threads'){
    const token=await ask('Threads long-lived user token (ẩn): ',{secret:true});
    if(!token)throw new Error('Chưa nhập token.');
    const rawExpiry=await ask('Hạn token: Unix giây hoặc YYYY-MM-DD (theo Meta): ');
    const expiresAt=/^\d+$/.test(rawExpiry)?Number(rawExpiry):Math.floor(Date.parse(rawExpiry)/1000);
    if(!Number.isSafeInteger(expiresAt)||expiresAt<=Date.now()/1000)throw new Error('Hạn token cần là thời điểm trong tương lai.');
    let response,value;
    try{response=await fetch('https://graph.threads.net/me?fields=id,username',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});value=await response.json()}
    catch{throw new Error('Không xác minh được tài khoản Threads. Chưa lưu token mới.')}
    if(!response.ok||!/^\d+$/.test(value.id)||typeof value.username!=='string'||!value.username)throw new Error('Token chưa hợp lệ hoặc thiếu quyền threads_basic. Chưa lưu token mới.');
    await writeSecretBatch({[service('threads-user-id')]:value.id,[service('threads-token-expires-at')]:String(expiresAt),[service('threads-username')]:value.username,[service('threads-token')]:token});
    console.log('Đã cấu hình @'+value.username+'. Khởi động lại tool nếu đang mở. Chưa đăng bài nào.');
  }else if(kind==='cloudinary'){
    const cloud=await ask('Cloudinary cloud name: '),apiKey=await ask('Cloudinary API key: '),apiSecret=await ask('Cloudinary API secret (ẩn): ',{secret:true});
    if(!/^[A-Za-z0-9_-]+$/.test(cloud)||!apiKey||!apiSecret)throw new Error('Cần điền đủ cloud name, API key và API secret.');
    const existing=readSettings();
    const values={[service('cloudinary.cloud-name')]:cloud,[service('cloudinary.api-key')]:apiKey,[service('cloudinary.api-secret')]:apiSecret};
    if(existing.cloudinaryCloudName!==cloud){
      values[service('cloudinary.last-url')]=null;values[service('cloudinary.last-urls')]=null;
    }
    await writeSecretBatch(values);
    writeSettings({...existing,cloudinaryCloudName:cloud});
    console.log('Đã cấu hình Cloudinary riêng cho máy này. Chưa upload media nào.');
  }else throw new Error('Chọn threads hoặc cloudinary. Ví dụ: npm run configure -- threads');
}catch(error){console.error(error.message);process.exitCode=1}
