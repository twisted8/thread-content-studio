import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../lib/store.mjs';
import {createStory,applyAction} from '../lib/domain.mjs';
import {PublishJobs} from '../lib/publish-jobs.mjs';
import {ThreadsApiError} from '../lib/threads-client.mjs';

const FIXED_TIME='2026-10-02T05:00:00.000Z';
const TOKEN='private-publish-token';
const IMAGE_URL='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root.png';
const IMAGE_URL_2='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root-2.png';
const VIDEO_URL='https://res.cloudinary.com/demo-cloud/video/upload/v1/thread-studio/root.mp4';
const ALT_TEXT='Biểu đồ so sánh hiệu quả hai creator';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'threads-publish-'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function credentials(){
  return {
    load:async()=>({username:'demo_writer',userId:'100000000000001',token:TOKEN,expiresAt:1800000000}),
    saveToken:async()=>{}
  };
}

function ids(){let value=0;return()=>`local-${++value}`}
const publishInput=(story,revision=story.revision)=>({storyId:story.id,revision,imageUrl:IMAGE_URL,altText:ALT_TEXT});

function approvedImageSource({url=IMAGE_URL,onSave=()=>{}}={}){
  return {
    current:async()=>({type:'image',url,cloudName:'demo-cloud',contentType:'image/png'}),
    currentAll:async()=>[{type:'image',url,cloudName:'demo-cloud',contentType:'image/png'}],
    validate:async value=>{
      if(value!==url)throw Object.assign(new Error('invalid image'),{code:'IMAGE_URL_INVALID'});
      return {type:'image',url:value,cloudName:'demo-cloud',contentType:'image/png'};
    },
    saveApproved:async media=>onSave(structuredClone(media))
  };
}

function readyStory(store,posts=['Root','Reply one','Reply two']){
  let story=store.transact(data=>{const value=createStory({raw:'Nguyên liệu'});data.stories.push(value);return value});
  for(const text of posts)story=store.transact(data=>applyAction(store.story(story.id,data),{revision:story.revision,action:'add-post',text}));
  return store.transact(data=>applyAction(store.story(story.id,data),{revision:story.revision,action:'status',status:'ready'}));
}

async function waitFor(store,id,statuses){
  const wanted=new Set(Array.isArray(statuses)?statuses:[statuses]);
  for(let attempt=0;attempt<200;attempt++){
    const job=store.publishJob(id);
    if(wanted.has(job.status))return job;
    await sleep(5);
  }
  throw new Error(`Timed out waiting for ${[...wanted].join(', ')}`);
}

function compatibleImageClient(client){
  let rootResult=null;
  return {
    ...client,
    createImageContainer:client.createImageContainer||(async input=>{rootResult=await client.publishText({token:input.token,text:input.text,signal:input.signal});return{id:'fixture-container'}}),
    publishContainer:client.publishContainer||(async()=>rootResult),
    publishTextReply:client.publishTextReply||client.publishText
  };
}

function manager(store,client,imageSource=approvedImageSource()){
  return new PublishJobs(store,{client:compatibleImageClient(client),credentials:credentials(),imageSource,now:()=>new Date(FIXED_TIME),makeId:ids()});
}

test('preview returns the current approved image and exact saved root caption',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root giữ nguyên','Reply']);
    const jobs=manager(store,{publishText:async()=>({id:'unused'}),getPermalink:async()=>''});

    const preview=await jobs.preview({storyId:story.id,revision:story.revision});

    assert.deepEqual(preview,{
      account:'demo_writer',storyId:story.id,revision:story.revision,
      versionId:story.versions.at(-1).id,postCount:2,imageUrl:IMAGE_URL,
      altText:'Ảnh minh họa cho: Nguyên liệu',
      media:[{type:'image',url:IMAGE_URL,altText:'Ảnh minh họa cho: Nguyên liệu'}],
      rootText:'Root giữ nguyên'
    });
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('revalidates the confirmed image before creating a job or calling Meta',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']),calls=[];
    const source={current:async()=>({url:IMAGE_URL}),validate:async()=>{throw Object.assign(new Error('bad image'),{code:'IMAGE_URL_INVALID'})}};
    const client={publishText:async input=>{calls.push(input);return{id:'unexpected'}},getPermalink:async()=>''};
    const jobs=manager(store,client,source);

    await assert.rejects(jobs.start(publishInput(story)),error=>error.code==='IMAGE_URL_INVALID');
    assert.equal(store.data.publishJobs.length,0);
    assert.equal(calls.length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('snapshots image metadata and publishes one IMAGE root then chained TEXT replies',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root caption','Reply one','Reply two']),calls=[];
    const client={
      createImageContainer:async input=>{calls.push({kind:'create',...input});return{id:'container-root'}},
      publishContainer:async input=>{
        const saved=JSON.parse(fs.readFileSync(store.file,'utf8')).publishJobs[0];
        assert.equal(saved.creationContainerId,'container-root');
        calls.push({kind:'publish',...input});return{id:'remote-root'};
      },
      publishTextReply:async input=>{calls.push({kind:'reply',...input});return{id:input.text==='Reply one'?'remote-reply-1':'remote-reply-2'}},
      getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root'
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()});
    const started=await jobs.start(publishInput(story)),completed=await waitFor(store,started.id,'completed');

    assert.equal(completed.rootImageUrl,IMAGE_URL);
    assert.equal(completed.rootAltText,ALT_TEXT);
    assert.equal(completed.creationContainerId,'container-root');
    assert.deepEqual(completed.posts.map(post=>post.mediaType),['IMAGE','TEXT','TEXT']);
    assert.deepEqual(calls.map(call=>({kind:call.kind,text:call.text,replyToId:call.replyToId,creationId:call.creationId})),[
      {kind:'create',text:'Root caption',replyToId:undefined,creationId:undefined},
      {kind:'publish',text:undefined,replyToId:undefined,creationId:'container-root'},
      {kind:'reply',text:'Reply one',replyToId:'remote-root',creationId:undefined},
      {kind:'reply',text:'Reply two',replyToId:'remote-reply-1',creationId:undefined}
    ]);
    assert.equal(calls[0].imageUrl,IMAGE_URL);
    assert.equal(calls[0].altText,ALT_TEXT);
    assert.equal(calls[0].text.includes(IMAGE_URL),false);
    const publication=store.story(story.id).publications[0];
    assert.equal(publication.rootImageUrl,IMAGE_URL);
    assert.equal(publication.rootAltText,ALT_TEXT);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('publishes approved image only on the selected final sub-thread',async()=>{
  const dir=temp();
  try{
    const posts=['Post one','Post two','Post three','Post four','Post five'];
    const store=new Store(dir),story=readyStory(store,posts),calls=[];
    const client={
      publishText:async input=>{calls.push({kind:'text',...input});return{id:'remote-1'}},
      publishTextReply:async input=>{calls.push({kind:'text',...input});return{id:`remote-${calls.length}`}},
      createImageContainer:async input=>{calls.push({kind:'create-image',...input});return{id:'container-5'}},
      publishContainer:async input=>{calls.push({kind:'publish-container',...input});return{id:'remote-5'}},
      getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root'
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()});

    const started=await jobs.start({
      storyId:story.id,
      revision:story.revision,
      media:[{type:'image',url:IMAGE_URL,altText:ALT_TEXT,postIndex:4}]
    });
    const completed=await waitFor(store,started.id,'completed');

    assert.deepEqual(completed.posts.map(post=>post.mediaType),['TEXT','TEXT','TEXT','TEXT','IMAGE']);
    assert.deepEqual(completed.rootMedia,[]);
    assert.deepEqual(completed.posts[4].media,[{type:'image',url:IMAGE_URL,altText:ALT_TEXT}]);
    assert.deepEqual(calls.map(call=>({kind:call.kind,text:call.text,replyToId:call.replyToId,creationId:call.creationId})),[
      {kind:'text',text:'Post one',replyToId:undefined,creationId:undefined},
      {kind:'text',text:'Post two',replyToId:'remote-1',creationId:undefined},
      {kind:'text',text:'Post three',replyToId:'remote-2',creationId:undefined},
      {kind:'text',text:'Post four',replyToId:'remote-3',creationId:undefined},
      {kind:'create-image',text:'Post five',replyToId:'remote-4',creationId:undefined},
      {kind:'publish-container',text:undefined,replyToId:undefined,creationId:'container-5'}
    ]);
    const publication=store.story(story.id).publications[0];
    assert.deepEqual(publication.postMedia,[[],[],[],[],[{type:'image',url:IMAGE_URL,altText:ALT_TEXT}]]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('validates, snapshots and saves ordered mixed root media before loading Threads credentials',async()=>{
  const dir=temp(),order=[],saved=[];
  try{
    const store=new Store(dir),story=readyStory(store,['Root']),media=[
      {type:'image',url:IMAGE_URL,altText:'Ảnh một'},
      {type:'video',url:VIDEO_URL,altText:'Bị loại'},
      {type:'image',url:IMAGE_URL,altText:'Ảnh lặp'}
    ];
    const source={
      currentAll:async()=>[],
      validate:async url=>({type:url===VIDEO_URL?'video':'image',url,cloudName:'demo-cloud',contentType:url===VIDEO_URL?'video/mp4':'image/png'}),
      saveApproved:async value=>{order.push('save');saved.push(structuredClone(value))}
    };
    const credentialSource={load:async()=>{order.push('credentials');return{username:'demo_writer',userId:'100000000000001',token:TOKEN,expiresAt:1800000000}},saveToken:async()=>{}};
    let imageChild=0;
    const client={
      createCarouselMediaItem:async({media:item})=>({id:item.type==='video'?'child-video':`child-image-${++imageChild}`}),
      getContainerStatus:async()=>({status:'FINISHED',errorMessage:''}),
      createCarouselContainer:async()=>({id:'container-root'}),
      publishContainer:async()=>({id:'remote-root'}),
      getPermalink:async()=>''
    };
    const jobs=new PublishJobs(store,{client,credentials:credentialSource,imageSource:source,wait:async()=>{},containerPollMs:1,now:()=>new Date(FIXED_TIME),makeId:ids()});
    const started=await jobs.start({storyId:story.id,revision:story.revision,media}),completed=await waitFor(store,started.id,'completed');

    assert.deepEqual(order,['save','credentials']);
    assert.deepEqual(saved,[[
      {type:'image',url:IMAGE_URL,altText:'Ảnh một'},
      {type:'video',url:VIDEO_URL,altText:''},
      {type:'image',url:IMAGE_URL,altText:'Ảnh lặp'}
    ]]);
    assert.deepEqual(completed.rootMedia,saved[0]);
    assert.equal(completed.rootImageUrl,IMAGE_URL);
    assert.equal(completed.rootAltText,'Ảnh một');
    assert.equal(completed.posts[0].mediaType,'CAROUSEL');
    assert.deepEqual(store.story(story.id).publications[0].rootMedia,saved[0]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('rejects empty, 21-item and declared/detected type mismatch before credentials or Meta',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);let credentialCalls=0,metaCalls=0,saveCalls=0;
    const source={
      validate:async url=>({type:url===VIDEO_URL?'video':'image',url}),
      saveApproved:async()=>{saveCalls++}
    };
    const client={createImageContainer:async()=>{metaCalls++;return{id:'never'}}};
    const credentialSource={load:async()=>{credentialCalls++;return{username:'x',userId:'x',token:TOKEN,expiresAt:1800000000}},saveToken:async()=>{}};
    const jobs=new PublishJobs(store,{client,credentials:credentialSource,imageSource:source,now:()=>new Date(FIXED_TIME),makeId:ids()});
    for(const media of [[],Array.from({length:21},()=>({type:'image',url:IMAGE_URL})),[{type:'image',url:VIDEO_URL}]]){
      await assert.rejects(jobs.start({storyId:story.id,revision:story.revision,media}),error=>error.code==='IMAGE_URL_INVALID');
    }
    assert.equal(credentialCalls,0);assert.equal(metaCalls,0);assert.equal(saveCalls,0);assert.equal(store.data.publishJobs.length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('accepts the 20-item carousel boundary and preserves duplicate order',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']),seen=[];
    const media=Array.from({length:20},(_,index)=>({type:'image',url:index%2?IMAGE_URL_2:IMAGE_URL,altText:`Ảnh ${index+1}`}));
    const source={validate:async url=>({type:'image',url}),saveApproved:async value=>seen.push({kind:'saved',urls:value.map(item=>item.url)})};
    let child=0;
    const client={
      createCarouselMediaItem:async({media:item})=>{seen.push({kind:'child',url:item.url});return{id:`child-${++child}`}},
      createCarouselContainer:async({children})=>{seen.push({kind:'container',children});return{id:'carousel-root'}},
      publishContainer:async()=>({id:'remote-root'}),getPermalink:async()=>''
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:source,now:()=>new Date(FIXED_TIME),makeId:ids()});
    const started=await jobs.start({storyId:story.id,revision:story.revision,media}),completed=await waitFor(store,started.id,'completed');
    assert.equal(completed.rootMedia.length,20);assert.deepEqual(completed.rootMedia.map(item=>item.url),media.map(item=>item.url));
    assert.deepEqual(seen.find(item=>item.kind==='container').children,Array.from({length:20},(_,index)=>`child-${index+1}`));
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('a failed approved-pointer save creates no job and makes zero credential or Meta calls',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);let credentialCalls=0,metaCalls=0;
    const source={validate:async url=>({type:'image',url}),saveApproved:async()=>{throw Object.assign(new Error('keychain'),{code:'MEDIA_POINTER_WRITE_FAILED'})}};
    const jobs=new PublishJobs(store,{client:{createImageContainer:async()=>{metaCalls++}},credentials:{load:async()=>{credentialCalls++},saveToken:async()=>{}},imageSource:source});
    await assert.rejects(jobs.start({storyId:story.id,revision:story.revision,media:[{type:'image',url:IMAGE_URL}]}),error=>error.code==='MEDIA_POINTER_WRITE_FAILED');
    assert.equal(credentialCalls,0);assert.equal(metaCalls,0);assert.equal(store.data.publishJobs.length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('persists mixed child IDs in order, processes video, then marks publishing before Meta publish',async()=>{
  const dir=temp(),calls=[],statuses=['IN_PROGRESS','FINISHED'];
  try{
    const store=new Store(dir),story=readyStory(store,['Root','Reply']),media=[{type:'image',url:IMAGE_URL,altText:'Ảnh'},{type:'video',url:VIDEO_URL}];
    const source={validate:async url=>({type:url===VIDEO_URL?'video':'image',url}),saveApproved:async()=>{}};
    const client={
      createCarouselMediaItem:async({media:item})=>{
        const disk=JSON.parse(fs.readFileSync(store.file,'utf8')).publishJobs[0];calls.push({kind:'child',type:item.type,saved:[...disk.carouselItemContainerIds]});
        return{id:item.type==='image'?'child-image':'child-video'};
      },
      getContainerStatus:async({id})=>{calls.push({kind:'status',id});return{status:statuses.shift(),errorMessage:''}},
      createCarouselContainer:async({children})=>{const disk=JSON.parse(fs.readFileSync(store.file,'utf8')).publishJobs[0];calls.push({kind:'carousel',children,saved:[...disk.carouselItemContainerIds]});return{id:'carousel-root'}},
      publishContainer:async({creationId})=>{const disk=JSON.parse(fs.readFileSync(store.file,'utf8')).publishJobs[0];calls.push({kind:'publish',creationId,phase:disk.rootPhase});return{id:'remote-root'}},
      publishTextReply:async()=>({id:'remote-reply'}),getPermalink:async()=>''
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:source,wait:async()=>{},containerPollMs:1,now:()=>new Date(FIXED_TIME),makeId:ids()});
    const started=await jobs.start({storyId:story.id,revision:story.revision,media}),completed=await waitFor(store,started.id,'completed');

    assert.deepEqual(completed.carouselItemContainerIds,['child-image','child-video']);
    assert.equal(completed.creationContainerId,'carousel-root');assert.equal(completed.rootPhase,'published');
    assert.deepEqual(calls,[
      {kind:'child',type:'image',saved:[]},
      {kind:'child',type:'video',saved:['child-image']},
      {kind:'status',id:'child-video'},
      {kind:'status',id:'child-video'},
      {kind:'carousel',children:['child-image','child-video'],saved:['child-image','child-video']},
      {kind:'publish',creationId:'carousel-root',phase:'publishing'}
    ]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('video processing timeout is resumable and reuses the saved container',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);let createCalls=0,statusCalls=0,publishCalls=0,ready=false;
    const source={validate:async url=>({type:'video',url}),saveApproved:async()=>{}};
    const client={
      createVideoContainer:async()=>{createCalls++;return{id:'video-container'}},
      getContainerStatus:async()=>{statusCalls++;return{status:ready?'FINISHED':'IN_PROGRESS',errorMessage:''}},
      publishContainer:async()=>{publishCalls++;return{id:'remote-root'}},getPermalink:async()=>''
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:source,wait:async()=>{},containerPollMs:1,containerPollLimit:5,now:()=>new Date(FIXED_TIME),makeId:ids()});
    const started=await jobs.start({storyId:story.id,revision:story.revision,media:[{type:'video',url:VIDEO_URL}]}),partial=await waitFor(store,started.id,'partial');
    assert.equal(partial.code,'THREADS_PROCESSING_TIMEOUT');assert.equal(partial.creationContainerId,'video-container');assert.equal(partial.rootPhase,'processing');
    assert.equal(createCalls,1);assert.equal(statusCalls,5);assert.equal(publishCalls,0);
    ready=true;await jobs.resume(started.id);const completed=await waitFor(store,started.id,'completed');
    assert.equal(completed.rootPhase,'published');assert.equal(createCalls,1);assert.equal(statusCalls,6);assert.equal(publishCalls,1);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('the default video-processing wait stops promptly when the job is aborted',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),controller=new AbortController();
    const jobs=new PublishJobs(store,{client:{getContainerStatus:async()=>({status:'IN_PROGRESS',errorMessage:''})},credentials:credentials(),imageSource:approvedImageSource(),containerPollMs:200,containerPollLimit:2});
    const started=Date.now(),pending=jobs.awaitVideoContainer({token:TOKEN,id:'video-container',signal:controller.signal});
    setTimeout(()=>controller.abort(),10);
    await assert.rejects(pending,error=>error?.name==='AbortError');
    assert(Date.now()-started<150,'abort should clear the pending processing timer');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('video processing ERROR and EXPIRED are definite failures',async()=>{
  for(const terminal of ['ERROR','EXPIRED']){
    const dir=temp();
    try{
      const store=new Store(dir),story=readyStory(store,['Root']);
      const source={validate:async url=>({type:'video',url}),saveApproved:async()=>{}};
      const client={createVideoContainer:async()=>({id:'video-container'}),getContainerStatus:async()=>({status:terminal,errorMessage:'unsafe provider detail'}),publishContainer:async()=>({id:'never'})};
      const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:source,wait:async()=>{},containerPollMs:1,now:()=>new Date(FIXED_TIME),makeId:ids()});
      const started=await jobs.start({storyId:story.id,revision:story.revision,media:[{type:'video',url:VIDEO_URL}]}),failed=await waitFor(store,started.id,'failed');
      assert.equal(failed.code,terminal==='ERROR'?'THREADS_VIDEO_PROCESSING':'THREADS_VIDEO_EXPIRED');assert.doesNotMatch(failed.error,/unsafe provider detail/);
    }finally{fs.rmSync(dir,{recursive:true,force:true})}
  }
});

test('an uncertain root publish preserves the container ID and blocks blind retry',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);
    const client={
      createImageContainer:async()=>({id:'container-uncertain'}),
      publishContainer:async()=>{throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})},
      publishTextReply:async()=>({id:'never'}),getPermalink:async()=>''
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()});
    const started=await jobs.start(publishInput(story)),uncertain=await waitFor(store,started.id,'uncertain');

    assert.equal(uncertain.creationContainerId,'container-uncertain');
    assert.equal(uncertain.posts[0].state,'uncertain');
    await assert.rejects(jobs.resume(started.id),error=>error.code==='THREADS_UNCERTAIN_RETRY');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('a definite media fetch failure keeps an actionable media error',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);
    const client={
      createImageContainer:async()=>{throw new ThreadsApiError('THREADS_MEDIA_FETCH',400)},
      publishContainer:async()=>({id:'never'}),publishTextReply:async()=>({id:'never'}),getPermalink:async()=>''
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()});
    const started=await jobs.start(publishInput(story)),failed=await waitFor(store,started.id,'failed');

    assert.equal(failed.code,'THREADS_MEDIA_FETCH');
    assert.match(failed.error,/media.*Cloudinary/i);
    assert.equal(failed.posts[0].state,'failed');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('rejects draft stale empty invalid duplicate and concurrent publishes before Meta',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),calls=[];
    const client={publishText:async input=>{calls.push(input);return{id:'unexpected'}},getPermalink:async()=>''};
    const jobs=manager(store,client);
    const draft=store.transact(data=>{const value=createStory({raw:'Draft'});data.stories.push(value);return value});
    await assert.rejects(jobs.start(publishInput(draft)),error=>error.code==='THREADS_NOT_READY');
    const valid=readyStory(store,['Ready']);
    await assert.rejects(jobs.start(publishInput(valid,valid.revision-1)),error=>error.code==='CONFLICT');
    const empty=store.transact(data=>{const value=createStory({raw:'Empty'});value.status='ready';data.stories.push(value);return value});
    await assert.rejects(jobs.start(publishInput(empty)),error=>error.code==='THREADS_INVALID_STORY');
    const invalid=store.transact(data=>{const value=createStory({raw:'Invalid'});value.status='ready';value.posts=['x'.repeat(501)];value.versions.at(-1).data.posts=[...value.posts];data.stories.push(value);return value});
    await assert.rejects(jobs.start(publishInput(invalid)),error=>error.code==='THREADS_INVALID_STORY');
    store.transact(data=>{store.story(valid.id,data).publications.push({id:'prior',versionId:valid.versions.at(-1).id})});
    await assert.rejects(jobs.start(publishInput(valid)),error=>error.code==='THREADS_ALREADY_PUBLISHED');
    const another=readyStory(store,['Another']);
    store.transact(data=>data.publishJobs.push({id:'active',storyId:'other',status:'publishing'}));
    await assert.rejects(jobs.start(publishInput(another)),error=>error.code==='THREADS_PUBLISH_BUSY');
    assert.equal(calls.length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('snapshots the ready version and chains every reply to the previous ID',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store),calls=[];
    const client={
      publishText:async input=>{calls.push(structuredClone(input));return{id:`remote-${calls.length}`}},
      getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root'
    };
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    const completed=await waitFor(store,started.id,'completed');
    assert.deepEqual(completed.snapshot,story.versions.at(-1).data);
    assert.deepEqual(calls.map(call=>({text:call.text,replyToId:call.replyToId})),[
      {text:'Root',replyToId:undefined},
      {text:'Reply one',replyToId:'remote-1'},
      {text:'Reply two',replyToId:'remote-2'}
    ]);
    assert(calls.every(call=>call.token===TOKEN));
    assert.doesNotMatch(JSON.stringify(completed),new RegExp(TOKEN));
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('persists each remote ID before the next client call',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store),observed=[];
    const client={
      publishText:async()=>{
        const saved=JSON.parse(fs.readFileSync(store.file,'utf8')).publishJobs[0];
        observed.push(saved.posts.map(post=>post.remoteId||null));
        return{id:`remote-${observed.length}`};
      },
      getPermalink:async()=>''
    };
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    await waitFor(store,started.id,'completed');
    assert.deepEqual(observed,[
      [null,null,null],
      ['remote-1',null,null],
      ['remote-1','remote-2',null]
    ]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('completes with a Threads publication and clears activePublishJob',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Only post']);
    const client={publishText:async()=>({id:'remote-root'}),getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root'};
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    const completed=await waitFor(store,started.id,'completed'),savedStory=store.story(story.id);
    assert.equal(savedStory.activePublishJob,null);
    assert.equal(savedStory.publications.length,1);
    assert.equal(savedStory.publications[0].publishJobId,completed.id);
    assert.deepEqual(savedStory.publications[0].remotePostIds,['remote-root']);
    assert.equal(savedStory.publications[0].url,'https://www.threads.com/@demo_writer/post/root');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('definite rejection after progress becomes partial and resume starts at next post',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store),calls=[];let failed=false;
    const client={
      publishText:async input=>{
        calls.push({text:input.text,replyToId:input.replyToId});
        if(input.text==='Reply one'&&!failed){failed=true;throw new ThreadsApiError('THREADS_REJECTED',400)}
        return{id:`remote-${input.text.replaceAll(' ','-').toLowerCase()}`};
      },
      getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root'
    };
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    const partial=await waitFor(store,started.id,'partial');
    assert.deepEqual(partial.posts.map(post=>post.state),['published','failed','pending']);
    await assert.rejects(jobs.start(publishInput(store.story(story.id))),error=>error.code==='THREADS_RESUME_REQUIRED');
    let newer=store.transact(data=>applyAction(store.story(story.id,data),{revision:store.story(story.id,data).revision,action:'edit-post',index:2,text:'Newer version'}));
    newer=store.transact(data=>applyAction(store.story(story.id,data),{revision:newer.revision,action:'status',status:'ready'}));
    await assert.rejects(jobs.start(publishInput(newer)),error=>error.code==='THREADS_RESUME_REQUIRED');
    await jobs.resume(started.id);
    const completed=await waitFor(store,started.id,'completed');
    assert.deepEqual(completed.posts.map(post=>post.state),['published','published','published']);
    assert.deepEqual(calls.slice(2),[
      {text:'Reply one',replyToId:'remote-root'},
      {text:'Reply two',replyToId:'remote-reply-one'}
    ]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('transport ambiguity becomes uncertain and cannot resume blindly',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root','Ambiguous']);
    const client={
      publishText:async({text})=>{if(text==='Ambiguous')throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});return{id:'remote-root'}},
      getPermalink:async()=>''
    };
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    const uncertain=await waitFor(store,started.id,'uncertain');
    assert.deepEqual(uncertain.posts.map(post=>post.state),['published','uncertain']);
    assert.equal(store.story(story.id).activePublishJob,null);
    await assert.rejects(jobs.resume(started.id),error=>error.code==='THREADS_UNCERTAIN_RETRY');
    await assert.rejects(jobs.start(publishInput(store.story(story.id))),error=>error.code==='THREADS_UNCERTAIN_RETRY');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('explicit reconciliation makes an uncertain post resumable without blind retry',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root','Ambiguous']);let ambiguous=true;const calls=[];
    const client={
      publishText:async({text})=>{calls.push(text);if(text==='Ambiguous'&&ambiguous){ambiguous=false;throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})}return{id:text==='Root'?'remote-root':'remote-reply'}},
      getPermalink:async()=> 'https://www.threads.com/@demo_writer/post/root'
    };
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    await waitFor(store,started.id,'uncertain');
    const absent=await jobs.reconcile(started.id,{outcome:'absent'});
    assert.equal(absent.status,'partial');assert.equal(absent.posts[1].state,'failed');
    await jobs.resume(started.id);const completed=await waitFor(store,started.id,'completed');
    assert.deepEqual(completed.posts.map(post=>post.remoteId),['remote-root','remote-reply']);assert.deepEqual(calls,['Root','Ambiguous','Ambiguous']);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('confirmed published reconciliation persists the supplied remote ID before completion',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root','Ambiguous']),calls=[],verified=[];
    const client={publishText:async({text})=>{calls.push(text);if(text==='Ambiguous')throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});return{id:'remote-root'}},getPermalink:async({id})=>{verified.push(id);return 'https://www.threads.com/@demo_writer/post/'+id}};
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));await waitFor(store,started.id,'uncertain');
    await assert.rejects(async()=>jobs.reconcile(started.id,{outcome:'published',remoteId:''}),error=>error.code==='THREADS_RECONCILE_INVALID');
    const confirmed=await jobs.reconcile(started.id,{outcome:'published',remoteId:'remote-confirmed'});assert.equal(confirmed.posts[1].state,'published');assert.equal(confirmed.posts[1].remoteId,'remote-confirmed');assert.deepEqual(verified,['remote-confirmed']);
    await jobs.resume(started.id);const completed=await waitFor(store,started.id,'completed');assert.deepEqual(completed.posts.map(post=>post.remoteId),['remote-root','remote-confirmed']);assert.deepEqual(calls,['Root','Ambiguous']);assert.deepEqual(verified,['remote-confirmed','remote-root']);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('permalink lookup failure completes with a warning instead of reposting',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']),calls=[];
    const client={
      publishText:async input=>{calls.push(input);return{id:'remote-root'}},
      getPermalink:async()=>{throw new ThreadsApiError('THREADS_REJECTED',400)}
    };
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    const completed=await waitFor(store,started.id,'completed');
    assert.equal(calls.length,1);
    assert.match(completed.warning,/link/i);
    assert.equal(store.story(story.id).publications[0].url,'');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('restart recovery changes publishing to uncertain, preserves IDs and blocks a fresh start',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root','Reply']);
    store.transact(data=>{
      const target=store.story(story.id,data);target.activePublishJob='job-restart';
      data.publishJobs.push({id:'job-restart',storyId:story.id,versionId:story.versions.at(-1).id,status:'publishing',posts:[{index:0,text:'Root',state:'published',remoteId:'remote-root'},{index:1,text:'Reply',state:'publishing',remoteId:null}],updatedAt:FIXED_TIME});
    });
    const jobs=manager(store,{publishText:async()=>({id:'never'}),getPermalink:async()=>''});
    const recovered=store.publishJob('job-restart');
    assert.equal(recovered.status,'uncertain');
    assert.equal(recovered.posts[0].remoteId,'remote-root');
    assert.equal(recovered.posts[1].state,'uncertain');
    assert.equal(store.story(story.id).activePublishJob,null);
    await assert.rejects(jobs.start(publishInput(store.story(story.id))),error=>error.code==='THREADS_UNCERTAIN_RETRY');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('restart during video processing becomes resumable and reuses the saved container',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);
    store.transact(data=>{
      const target=store.story(story.id,data);target.activePublishJob='job-processing';
      data.publishJobs.push({id:'job-processing',storyId:story.id,versionId:story.versions.at(-1).id,snapshot:structuredClone(story.versions.at(-1).data),rootMedia:[{type:'video',url:VIDEO_URL,altText:''}],rootImageUrl:'',rootAltText:'',rootPhase:'processing',creationContainerId:'video-container',carouselItemContainerIds:[],status:'publishing',target:{username:'demo_writer',userId:'100000000000001'},posts:[{index:0,text:'Root',mediaType:'VIDEO',state:'publishing',remoteId:null,startedAt:FIXED_TIME,publishedAt:null}],createdAt:FIXED_TIME,updatedAt:FIXED_TIME});
    });
    let createCalls=0,publishCalls=0;
    const client={createVideoContainer:async()=>{createCalls++;return{id:'duplicate'}},getContainerStatus:async()=>({status:'FINISHED',errorMessage:''}),publishContainer:async()=>{publishCalls++;return{id:'remote-root'}},getPermalink:async()=>''};
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:approvedImageSource(),wait:async()=>{},containerPollMs:1,now:()=>new Date(FIXED_TIME),makeId:ids()});
    const recovered=store.publishJob('job-processing');
    assert.equal(recovered.status,'partial');assert.equal(recovered.posts[0].state,'failed');assert.equal(recovered.rootPhase,'processing');
    await jobs.resume('job-processing');const completed=await waitFor(store,'job-processing','completed');
    assert.equal(completed.creationContainerId,'video-container');assert.equal(createCalls,0);assert.equal(publishCalls,1);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('shutdown aborts an in-flight Threads request and leaves the job uncertain',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);let observedSignal=null;
    const client={
      createImageContainer:async()=>({id:'container-root'}),
      publishContainer:async({signal})=>new Promise((resolve,reject)=>{observedSignal=signal;signal?.addEventListener('abort',()=>reject(new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})),{once:true})}),
      getPermalink:async()=>''
    };
    const jobs=new PublishJobs(store,{client,credentials:credentials(),imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()}),started=await jobs.start(publishInput(story));
    for(let attempt=0;attempt<50&&!observedSignal;attempt++)await sleep(2);
    assert.equal(observedSignal?.aborted,false);
    jobs.shutdown();
    assert.equal(observedSignal.aborted,true);
    assert.equal(store.publishJob(started.id).status,'uncertain');
    assert.equal(store.story(story.id).activePublishJob,null);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('shutdown after every post is confirmed completes with a permalink warning',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);let permalinkSignal=null;
    const client={publishText:async()=>({id:'remote-root'}),getPermalink:async({signal})=>new Promise((resolve,reject)=>{permalinkSignal=signal;signal.addEventListener('abort',()=>reject(new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})),{once:true})})};
    const jobs=manager(store,client),started=await jobs.start(publishInput(story));
    for(let attempt=0;attempt<50&&!permalinkSignal;attempt++)await sleep(2);
    assert.equal(store.publishJob(started.id).posts[0].state,'published');jobs.shutdown();
    const completed=store.publishJob(started.id),savedStory=store.story(story.id);assert.equal(completed.status,'completed');assert.match(completed.warning,/link/i);assert.equal(savedStory.publications[0].publishJobId,started.id);assert.equal(savedStory.activePublishJob,null);await sleep(10);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('shutdown during credential loading cannot create a publish job afterward',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root']);let resolveCredential,calls=0;
    const pending=new Promise(resolve=>{resolveCredential=resolve});
    const credentials={load:async()=>pending,saveToken:async()=>{}};
    const client={publishText:async()=>{calls++;return{id:'remote-root'}},getPermalink:async()=>''};
    const jobs=new PublishJobs(store,{client:compatibleImageClient(client),credentials,imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()});
    const starting=jobs.start(publishInput(story));await sleep(5);jobs.shutdown();resolveCredential({username:'demo_writer',userId:'100000000000001',token:TOKEN,expiresAt:1800000000});
    await assert.rejects(starting,error=>error.code==='THREADS_PUBLISH_BUSY');assert.equal(store.data.publishJobs.length,0);assert.equal(calls,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('resume refuses a different Threads account than the original target',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root','Reply']);let userId='100000000000001',failed=false,calls=0;
    const credentials={load:async()=>({username:userId==='100000000000001'?'demo_writer':'other_account',userId,token:TOKEN,expiresAt:1800000000}),saveToken:async()=>{}};
    const client={publishText:async({text})=>{calls++;if(text==='Reply'&&!failed){failed=true;throw new ThreadsApiError('THREADS_REJECTED',400)}return{id:'remote-'+calls}},getPermalink:async()=>''};
    const jobs=new PublishJobs(store,{client:compatibleImageClient(client),credentials,imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()}),started=await jobs.start(publishInput(story));await waitFor(store,started.id,'partial');
    userId='different-user-id';await assert.rejects(jobs.resume(started.id),error=>error.code==='THREADS_ACCOUNT_MISMATCH');assert.equal(calls,2);assert.equal(store.publishJob(started.id).status,'partial');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('resume rechecks the global publish lock after credential loading',async()=>{
  const dir=temp();
  try{
    const store=new Store(dir),story=readyStory(store,['Root','Reply']);let resolveCredential,calls=0;
    store.transact(data=>data.publishJobs.push({id:'partial-job',storyId:story.id,versionId:story.versions.at(-1).id,snapshot:structuredClone(story.versions.at(-1).data),rootImageUrl:IMAGE_URL,rootAltText:ALT_TEXT,creationContainerId:'container-root',status:'partial',target:{username:'demo_writer',userId:'100000000000001'},posts:[{index:0,text:'Root',mediaType:'IMAGE',state:'published',remoteId:'remote-root'},{index:1,text:'Reply',mediaType:'TEXT',state:'failed',remoteId:null}],createdAt:FIXED_TIME,updatedAt:FIXED_TIME}));
    const pending=new Promise(resolve=>{resolveCredential=resolve}),credentials={load:async()=>pending,saveToken:async()=>{}};
    const baseClient={publishText:async()=>{calls++;return{id:'never'}},getPermalink:async()=>''};
    const jobs=new PublishJobs(store,{client:compatibleImageClient(baseClient),credentials,imageSource:approvedImageSource(),now:()=>new Date(FIXED_TIME),makeId:ids()});
    const resuming=jobs.resume('partial-job');await sleep(5);store.transact(data=>data.publishJobs.push({id:'other-active',storyId:'other',status:'publishing'}));resolveCredential({username:'demo_writer',userId:'100000000000001',token:TOKEN,expiresAt:1800000000});
    await assert.rejects(resuming,error=>error.code==='THREADS_PUBLISH_BUSY');assert.equal(store.publishJob('partial-job').status,'partial');assert.equal(calls,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
