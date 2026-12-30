// Isolated browser-test server only. Production server never uses this runner.
import { makeServer } from '../server.mjs';
import {ThreadsApiError} from '../lib/threads-client.mjs';
const posts=['Marketing bắt đầu từ điều khách hàng cần.','Một ý tưởng có ích khi giải quyết đúng vấn đề.','Hãy kiểm tra phản ứng của khách rồi điều chỉnh tiếp.'];
const runner=async(prompt,schema,{signal})=>{await new Promise((resolve,reject)=>{const t=setTimeout(resolve,450);signal.addEventListener('abort',()=>{clearTimeout(t);reject(Error('cancelled'))},{once:true})});if(schema.properties.propose)return {propose:true,category:'hypothesis',principle:'Thử đặt một quyết định cụ thể ở cuối bài khi nguyên liệu phù hợp.',evidence:'Bài nguồn nối vấn đề của khách với một quyết định.',caution:'Chưa có đủ bài để biết tác động của cách kết này.'};if(schema.properties.angle)return {title:'Marketing từ thị trường',angle:'Hiểu khách trước khi chọn hoạt động',takeaway:'Biết đặt câu hỏi đúng',flowNote:'Từ nhu cầu đến quyết định cụ thể.',questions:[],notes:[]};if(schema.properties.continuousDraft)return {title:'Marketing từ thị trường',continuousDraft:posts.join('\n\n')};return {posts,review:[]}};
const token='fixture-private-token-never-serve';
const imageUrl='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/threads/fixture-root.png';
const failedOnce=new Set();
const uncertainOnce=new Set();
let remoteId=0;
let containerId=0;
const containers=new Map();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const threadsCredentials={load:async()=>({username:'demo_writer',userId:'100000000000001',token,expiresAt:1893456000}),saveToken:async()=>{}};
const threadsClient={
  async createImageContainer({text}){if(text.includes('[media-fail]'))throw new ThreadsApiError('THREADS_MEDIA_FETCH',400);containerId+=1;const id='fixture-container-'+containerId;containers.set(id,text);return{id}},
  async createVideoContainer({text}){if(text.includes('[media-fail]'))throw new ThreadsApiError('THREADS_MEDIA_FETCH',400);containerId+=1;const id='fixture-container-'+containerId;containers.set(id,text);return{id}},
  async createCarouselMediaItem(){containerId+=1;return{id:'fixture-container-'+containerId}},
  async createCarouselContainer({text}){if(text.includes('[media-fail]'))throw new ThreadsApiError('THREADS_MEDIA_FETCH',400);containerId+=1;const id='fixture-container-'+containerId;containers.set(id,text);return{id}},
  async getContainerStatus(){return{status:'FINISHED',errorMessage:''}},
  async publishContainer({creationId}){await wait(700);const text=containers.get(creationId)||'';if(text.includes('[uncertain]')&&!uncertainOnce.has(text)){uncertainOnce.add(text);throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})}remoteId+=1;return{id:'fixture-remote-'+remoteId}},
  async publishTextReply({text}){
    await wait(700);
    if(text.includes('[uncertain]')&&!uncertainOnce.has(text)){uncertainOnce.add(text);throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})}
    if(text.includes('[partial]')&&!failedOnce.has(text)){failedOnce.add(text);throw new ThreadsApiError('THREADS_REJECTED',400)}
    remoteId+=1;return {id:'fixture-remote-'+remoteId};
  },
  async getPermalink({id}){await wait(100);return 'https://www.threads.com/@demo_writer/post/'+id},
  async refreshToken(){throw new Error('Fixture token must not refresh')}
};
let approved=[{type:'image',url:imageUrl,cloudName:'demo-cloud',contentType:'image/png'}];
const cloudinaryMediaSource={
  current:async()=>structuredClone(approved[0]),currentAll:async()=>structuredClone(approved),
  validate:async url=>{let parsed;try{parsed=new URL(url)}catch{}const type=parsed?.pathname.includes('/video/upload/')?'video':parsed?.pathname.includes('/image/upload/')?'image':'';if(parsed?.protocol!=='https:'||parsed.hostname!=='res.cloudinary.com'||!parsed.pathname.startsWith('/demo-cloud/')||!type)throw Object.assign(new Error('Media không hợp lệ.'),{status:400,code:'IMAGE_URL_INVALID'});return{type,url,cloudName:'demo-cloud',contentType:type==='video'?'video/mp4':'image/png'}},
  saveApproved:async media=>{approved=media.map(item=>({type:item.type,url:item.url,cloudName:'demo-cloud',contentType:item.type==='video'?'video/mp4':'image/png'}))}
};
const cloudinaryUploadSigner={sign:async()=>({cloudName:'demo-cloud',apiKey:'fixture-public-key',timestamp:1700000000,folder:'thread-studio/threads',signature:'fixture-signature',uploadUrl:'https://api.cloudinary.com/v1_1/demo-cloud/auto/upload'})};
const {server,jobs}=makeServer({dataDir:process.env.DATA_DIR,seed:[],diagnosticRunner:async()=>({codexInstalled:true,signedIn:true,authMethod:"chatgpt"}),runner,threadsCredentials,threadsClient,cloudinaryMediaSource,cloudinaryUploadSigner});server.listen(Number(process.env.PORT||4191),'127.0.0.1',()=>console.log('Fixture server ready'));process.on('SIGTERM',()=>{jobs.shutdown();server.close(()=>process.exit(0))});
