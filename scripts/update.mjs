import {execFileAsync,run,npmCommand,root,runningPid} from './common.mjs';
import {backup} from './backup.mjs';

try{
  if(runningPid())throw new Error('Chạy npm run stop trước khi cập nhật.');
  const git=async args=>(await execFileAsync('git',args,{cwd:root,encoding:'utf8'})).stdout.trim();
  if(await git(['status','--porcelain']))throw new Error('Code có thay đổi riêng. Lưu/commit thay đổi trước khi cập nhật.');
  await git(['rev-parse','--abbrev-ref','@{upstream}']);
  const copy=backup();if(copy)console.log('Đã sao lưu: '+copy);
  await run('git',['pull','--ff-only']);
  await run(npmCommand,['ci','--no-audit','--no-fund']);
  await run(npmCommand,['run','build']);
  console.log('Cập nhật xong. Chạy npm run open.');
}catch(error){console.error(error.message.startsWith('Command failed')?'Cần bản git clone có upstream để cập nhật. Bản ZIP: tải Release mới; dữ liệu vẫn ở thư mục người dùng.':error.message);process.exitCode=1}
