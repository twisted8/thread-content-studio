import {dataDirectory} from '../lib/config.mjs';
import {health,runningPid} from './common.mjs';

try{
  const pid=runningPid();
  if(!pid){console.log('Tool đã dừng.');process.exit(0)}
  const status=await health();
  if(status?.app!=='thread-content-studio'||status.dataDirectory!==dataDirectory()||status.pid!==pid)throw new Error('Không xác nhận được đúng tiến trình của tool; chưa dừng tiến trình nào.');
  process.kill(pid,'SIGTERM');
  for(let i=0;i<50;i++){if(!runningPid()){console.log('Đã dừng Thread Content Studio.');process.exit(0)}await new Promise(resolve=>setTimeout(resolve,200))}
  throw new Error('Tool chưa dừng xong. Kiểm tra lại trước khi cập nhật.');
}catch(error){console.error(error.message);process.exitCode=1}
