import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './lib/store.mjs';
import {dataDirectory,studioPort} from './lib/config.mjs';
import {diagnostics} from './lib/diagnostics.mjs';
import { Jobs } from './lib/jobs.mjs';
import { AppError, createStory, applyAction, postText, addVersion } from './lib/domain.mjs';
import { applyStrategyAction,createStrategy } from './lib/strategy.mjs';
import {updateStyleProfile,copyWarnings,acceptStyleSuggestion} from './lib/style-profile.mjs';
import {ThreadsCredentials} from './lib/threads-credentials.mjs';
import {ThreadsClient} from './lib/threads-client.mjs';
import {PublishJobs} from './lib/publish-jobs.mjs';
import {CloudinaryMediaSource} from './lib/cloudinary-media.mjs';
import {CloudinaryUploadSigner} from './lib/cloudinary-upload.mjs';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
// Bài đang gắn vào node vừa bị xóa sẽ quay về mục "Chưa phân tuyến" thay vì trỏ vào khoảng không.
function detachMissingNodes(data){
  const alive=new Set();
  const walk=node=>{alive.add(node.id);for(const child of node.children||[])walk(child)};
  for(const strategy of data.strategies)walk(strategy);
  for(const story of data.stories)if(story.strategyNodeId&&!alive.has(story.strategyNodeId))story.strategyNodeId='';
}
export function makeServer({dataDir=dataDirectory(),runner,seed=[],diagnosticRunner=diagnostics,threadsClient=new ThreadsClient(),threadsCredentials=new ThreadsCredentials(),cloudinaryImageSource=null,cloudinaryMediaSource=cloudinaryImageSource||new CloudinaryMediaSource(),cloudinaryUploadSigner=new CloudinaryUploadSigner()}={}){
  const store=new Store(dataDir,seed),jobs=new Jobs(store,runner),publishJobs=new PublishJobs(store,{client:threadsClient,credentials:threadsCredentials,imageSource:cloudinaryMediaSource});
  const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.ico':'image/x-icon'};
  const send=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value))};
  async function body(req){
    if(!req.headers['content-type']?.startsWith('application/json'))throw new AppError('Yêu cầu cần JSON.',415);
    let value='';for await(const chunk of req){value+=chunk;if(Buffer.byteLength(value)>150000)throw new AppError('Nội dung gửi lên quá dài.',413)}
    try{const parsed=JSON.parse(value);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();return parsed}catch{throw new AppError('JSON không hợp lệ.')}
  }
  const server=http.createServer(async(req,res)=>{
    try{
      const host=req.headers.host||'';
      if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))throw new AppError('Chỉ dùng tool trên localhost.',403);
      const url=new URL(req.url,'http://'+host),parts=url.pathname.split('/').filter(Boolean);
      if(parts[0]==='api'){
        if(req.headers.origin&&req.headers.origin!=='http://'+host)throw new AppError('Yêu cầu không đến từ tool này.',403);
        if(req.headers['sec-fetch-site']==='cross-site')throw new AppError('Yêu cầu khác nguồn bị từ chối.',403);
        if(req.method==='POST'&&url.pathname==='/api/cloudinary/upload-signature'){const input=await body(req);send(res,200,await cloudinaryUploadSigner.sign({name:input.name,mimeType:input.mimeType,bytes:input.bytes}));return}
        if(req.method==='GET'&&url.pathname==='/api/setup'){send(res,200,await diagnosticRunner());return}
        if(req.method==='GET'&&url.pathname==='/api/state'){send(res,200,{stories:store.data.stories,jobs:store.data.jobs,publishJobs:store.data.publishJobs,strategies:store.data.strategies,styleProfile:store.data.styleProfile,styleProfileVersions:store.data.styleProfileVersions,styleSuggestions:store.data.styleSuggestions,dataPath:store.file});return}
        if(req.method==='GET'&&url.pathname==='/api/threads/status'){send(res,200,await publishJobs.connectionStatus());return}
        if(req.method==='GET'&&parts[1]==='stories'&&parts.length===4&&parts[3]==='publish-preview'){
          const revision=Number(url.searchParams.get('revision'));
          if(!Number.isSafeInteger(revision)||revision<1)throw new AppError('revision không hợp lệ.',400,'INVALID');
          send(res,200,await publishJobs.preview({storyId:parts[2],revision}));return;
        }
        if(req.method==='PUT'&&url.pathname==='/api/style-profile'){const input=await body(req);const profile=store.transact(d=>{const prior=structuredClone(d.styleProfile);const next=updateStyleProfile(prior,input);d.styleProfileVersions.push(prior);d.styleProfile=next;return next});send(res,200,{styleProfile:profile});return}
        if(req.method==='PATCH'&&parts[1]==='style-suggestions'&&parts.length===3){const input=await body(req);const result=store.transact(d=>acceptStyleSuggestion(d,parts[2],input.profileRevision,input.action));send(res,200,result);return}
        if(req.method==='GET'&&url.pathname==='/api/strategies'){send(res,200,{strategies:store.data.strategies});return}
        if(req.method==='POST'&&url.pathname==='/api/strategies'){const input=await body(req);const strategy=store.transact(d=>{const item=createStrategy(input);d.strategies.push(item);return item});send(res,201,{strategy});return}
        if(req.method==='PATCH'&&parts[1]==='strategies'&&parts.length===3){const input=await body(req);const result=store.transact(d=>{const strategy=d.strategies.find(item=>item.id===parts[2]);if(!strategy)throw new AppError('Không tìm thấy chiến lược.',404,'NOT_FOUND');const out=applyStrategyAction(strategy,input);detachMissingNodes(d);return out});send(res,200,result);return}
        if(req.method==='GET'&&url.pathname==='/api/health'){send(res,200,{ok:true,app:'thread-content-studio',version:'1.1.0',dataDirectory:path.resolve(dataDir),pid:process.pid});return}
        if(req.method==='POST'&&url.pathname==='/api/stories'){
          const input=await body(req);
          if(input.requestId!==undefined&&(typeof input.requestId!=='string'||input.requestId.length>100))throw new AppError('requestId không hợp lệ.');
          const existing=input.requestId&&store.data.stories.find(s=>s.requestId===input.requestId);
          const story=existing||store.transact(d=>{const s=createStory(input);d.stories.push(s);return s});send(res,201,{story});return;
        }
        if(req.method==='POST'&&parts[1]==='stories'&&parts.length===4&&parts[3]==='publish'){const input=await body(req);const job=await publishJobs.start({storyId:parts[2],revision:input.revision,imageUrl:input.imageUrl,altText:input.altText,media:input.media});send(res,202,{job,story:store.story(job.storyId)});return}
        if(req.method==='PATCH'&&parts[1]==='stories'&&parts.length===3){const input=await body(req);const story=store.transact(d=>{const s=applyAction(store.story(parts[2],d),input);if(['edit-post','add-post','set-posts','delete-post','move-post','restore-version','status'].includes(input.action)){s.copyWarnings=copyWarnings(s.posts.join('\n\n'),d.stories,s.id);if(input.action!=='status'&&s.versions.length)s.versions.at(-1).data.copyWarnings=structuredClone(s.copyWarnings)}return s});send(res,200,{story});return}
        if(req.method==='POST'&&url.pathname==='/api/jobs'){const job=jobs.start(await body(req));send(res,202,{job,story:store.story(job.storyId)});return}
        if(req.method==='GET'&&parts[1]==='jobs'&&parts.length===3){const job=store.job(parts[2]);send(res,200,{job,story:store.story(job.storyId)});return}
        if(req.method==='POST'&&parts[1]==='jobs'&&parts.length===4&&parts[3]==='cancel'){await body(req);const job=jobs.cancel(parts[2]);send(res,200,{job,story:store.story(job.storyId)});return}
        if(req.method==='GET'&&parts[1]==='publish-jobs'&&parts.length===3){const job=publishJobs.get(parts[2]);send(res,200,{job,story:store.story(job.storyId)});return}
        if(req.method==='POST'&&parts[1]==='publish-jobs'&&parts.length===4&&parts[3]==='resume'){await body(req);const job=await publishJobs.resume(parts[2]);send(res,202,{job,story:store.story(job.storyId)});return}
        if(req.method==='POST'&&parts[1]==='publish-jobs'&&parts.length===4&&parts[3]==='reconcile'){const job=await publishJobs.reconcile(parts[2],await body(req));send(res,200,{job,story:store.story(job.storyId)});return}
        throw new AppError('Không tìm thấy API.',404);
      }
      if(req.method!=='GET'&&req.method!=='HEAD')throw new AppError('Phương thức không hỗ trợ.',405);
      const staticFiles={'/':'index.html','/setup.js':'setup.js','/app.js':'app.js','/style.js':'style.js','/style.css':'style.css','/strategy.js':'strategy.js','/strategy.css':'strategy.css','/strategy-multi.css':'strategy-multi.css','/samples.js':'samples.js','/styles.css':'styles.css','/icons.js':'icons.js','/compare.js':'compare.js','/tracking.js':'tracking.js','/media-upload.js':'media-upload.js','/publishing.js':'publishing.js'};
      const name=staticFiles[url.pathname];if(!name)throw new AppError('Không tìm thấy trang.',404);
      const content=fs.readFileSync(path.join(ROOT,'public',name));
      res.writeHead(200,{'Content-Type':types[path.extname(name)],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://res.cloudinary.com; media-src 'self' blob: https://res.cloudinary.com; connect-src 'self' https://api.cloudinary.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"});res.end(req.method==='HEAD'?undefined:content);
    }catch(error){send(res,error.status||500,{error:error.status?error.message:'Có lỗi khi xử lý yêu cầu. Bản đã lưu vẫn được giữ.',code:error.code||'SERVER_ERROR',details:error.details})}
  });
  server.on('close',()=>{jobs.shutdown();publishJobs.shutdown()});return {server,store,jobs,publishJobs};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const dataDir=dataDirectory();fs.mkdirSync(dataDir,{recursive:true,mode:0o700});const lock=path.join(dataDir,'.server-lock');
  if(fs.existsSync(lock)){const pid=Number(fs.readFileSync(lock,'utf8'));let live=false;try{process.kill(pid,0);live=true}catch{}if(live){console.error('Production Log đang được một tiến trình khác dùng.');process.exit(1)}fs.unlinkSync(lock)}
  fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  const release=()=>{try{if(fs.readFileSync(lock,'utf8')===String(process.pid))fs.unlinkSync(lock)}catch{}};
  process.on('exit',release);
  const {server,jobs,publishJobs}=makeServer({dataDir});const port=studioPort();
  server.listen(port,'127.0.0.1',()=>console.log('Thread Content Studio: http://localhost:'+port));
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Cổng '+port+' đang được dùng.':e.message);process.exit(1)});
  let stopping=false;const stop=()=>{if(stopping)return;stopping=true;jobs.shutdown();publishJobs.shutdown();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),2000).unref()};process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
