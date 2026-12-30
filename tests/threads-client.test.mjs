import test from 'node:test';
import assert from 'node:assert/strict';
import {ThreadsClient,ThreadsApiError} from '../lib/threads-client.mjs';

const TOKEN='private-token-value';
const IMAGE_URL='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root.png';
const IMAGE_URL_2='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root-2.png';
const VIDEO_URL='https://res.cloudinary.com/demo-cloud/video/upload/v1/thread-studio/root.mp4';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});

function recordingFetch(responses){
  const calls=[];
  return {calls,fetchImpl:async(url,options={})=>{calls.push({url:new URL(url),options});const next=responses.shift();return typeof next==='function'?next(url,options):next}};
}

test('creates an IMAGE container with image_url text and alt_text',async()=>{
  const fake=recordingFetch([json({id:'container-1'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
  const controller=new AbortController();

  assert.deepEqual(await client.createImageContainer({token:TOKEN,imageUrl:IMAGE_URL,text:'Root caption',altText:'Biểu đồ so sánh',signal:controller.signal}),{id:'container-1'});
  const call=fake.calls[0];
  assert.equal(call.url.origin,'https://graph.threads.net');
  assert.equal(call.url.pathname,'/me/threads');
  assert.equal(call.options.method,'POST');
  assert.equal(call.options.signal,controller.signal);
  assert.equal(call.url.searchParams.get('media_type'),'IMAGE');
  assert.equal(call.url.searchParams.get('image_url'),IMAGE_URL);
  assert.equal(call.url.searchParams.get('text'),'Root caption');
  assert.equal(call.url.searchParams.get('alt_text'),'Biểu đồ so sánh');
  assert.equal(call.url.searchParams.has('auto_publish_text'),false);
});

test('does not place image_url in the root text parameter',async()=>{
  const fake=recordingFetch([json({id:'container-1'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  await client.createImageContainer({token:TOKEN,imageUrl:IMAGE_URL,text:'Caption nguyên bản',altText:''});
  const params=fake.calls[0].url.searchParams;
  assert.equal(params.get('text'),'Caption nguyên bản');
  assert.equal(params.get('text').includes(IMAGE_URL),false);
  assert.equal(params.has('alt_text'),false);
});

test('creates a VIDEO container without copying video_url into the caption',async()=>{
  const fake=recordingFetch([json({id:'video-container'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  assert.deepEqual(await client.createVideoContainer({token:TOKEN,videoUrl:VIDEO_URL,text:'Video gốc'}),{id:'video-container'});
  const params=fake.calls[0].url.searchParams;
  assert.equal(params.get('media_type'),'VIDEO');
  assert.equal(params.get('video_url'),VIDEO_URL);
  assert.equal(params.get('text'),'Video gốc');
  assert.equal(params.get('text').includes(VIDEO_URL),false);
  assert.equal(params.has('alt_text'),false);
});

test('creates typed carousel children in call order and only images receive alt_text',async()=>{
  const fake=recordingFetch([json({id:'child-image'}),json({id:'child-video'}),json({id:'child-image-2'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  assert.deepEqual(await client.createCarouselMediaItem({token:TOKEN,media:{type:'image',url:IMAGE_URL,altText:'Biểu đồ'}}),{id:'child-image'});
  assert.deepEqual(await client.createCarouselMediaItem({token:TOKEN,media:{type:'video',url:VIDEO_URL,altText:'Không gửi'}}),{id:'child-video'});
  assert.deepEqual(await client.createCarouselImageItem({token:TOKEN,imageUrl:IMAGE_URL_2,altText:'Ảnh hai'}),{id:'child-image-2'});

  assert.deepEqual(fake.calls.map(call=>Object.fromEntries([
    ['mediaType',call.url.searchParams.get('media_type')],
    ['imageUrl',call.url.searchParams.get('image_url')],
    ['videoUrl',call.url.searchParams.get('video_url')],
    ['carouselItem',call.url.searchParams.get('is_carousel_item')],
    ['altText',call.url.searchParams.get('alt_text')],
    ['hasText',call.url.searchParams.has('text')]
  ])),[
    {mediaType:'IMAGE',imageUrl:IMAGE_URL,videoUrl:null,carouselItem:'true',altText:'Biểu đồ',hasText:false},
    {mediaType:'VIDEO',imageUrl:null,videoUrl:VIDEO_URL,carouselItem:'true',altText:null,hasText:false},
    {mediaType:'IMAGE',imageUrl:IMAGE_URL_2,videoUrl:null,carouselItem:'true',altText:'Ảnh hai',hasText:false}
  ]);
});

test('creates a CAROUSEL container with exact ordered child ids and root caption',async()=>{
  const fake=recordingFetch([json({id:'carousel-root'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  assert.deepEqual(await client.createCarouselContainer({token:TOKEN,children:['child-image','child-video','child-image-2'],text:'Caption gốc'}),{id:'carousel-root'});
  const params=fake.calls[0].url.searchParams;
  assert.equal(params.get('media_type'),'CAROUSEL');
  assert.equal(params.get('children'),'child-image,child-video,child-image-2');
  assert.equal(params.get('text'),'Caption gốc');
});

test('reads supported container processing statuses and error messages',async()=>{
  const fake=recordingFetch([
    json({status:'IN_PROGRESS'}),
    json({status:'FINISHED'}),
    json({status:'ERROR',error_message:'Video codec is unsupported'}),
    json({status:'EXPIRED'})
  ]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  assert.deepEqual(await client.getContainerStatus({token:TOKEN,id:'container-1'}),{status:'IN_PROGRESS',errorMessage:''});
  assert.deepEqual(await client.getContainerStatus({token:TOKEN,id:'container-1'}),{status:'FINISHED',errorMessage:''});
  assert.deepEqual(await client.getContainerStatus({token:TOKEN,id:'container-1'}),{status:'ERROR',errorMessage:'Video codec is unsupported'});
  assert.deepEqual(await client.getContainerStatus({token:TOKEN,id:'container-1'}),{status:'EXPIRED',errorMessage:''});
  assert.equal(fake.calls[0].url.searchParams.get('fields'),'status,error_message');
  assert.equal(fake.calls[0].url.searchParams.get('access_token'),TOKEN);
});

test('treats malformed or unknown container status as uncertain without leaking token',async()=>{
  for(const response of [json({}),json({status:'READY'}),json({status:TOKEN})]){
    const client=new ThreadsClient({fetchImpl:recordingFetch([response]).fetchImpl});
    await assert.rejects(client.getContainerStatus({token:TOKEN,id:'container-1'}),error=>{
      assert.equal(error.code,'THREADS_UNCERTAIN');
      assert.equal(error.uncertain,true);
      assert.doesNotMatch(error.message,new RegExp(TOKEN));
      assert.doesNotMatch(JSON.stringify(error),new RegExp(TOKEN));
      return true;
    });
  }
});

test('publishes the returned creation container separately',async()=>{
  const fake=recordingFetch([json({id:'root-1'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  assert.deepEqual(await client.publishContainer({token:TOKEN,creationId:'container-1'}),{id:'root-1'});
  assert.equal(fake.calls[0].url.pathname,'/me/threads_publish');
  assert.equal(fake.calls[0].options.method,'POST');
  assert.equal(fake.calls[0].url.searchParams.get('creation_id'),'container-1');
  assert.equal(fake.calls[0].url.searchParams.get('access_token'),TOKEN);
});

test('publishes a TEXT reply with auto_publish_text and reply_to_id',async()=>{
  const fake=recordingFetch([json({id:'reply-2'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  assert.deepEqual(await client.publishTextReply({token:TOKEN,text:'Reply',replyToId:'root-1'}),{id:'reply-2'});
  assert.equal(fake.calls[0].url.searchParams.get('media_type'),'TEXT');
  assert.equal(fake.calls[0].url.searchParams.get('auto_publish_text'),'true');
  assert.equal(fake.calls[0].url.searchParams.get('reply_to_id'),'root-1');
});

test('publishes root text with auto_publish_text on graph.threads.net',async()=>{
  const fake=recordingFetch([json({id:'root-1'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
  const controller=new AbortController();
  assert.deepEqual(await client.publishText({token:TOKEN,text:'Xin chào Threads',signal:controller.signal}),{id:'root-1'});
  const call=fake.calls[0];
  assert.equal(call.url.origin,'https://graph.threads.net');
  assert.equal(call.url.pathname,'/me/threads');
  assert.equal(call.options.method,'POST');
  assert.equal(call.options.signal,controller.signal);
  assert.equal(call.url.searchParams.get('media_type'),'TEXT');
  assert.equal(call.url.searchParams.get('text'),'Xin chào Threads');
  assert.equal(call.url.searchParams.get('auto_publish_text'),'true');
  assert.equal(call.url.searchParams.get('access_token'),TOKEN);
  assert.equal(call.url.searchParams.has('reply_to_id'),false);
});

test('publishes a reply with reply_to_id from the previous remote ID',async()=>{
  const fake=recordingFetch([json({id:'reply-2'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
  assert.deepEqual(await client.publishText({token:TOKEN,text:'Phần tiếp theo',replyToId:'root-1'}),{id:'reply-2'});
  assert.equal(fake.calls[0].url.searchParams.get('reply_to_id'),'root-1');
});

test('reads the root permalink',async()=>{
  const fake=recordingFetch([json({id:'root-1',permalink:'https://www.threads.com/@demo_writer/post/abc'})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
  const value=await client.getPermalink({token:TOKEN,id:'root-1'});
  assert.equal(value,'https://www.threads.com/@demo_writer/post/abc');
  assert.equal(fake.calls[0].url.pathname,'/root-1');
  assert.equal(fake.calls[0].url.searchParams.get('fields'),'id,permalink');
  assert.equal(fake.calls[0].options.method,'GET');
});

test('refreshes a long-lived token with th_refresh_token',async()=>{
  const fake=recordingFetch([json({access_token:'replacement-token',token_type:'bearer',expires_in:5184000})]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
  assert.deepEqual(await client.refreshToken({token:TOKEN}),{token:'replacement-token',expiresIn:5184000});
  assert.equal(fake.calls[0].url.pathname,'/refresh_access_token');
  assert.equal(fake.calls[0].url.searchParams.get('grant_type'),'th_refresh_token');
  assert.equal(fake.calls[0].url.searchParams.get('access_token'),TOKEN);
});

test('maps Graph auth, permission, rate limit and content rejections',async()=>{
  const cases=[
    [190,'THREADS_AUTH'],
    [200,'THREADS_PERMISSION'],
    [613,'THREADS_RATE_LIMIT'],
    [100,'THREADS_REJECTED']
  ];
  for(const [metaCode,localCode] of cases){
    const fake=recordingFetch([json({error:{message:'Meta detail',type:'OAuthException',code:metaCode,error_subcode:7}},400)]);
    const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
    await assert.rejects(client.publishText({token:TOKEN,text:'Test'}),error=>{
      assert(error instanceof ThreadsApiError);
      assert.equal(error.code,localCode);
      assert.equal(error.status,400);
      assert.equal(error.uncertain,false);
      return true;
    });
  }
});

test('maps Meta media download failures to an actionable local error',async()=>{
  const fake=recordingFetch([json({error:{message:'Media download has failed',code:1,error_subcode:2207052}},400)]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});

  await assert.rejects(client.createImageContainer({token:TOKEN,imageUrl:IMAGE_URL,text:'Root',altText:'Ảnh'}),error=>{
    assert(error instanceof ThreadsApiError);
    assert.equal(error.code,'THREADS_MEDIA_FETCH');
    assert.match(error.message,/media.*Cloudinary/i);
    assert.equal(error.uncertain,false);
    return true;
  });
});

test('maps Meta video fetch failures to the same actionable media error',async()=>{
  const fake=recordingFetch([json({error:{message:'Failed to fetch video from the supplied URL',code:1,error_subcode:2207052}},400)]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
  await assert.rejects(client.createVideoContainer({token:TOKEN,videoUrl:VIDEO_URL,text:'Root'}),error=>error.code==='THREADS_MEDIA_FETCH'&&error.uncertain===false);
});

test('marks thrown transport and unreadable responses uncertain',async()=>{
  const transport=new ThreadsClient({fetchImpl:async()=>{throw new Error('socket closed')}});
  await assert.rejects(transport.publishText({token:TOKEN,text:'Test'}),error=>error.code==='THREADS_UNCERTAIN'&&error.uncertain===true);
  const unreadable=new ThreadsClient({fetchImpl:async()=>({ok:true,status:200,json:async()=>{throw new Error('bad json')}})});
  await assert.rejects(unreadable.publishText({token:TOKEN,text:'Test'}),error=>error.code==='THREADS_UNCERTAIN'&&error.uncertain===true);
  const gateway=new ThreadsClient({fetchImpl:async()=>json({message:'Bad gateway'},502)});
  await assert.rejects(gateway.publishText({token:TOKEN,text:'Test'}),error=>error.code==='THREADS_UNCERTAIN'&&error.uncertain===true);
  const transient=new ThreadsClient({fetchImpl:async()=>json({error:{message:'Temporary Meta failure',code:2,is_transient:true}},500)});
  await assert.rejects(transient.publishText({token:TOKEN,text:'Test'}),error=>error.code==='THREADS_UNCERTAIN'&&error.uncertain===true);
});

test('never includes the token in errors or serialized results',async()=>{
  const fake=recordingFetch([json({error:{message:'Rejected '+TOKEN,code:190}},400)]);
  const client=new ThreadsClient({fetchImpl:fake.fetchImpl});
  await assert.rejects(client.publishText({token:TOKEN,text:'Test'}),error=>{
    assert.doesNotMatch(error.message,new RegExp(TOKEN));
    assert.doesNotMatch(JSON.stringify(error),new RegExp(TOKEN));
    assert.doesNotMatch(JSON.stringify(error.details||{}),new RegExp(TOKEN));
    return true;
  });
});
