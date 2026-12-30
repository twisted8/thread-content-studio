import fs from 'node:fs';
import path from 'node:path';
import {diagnostics,requireSubscription} from '../lib/diagnostics.mjs';
import {dataDirectory} from '../lib/config.mjs';
import {codexCommand,subscriptionEnvironment} from '../lib/codex-command.mjs';
import {run,npmCommand,root} from './common.mjs';

try{
  if(Number(process.versions.node.split('.')[0])<22)throw new Error('Cần Node.js 22+. Cài Node rồi chạy lại.');
  console.log('Thiết lập Thread Content Studio cho máy này.');
  if(!fs.existsSync(path.join(root,'node_modules','tailwindcss')))await run(npmCommand,['ci','--no-audit','--no-fund']);
  await run(npmCommand,['run','build']);
  const status=await diagnostics();
  if(!status.codexInstalled)throw new Error('Chưa có Codex CLI. Chạy npm install -g @openai/codex rồi npm run setup.');
  if(!status.signedIn){
    if(!process.stdin.isTTY)throw new Error('Chạy codex login trong Terminal, chọn ChatGPT, rồi chạy lại npm run setup.');
    const command=await codexCommand();
    await run(command.file,[...command.prefix,'login'],{env:subscriptionEnvironment()});
    if(!(await diagnostics()).signedIn)throw new Error('Chưa xác nhận được đăng nhập Codex. Chạy npm run doctor.');
  }
  requireSubscription(await diagnostics());
  fs.mkdirSync(dataDirectory(),{recursive:true,mode:0o700});
  console.log('\nThiết lập xong. Chạy npm run open để mở tool.');
  console.log('Dữ liệu riêng: '+dataDirectory());
  if(status.authMethod==='apiKey')console.log('Lưu ý: Codex đang dùng API key; chọn đăng nhập ChatGPT nếu muốn dùng subscription.');
  console.log('Threads/Cloudinary là tùy chọn. Cấu hình bằng npm run configure.');
}catch(error){console.error(error.message);process.exitCode=1}
