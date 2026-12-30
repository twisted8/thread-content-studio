import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeServer } from '../server.mjs';
import {ThreadsApiError} from '../lib/threads-client.mjs';
import {AppError} from '../lib/domain.mjs';

const headers={'content-type':'application/json'};
const IMAGE_URL='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root.png';
const VIDEO_URL='https://res.cloudinary.com/demo-cloud/video/upload/v1/thread-studio/root.mp4';
const ALT_TEXT='Biểu đồ so sánh hiệu quả hai creator';
const post=(root,url,body,extra={})=>fetch(root+url,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
const publishBody=(story,revision=story.revision)=>({revision,imageUrl:IMAGE_URL,altText:ALT_TEXT});
const approvedImageSource=()=>({
  current:async()=>({type:'image',url:IMAGE_URL,cloudName:'demo-cloud',contentType:'image/png'}),
  currentAll:async()=>[{type:'image',url:IMAGE_URL,cloudName:'demo-cloud',contentType:'image/png'}],
  validate:async url=>{
    if(url!==IMAGE_URL)throw Object.assign(new Error('Ảnh không hợp lệ.'),{status:400,code:'IMAGE_URL_INVALID'});
    return {type:'image',url,cloudName:'demo-cloud',contentType:'image/png'};
  },
  saveApproved:async()=>{}
});
function imageCapable(client){
  let rootResult=null;
  return {...client,
    createImageContainer:client.createImageContainer||(async input=>{rootResult=await client.publishText({token:input.token,text:input.text,signal:input.signal});return{id:'fixture-container'}}),
    publishContainer:client.publishContainer||(async()=>rootResult),
    publishTextReply:client.publishTextReply||client.publishText
  };
}
async function makeReady(root,posts=['Root','Reply']){
  let story=(await (await post(root,'/api/stories',{raw:'Nguyên liệu API'})).json()).story;
  for(const text of posts)story=(await (await fetch(root+'/api/stories/'+story.id,{method:'PATCH',headers,body:JSON.stringify({action:'add-post',revision:story.revision,text})})).json()).story;
  return (await (await fetch(root+'/api/stories/'+story.id,{method:'PATCH',headers,body:JSON.stringify({action:'status',revision:story.revision,status:'ready'})})).json()).story;
}
async function waitJob(root,id,status){
  for(let attempt=0;attempt<200;attempt++){
    const response=await fetch(root+'/api/publish-jobs/'+id),body=await response.json();
    if(body.job?.status===status)return body;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  throw new Error('Timed out waiting for '+status);
}
test('API CRUD, idempotent creation, malformed input and cross-origin rejection',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-test-'));const {server}=makeServer({dataDir:dir,seed:[]});await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
 try{const create=()=>fetch(root+'/api/stories',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({raw:'Nguyên liệu',requestId:'one'})});const a=await (await create()).json(),b=await(await create()).json();assert.equal(a.story.id,b.story.id);
 let r=await fetch(root+'/api/stories/'+a.story.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action:'add-post',revision:1,text:'Nội dung'})});assert.equal(r.status,200);const s=(await r.json()).story;
 r=await fetch(root+'/api/stories/'+s.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action:'edit-post',revision:1,index:0,text:'stale'})});assert.equal(r.status,409);
 r=await fetch(root+'/api/stories',{method:'POST',headers:{'content-type':'application/json'},body:'{oops'});assert.equal(r.status,400);
 r=await fetch(root+'/api/state',{headers:{origin:'https://evil.example'}});assert.equal(r.status,403);
 r=await fetch(root+'/data/production-log.json');assert.equal(r.status,404);
 const saved=JSON.parse(fs.readFileSync(path.join(dir,'production-log.json')));assert.equal(saved.stories[0].posts[0],'Nội dung');
 }finally{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true})}
});

test('signed Cloudinary upload endpoint is same-origin, validated and secret-free',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-upload-sign-')),calls=[],secret='cloud-secret-never-serve';
  const cloudinaryUploadSigner={secret,sign:async input=>{
    calls.push(input);
    if(input.bytes>8*1024*1024)throw new AppError('File media không hợp lệ.',400,'MEDIA_FILE_INVALID');
    if(input.name==='missing.png')throw new AppError('Chưa cấu hình quyền upload Cloudinary.',503,'MEDIA_UPLOAD_NOT_CONFIGURED');
    return {cloudName:'demo-cloud',apiKey:'public-key',timestamp:1700000000,folder:'thread-studio/threads',signature:'signed',uploadUrl:'https://api.cloudinary.com/v1_1/demo-cloud/auto/upload'};
  }};
  const {server}=makeServer({dataDir:dir,seed:[],cloudinaryUploadSigner});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  try{
    let response=await post(root,'/api/cloudinary/upload-signature',{name:'root.png',mimeType:'image/png',bytes:1024}),value=await response.json();
    assert.equal(response.status,200);assert.equal(value.signature,'signed');assert.equal(JSON.stringify(value).includes(secret),false);assert.deepEqual(calls,[{name:'root.png',mimeType:'image/png',bytes:1024}]);
    response=await post(root,'/api/cloudinary/upload-signature',{name:'root.png',mimeType:'image/png',bytes:8*1024*1024+1});value=await response.json();assert.equal(response.status,400);assert.equal(value.code,'MEDIA_FILE_INVALID');
    response=await post(root,'/api/cloudinary/upload-signature',{name:'missing.png',mimeType:'image/png',bytes:10});value=await response.json();assert.equal(response.status,503);assert.equal(value.code,'MEDIA_UPLOAD_NOT_CONFIGURED');assert.equal(JSON.stringify(value).includes(secret),false);
    response=await fetch(root+'/api/cloudinary/upload-signature',{method:'POST',headers:{'content-type':'text/plain'},body:'root.png'});assert.equal(response.status,415);
    response=await post(root,'/api/cloudinary/upload-signature',{name:'root.png',mimeType:'image/png',bytes:10},{origin:'https://evil.example'});assert.equal(response.status,403);
    response=await fetch(root+'/api/cloudinary/upload-signature',{method:'POST',headers:{...headers,'sec-fetch-site':'cross-site'},body:JSON.stringify({name:'root.png',mimeType:'image/png',bytes:10})});assert.equal(response.status,403);
    response=await fetch(root+'/');const csp=response.headers.get('content-security-policy');assert.match(csp,/connect-src 'self' https:\/\/api\.cloudinary\.com/);assert.match(csp,/img-src[^;]*blob:/);assert.match(csp,/media-src 'self' blob: https:\/\/res\.cloudinary\.com/);
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})}
});

test('xóa nhánh thì bài của nhánh đó về mục chưa phân tuyến, không mất bài',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-node-'));const {server}=makeServer({dataDir:dir,seed:[]});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const root='http://127.0.0.1:'+server.address().port;
  try{
    const strategy=(await (await fetch(root+'/api/strategies',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:'Chiến lược test'})})).json()).strategy;
    const created=await (await fetch(root+'/api/strategies/'+strategy.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action:'create',revision:strategy.revision,parentId:strategy.id,type:'line',values:{title:'Tuyến A'}})})).json();
    const nodeId=created.nodeId;
    const story=(await (await fetch(root+'/api/stories',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({raw:'Nguyên liệu test'})})).json()).story;
    let updated=(await (await fetch(root+'/api/stories/'+story.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action:'assign-node',revision:story.revision,nodeId})})).json()).story;
    assert.equal(updated.strategyNodeId,nodeId);
    await fetch(root+'/api/strategies/'+strategy.id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action:'delete',revision:created.strategy.revision,id:nodeId})});
    const state=await (await fetch(root+'/api/state')).json();
    const after=state.stories.find(x=>x.id===story.id);
    assert.ok(after,'bài vẫn còn');
    assert.equal(after.strategyNodeId,'');
  }finally{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true})}
});

test('Threads status, publish progress and state responses stay token-free',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-publish-')),token='api-private-token',cloudSecret='cloud-secret-never-serve',calls=[];
  const threadsCredentials={load:async()=>({username:'demo_writer',userId:'100000000000001',token,expiresAt:1800000000}),saveToken:async()=>{}};
  const threadsClient={
    createImageContainer:async input=>{calls.push({kind:'create',...input});return{id:'container-root'}},
    publishContainer:async input=>{calls.push({kind:'publish',...input});return{id:'remote-root'}},
    publishTextReply:async input=>{calls.push({kind:'reply',...input});return{id:'remote-reply'}},
    getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root',refreshToken:async()=>{throw new Error('not expected')}
  };
  const cloudinaryImageSource={...approvedImageSource(),secret:cloudSecret};
  const {server}=makeServer({dataDir:dir,seed:[],threadsCredentials,threadsClient,cloudinaryImageSource});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  try{
    const statusResponse=await fetch(root+'/api/threads/status'),status=await statusResponse.json();
    assert.equal(statusResponse.status,200);assert.equal(status.connected,true);assert.equal(status.username,'demo_writer');assert.equal(status.expiresAt,1800000000);assert.doesNotMatch(JSON.stringify(status),new RegExp(token));
    const story=await makeReady(root);
    const previewResponse=await fetch(root+'/api/stories/'+story.id+'/publish-preview?revision='+story.revision),preview=await previewResponse.json();
    assert.equal(previewResponse.status,200);assert.equal(preview.imageUrl,IMAGE_URL);assert.equal(preview.rootText,'Root');assert.equal(preview.account,'demo_writer');assert.doesNotMatch(JSON.stringify(preview),new RegExp(cloudSecret));
    const publishResponse=await post(root,'/api/stories/'+story.id+'/publish',{revision:story.revision,imageUrl:preview.imageUrl,altText:preview.altText}),started=await publishResponse.json();
    assert.equal(publishResponse.status,202);assert.equal(started.job.versionId,story.versions.at(-1).id);assert.equal(started.story.activePublishJob,started.job.id);assert.doesNotMatch(JSON.stringify(started),new RegExp(token));
    const completed=await waitJob(root,started.job.id,'completed');
    assert.equal(completed.story.publications[0].publishJobId,started.job.id);assert.equal(calls.length,3);assert.deepEqual(calls.map(call=>call.kind),['create','publish','reply']);assert.equal(calls[0].imageUrl,IMAGE_URL);assert.equal(calls[0].text,'Root');assert.equal(calls[0].text.includes(IMAGE_URL),false);assert.doesNotMatch(JSON.stringify(completed),new RegExp(token));
    const state=await (await fetch(root+'/api/state')).json();
    assert.equal(state.publishJobs[0].status,'completed');assert.doesNotMatch(JSON.stringify(state),new RegExp(token));
    const blocked=await post(root,'/api/stories/'+story.id+'/publish',publishBody(completed.story),{origin:'https://evil.example'});
    assert.equal(blocked.status,403);assert.equal(calls.length,3);
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})}
});

test('publish endpoint keeps ordered mixed media on the root post only',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-mixed-media-')),calls=[],saved=[];
  const threadsCredentials={load:async()=>({username:'demo_writer',userId:'100000000000001',token:'mixed-token',expiresAt:1800000000}),saveToken:async()=>{}};
  const cloudinaryMediaSource={
    currentAll:async()=>[{type:'image',url:IMAGE_URL},{type:'video',url:VIDEO_URL}],
    validate:async url=>({type:url===VIDEO_URL?'video':'image',url,cloudName:'demo-cloud',contentType:url===VIDEO_URL?'video/mp4':'image/png'}),
    saveApproved:async media=>saved.push(structuredClone(media))
  };
  const threadsClient={
    createCarouselMediaItem:async({media})=>{calls.push({kind:'child',type:media.type,url:media.url});return{id:'child-'+media.type}},
    getContainerStatus:async()=>({status:'FINISHED',errorMessage:''}),
    createCarouselContainer:async({children,text})=>{calls.push({kind:'carousel',children,text});return{id:'container-root'}},
    publishContainer:async()=>({id:'remote-root'}),
    publishTextReply:async({text,replyToId})=>{calls.push({kind:'reply',text,replyToId});return{id:'remote-reply'}},
    getPermalink:async()=>'',refreshToken:async()=>{throw new Error('not expected')}
  };
  const {server}=makeServer({dataDir:dir,seed:[],threadsCredentials,threadsClient,cloudinaryMediaSource});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  try{
    const story=await makeReady(root,['Root','Reply']);
    const media=[{type:'image',url:IMAGE_URL,altText:'Ảnh'},{type:'video',url:VIDEO_URL,altText:''}];
    const response=await post(root,'/api/stories/'+story.id+'/publish',{revision:story.revision,media}),started=await response.json();
    assert.equal(response.status,202);
    const completed=await waitJob(root,started.job.id,'completed');
    assert.deepEqual(saved,[media]);assert.deepEqual(completed.job.rootMedia,media);
    assert.deepEqual(calls,[
      {kind:'child',type:'image',url:IMAGE_URL},
      {kind:'child',type:'video',url:VIDEO_URL},
      {kind:'carousel',children:['child-image','child-video'],text:'Root'},
      {kind:'reply',text:'Reply',replyToId:'remote-root'}
    ]);
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})}
});

test('Threads publish API rejects invalid starts and resumes only a confirmed partial job',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-resume-')),token='resume-private-token',calls=[];let rejectReply=true;
  const threadsCredentials={load:async()=>({username:'demo_writer',userId:'100000000000001',token,expiresAt:1800000000}),saveToken:async()=>{}};
  const threadsClient={
    publishText:async input=>{calls.push({text:input.text,replyToId:input.replyToId});if(input.text==='Reply'&&rejectReply){rejectReply=false;throw new ThreadsApiError('THREADS_REJECTED',400)}return{id:input.text==='Root'?'remote-root':'remote-reply'}},
    getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root',
    refreshToken:async()=>{throw new Error('not expected')}
  };
  const {server}=makeServer({dataDir:dir,seed:[],threadsCredentials,threadsClient:imageCapable(threadsClient),cloudinaryImageSource:approvedImageSource()});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  try{
    const draft=(await (await post(root,'/api/stories',{raw:'Draft'})).json()).story;
    let response=await post(root,'/api/stories/'+draft.id+'/publish',publishBody(draft));assert.equal(response.status,400);assert.equal(calls.length,0);
    const story=await makeReady(root);
    response=await post(root,'/api/stories/'+story.id+'/publish',publishBody(story,story.revision-1));assert.equal(response.status,409);assert.equal(calls.length,0);
    response=await post(root,'/api/stories/'+story.id+'/publish',{revision:story.revision,imageUrl:'https://evil.example/root.png',altText:ALT_TEXT});const imageError=await response.json();assert.equal(response.status,400);assert.equal(imageError.code,'IMAGE_URL_INVALID');assert.equal(calls.length,0);
    response=await post(root,'/api/stories/'+story.id+'/publish',publishBody(story));const started=await response.json();assert.equal(response.status,202);
    const partial=await waitJob(root,started.job.id,'partial');
    const freshStart=await post(root,'/api/stories/'+story.id+'/publish',publishBody(partial.story)),freshError=await freshStart.json();assert.equal(freshStart.status,409);assert.equal(freshError.code,'THREADS_RESUME_REQUIRED');assert.equal(calls.length,2);
    const crossOrigin=await post(root,'/api/publish-jobs/'+started.job.id+'/resume',{}, {origin:'https://evil.example'});assert.equal(crossOrigin.status,403);
    const resumeResponse=await post(root,'/api/publish-jobs/'+started.job.id+'/resume',{}),resumed=await resumeResponse.json();assert.equal(resumeResponse.status,202);assert.equal(resumed.job.status,'publishing');assert.doesNotMatch(JSON.stringify(resumed),new RegExp(token));
    const completed=await waitJob(root,started.job.id,'completed');assert.deepEqual(completed.job.posts.map(item=>item.remoteId),['remote-root','remote-reply']);
    response=await post(root,'/api/publish-jobs/'+started.job.id+'/resume',{});assert.equal(response.status,409);
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})}
});

test('story mutations are blocked while a Threads publish is active',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-publish-lock-')),token='lock-private-token';let release;
  const paused=new Promise(resolve=>{release=resolve});
  const threadsCredentials={load:async()=>({username:'demo_writer',userId:'100000000000001',token,expiresAt:1800000000}),saveToken:async()=>{}};
  const threadsClient={publishText:async()=>{await paused;return{id:'remote-root'}},getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root',refreshToken:async()=>{throw new Error('not expected')}};
  const {server}=makeServer({dataDir:dir,seed:[],threadsCredentials,threadsClient:imageCapable(threadsClient),cloudinaryImageSource:approvedImageSource()});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  try{
    const story=await makeReady(root,['Root']);
    const started=await (await post(root,'/api/stories/'+story.id+'/publish',publishBody(story))).json();
    const mutation=await fetch(root+'/api/stories/'+story.id,{method:'PATCH',headers,body:JSON.stringify({action:'edit-post',revision:started.story.revision,index:0,text:'Changed during publish'})});
    const error=await mutation.json();assert.equal(mutation.status,409);assert.equal(error.code,'THREADS_PUBLISH_BUSY');
    const ai=await post(root,'/api/jobs',{storyId:story.id,revision:started.story.revision,kind:'revise',feedback:'Change it'}),aiError=await ai.json();assert.equal(ai.status,409);assert.equal(aiError.code,'THREADS_PUBLISH_BUSY');
    release();await waitJob(root,started.job.id,'completed');
  }finally{release();await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})}
});

test('publish endpoint cannot restart an uncertain version from the first post',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'thread-api-uncertain-retry-')),token='uncertain-private-token';let calls=0,uncertainOnce=true;
  const threadsCredentials={load:async()=>({username:'demo_writer',userId:'100000000000001',token,expiresAt:1800000000}),saveToken:async()=>{}};
  const threadsClient={createImageContainer:async()=>({id:'container-root'}),publishContainer:async()=>{calls++;if(uncertainOnce){uncertainOnce=false;throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})}return{id:'remote-root'}},getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root',refreshToken:async()=>{throw new Error('not expected')}};
  const {server}=makeServer({dataDir:dir,seed:[],threadsCredentials,threadsClient,cloudinaryImageSource:approvedImageSource()});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  try{
    const story=await makeReady(root,['Ambiguous root']);
    const started=await (await post(root,'/api/stories/'+story.id+'/publish',publishBody(story))).json(),uncertain=await waitJob(root,started.job.id,'uncertain');
    const retry=await post(root,'/api/stories/'+story.id+'/publish',publishBody(uncertain.story)),error=await retry.json();
    assert.equal(retry.status,409);assert.equal(error.code,'THREADS_UNCERTAIN_RETRY');assert.equal(calls,1);
    const reconcile=await post(root,'/api/publish-jobs/'+started.job.id+'/reconcile',{outcome:'absent'}),reconciled=await reconcile.json();assert.equal(reconcile.status,200);assert.equal(reconciled.job.status,'partial');assert.equal(reconciled.job.posts[0].state,'failed');
    const resumed=await post(root,'/api/publish-jobs/'+started.job.id+'/resume',{});assert.equal(resumed.status,202);await waitJob(root,started.job.id,'completed');assert.equal(calls,2);
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})}
});
