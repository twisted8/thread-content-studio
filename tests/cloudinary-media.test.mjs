import test from 'node:test';
import assert from 'node:assert/strict';
import {CloudinaryMediaSource} from '../lib/cloudinary-media.mjs';

const ACCOUNT='test-user',CLOUD='demo-cloud';
const IMAGE='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/threads/root.png';
const VIDEO='https://res.cloudinary.com/demo-cloud/video/upload/v1/thread-studio/threads/root.mp4';
const SERVICES={cloudName:'thread-content-studio.cloudinary.cloud-name',lastUrl:'thread-content-studio.cloudinary.last-url',lastUrls:'thread-content-studio.cloudinary.last-urls'};
const response=(type,status=200)=>new Response(null,{status,headers:{'content-type':type}});

function keychain(initial={},failWriteOnce=''){
  const state=new Map(Object.entries(initial)),calls=[];let failed=false;
  return {state,calls,execute:async args=>{
    calls.push([...args]);const command=args[0],service=args[args.indexOf('-s')+1];
    if(command==='find-generic-password'){
      if(!state.has(service))throw Object.assign(Error('private missing value'),{code:44});
      return state.get(service)+'\n';
    }
    if(command==='add-generic-password'){
      if(service===failWriteOnce&&!failed){failed=true;throw Error('private write failure')}
      state.set(service,args[args.indexOf('-w')+1]);return '';
    }
    if(command==='delete-generic-password'){state.delete(service);return ''}
    throw Error('unexpected security command');
  }};
}

test('reads an ordered mixed approved-media pointer',async()=>{
  const fake=keychain({[SERVICES.cloudName]:CLOUD,[SERVICES.lastUrls]:JSON.stringify([IMAGE,VIDEO])});
  const source=new CloudinaryMediaSource({account:ACCOUNT,execute:fake.execute,fetchImpl:async url=>response(String(url).includes('/video/')?'video/mp4':'image/png')});
  assert.deepEqual(await source.currentAll(),[
    {type:'image',url:IMAGE,cloudName:CLOUD,contentType:'image/png'},
    {type:'video',url:VIDEO,cloudName:CLOUD,contentType:'video/mp4'}
  ]);
});

test('falls back to the legacy single approved URL',async()=>{
  const fake=keychain({[SERVICES.cloudName]:CLOUD,[SERVICES.lastUrl]:IMAGE});
  const source=new CloudinaryMediaSource({account:ACCOUNT,execute:fake.execute,fetchImpl:async()=>response('image/png')});
  assert.deepEqual(await source.currentAll(),[{type:'image',url:IMAGE,cloudName:CLOUD,contentType:'image/png'}]);
});

test('rejects delivery resource and content-type mismatches before publishing',async()=>{
  const imageAsVideo=new CloudinaryMediaSource({execute:keychain().execute,fetchImpl:async()=>response('video/mp4')});
  const videoAsImage=new CloudinaryMediaSource({execute:keychain().execute,fetchImpl:async()=>response('image/png')});
  await assert.rejects(()=>imageAsVideo.validate(IMAGE,CLOUD),error=>error.code==='IMAGE_URL_INVALID');
  await assert.rejects(()=>videoAsImage.validate(VIDEO,CLOUD),error=>error.code==='IMAGE_URL_INVALID');
});

test('rejects malformed, redirected, unavailable and non-media resources safely',async()=>{
  const never=new CloudinaryMediaSource({execute:keychain().execute,fetchImpl:async()=>{throw Error('private network')}});
  await assert.rejects(()=>never.validate('https://res.cloudinary.com/demo-cloud/raw/upload/a.bin',CLOUD),error=>error.code==='IMAGE_URL_INVALID');
  await assert.rejects(()=>never.validate('https://user:pass@res.cloudinary.com/demo-cloud/image/upload/a.png',CLOUD),error=>error.code==='IMAGE_URL_INVALID');
  await assert.rejects(()=>never.validate(IMAGE,CLOUD),error=>error.code==='IMAGE_UNAVAILABLE'&&!error.message.includes('private'));
  const redirect=new CloudinaryMediaSource({execute:keychain().execute,fetchImpl:async()=>response('text/plain',302)});
  await assert.rejects(()=>redirect.validate(IMAGE,CLOUD),error=>error.code==='IMAGE_UNAVAILABLE');
  const html=new CloudinaryMediaSource({execute:keychain().execute,fetchImpl:async()=>response('text/html')});
  await assert.rejects(()=>html.validate(IMAGE,CLOUD),error=>error.code==='IMAGE_UNAVAILABLE');
});

test('uses a one-byte GET only when HEAD is unsupported for video',async()=>{
  const calls=[],source=new CloudinaryMediaSource({execute:keychain().execute,fetchImpl:async(url,options)=>{calls.push(options);return options.method==='HEAD'?response('text/plain',405):response('video/mp4',206)}});
  assert.equal((await source.validate(VIDEO,CLOUD)).type,'video');
  assert.deepEqual(calls,[{method:'HEAD',redirect:'manual'},{method:'GET',redirect:'manual',headers:{Range:'bytes=0-0'}}]);
});

test('rejects empty and oversized approved-media lists',async()=>{
  for(const urls of [[],Array.from({length:21},()=>IMAGE)]){
    const fake=keychain({[SERVICES.cloudName]:CLOUD,[SERVICES.lastUrls]:JSON.stringify(urls)}),source=new CloudinaryMediaSource({execute:fake.execute,fetchImpl:async()=>response('image/png')});
    await assert.rejects(()=>source.currentAll(),error=>error.code==='IMAGE_NOT_CONFIGURED');
  }
});

test('saves the ordered pointer and legacy first URL',async()=>{
  const fake=keychain({[SERVICES.lastUrls]:'["old"]',[SERVICES.lastUrl]:'old'}),source=new CloudinaryMediaSource({account:ACCOUNT,execute:fake.execute});
  await source.saveApproved([{url:VIDEO},{url:IMAGE}]);
  assert.equal(fake.state.get(SERVICES.lastUrls),JSON.stringify([VIDEO,IMAGE]));
  assert.equal(fake.state.get(SERVICES.lastUrl),VIDEO);
});

test('restores both prior pointers when the second Keychain write fails',async()=>{
  const oldUrls=JSON.stringify([IMAGE]),fake=keychain({[SERVICES.lastUrls]:oldUrls,[SERVICES.lastUrl]:IMAGE},SERVICES.lastUrl),source=new CloudinaryMediaSource({account:ACCOUNT,execute:fake.execute});
  await assert.rejects(()=>source.saveApproved([{url:VIDEO}]),error=>error.code==='MEDIA_POINTER_WRITE_FAILED'&&!error.message.includes('private'));
  assert.equal(fake.state.get(SERVICES.lastUrls),oldUrls);
  assert.equal(fake.state.get(SERVICES.lastUrl),IMAGE);
});

test('does not write when the existing pointer cannot be read safely',async()=>{
  const calls=[],source=new CloudinaryMediaSource({account:ACCOUNT,execute:async args=>{
    calls.push([...args]);
    if(args[0]==='find-generic-password')throw Object.assign(Error('private keychain outage'),{code:1});
    throw Error('must not write');
  }});
  await assert.rejects(()=>source.saveApproved([{url:VIDEO}]),error=>error.code==='MEDIA_POINTER_READ_FAILED'&&!error.message.includes('private'));
  assert.equal(calls.some(args=>args[0]==='add-generic-password'||args[0]==='delete-generic-password'),false);
});

test('reports uncertain pointer state when rollback itself fails',async()=>{
  const state=new Map([[SERVICES.lastUrls,JSON.stringify([IMAGE])],[SERVICES.lastUrl,IMAGE]]);let writes=0;
  const source=new CloudinaryMediaSource({account:ACCOUNT,execute:async args=>{
    const command=args[0],service=args[args.indexOf('-s')+1];
    if(command==='find-generic-password')return state.get(service)+'\n';
    if(command==='add-generic-password'){
      writes++;
      if(writes>=2)throw Error('private write or rollback failure');
      state.set(service,args[args.indexOf('-w')+1]);return '';
    }
    throw Error('unexpected security command');
  }});
  await assert.rejects(()=>source.saveApproved([{url:VIDEO}]),error=>error.code==='MEDIA_POINTER_ROLLBACK_FAILED'&&!error.message.includes('private')&&!/cũ vẫn được giữ/i.test(error.message));
});
