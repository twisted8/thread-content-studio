import test from 'node:test';
import assert from 'node:assert/strict';
import { CloudinaryImageSource } from '../lib/cloudinary-image.mjs';

const ACCOUNT='test-user';
const CLOUD='demo-cloud';
const URL='https://res.cloudinary.com/demo-cloud/image/upload/v1790917564/thread-studio/threads/koc-gmv-1790917562.png';
const SERVICES={
  cloudName:'thread-content-studio.cloudinary.cloud-name',
  lastUrl:'thread-content-studio.cloudinary.last-url'
};

function keychain(values={}){
  const calls=[];
  return {
    calls,
    execute:async args=>{
      calls.push([...args]);
      assert.deepEqual(args.slice(0,2),['find-generic-password','-w']);
      assert.equal(args[args.indexOf('-a')+1],ACCOUNT);
      const service=args[args.indexOf('-s')+1];
      if(!Object.hasOwn(values,service))throw new Error('private keychain output');
      return values[service]+'\n';
    }
  };
}

const imageResponse=(status=200,type='image/png',extra={})=>new Response(null,{status,headers:{'content-type':type,...extra}});

test('reads the exact Cloudinary Keychain services for the current macOS account',async()=>{
  const fake=keychain({[SERVICES.cloudName]:CLOUD,[SERVICES.lastUrl]:URL});
  const source=new CloudinaryImageSource({account:ACCOUNT,execute:fake.execute,fetchImpl:async()=>imageResponse()});

  assert.deepEqual(await source.current(),{type:'image',url:URL,cloudName:CLOUD,contentType:'image/png'});
  assert.deepEqual(fake.calls,[
    ['find-generic-password','-w','-s',SERVICES.cloudName,'-a',ACCOUNT],
    ['find-generic-password','-w','-s',SERVICES.lastUrl,'-a',ACCOUNT]
  ]);
});

test('returns a valid public image from the configured cloud',async()=>{
  const calls=[];
  const source=new CloudinaryImageSource({account:ACCOUNT,execute:keychain().execute,fetchImpl:async(url,options)=>{calls.push({url:String(url),options});return imageResponse(200,'image/webp')}});

  assert.deepEqual(await source.validate(URL,CLOUD),{type:'image',url:URL,cloudName:CLOUD,contentType:'image/webp'});
  assert.deepEqual(calls,[{url:URL,options:{method:'HEAD',redirect:'manual'}}]);
});

test('rejects missing malformed HTTP wrong-host and wrong-cloud URLs',async()=>{
  const source=new CloudinaryImageSource({account:ACCOUNT,execute:keychain().execute,fetchImpl:async()=>{throw new Error('fetch must not run')}});
  const values=['','not a url','http://res.cloudinary.com/demo-cloud/image/upload/a.png','https://example.com/demo-cloud/a.png','https://res.cloudinary.com/another/image/upload/a.png'];

  for(const value of values)await assert.rejects(source.validate(value,CLOUD),error=>error.code==='IMAGE_URL_INVALID'&&(!value||!error.message.includes(value)));
});

test('rejects redirects outside the configured Cloudinary account',async()=>{
  const source=new CloudinaryImageSource({account:ACCOUNT,execute:keychain().execute,fetchImpl:async()=>imageResponse(302,'text/plain',{location:'https://evil.example/image.png'})});

  await assert.rejects(source.validate(URL,CLOUD),error=>error.code==='IMAGE_UNAVAILABLE');
});

test('rejects unreachable and non-image responses',async()=>{
  const offline=new CloudinaryImageSource({account:ACCOUNT,execute:keychain().execute,fetchImpl:async()=>{throw new Error('private network details')}});
  const html=new CloudinaryImageSource({account:ACCOUNT,execute:keychain().execute,fetchImpl:async()=>imageResponse(200,'text/html')});

  await assert.rejects(offline.validate(URL,CLOUD),error=>error.code==='IMAGE_UNAVAILABLE'&&!error.message.includes('private network'));
  await assert.rejects(html.validate(URL,CLOUD),error=>error.code==='IMAGE_UNAVAILABLE');
});

test('falls back to a minimal GET only when HEAD is unsupported',async()=>{
  const calls=[];
  const source=new CloudinaryImageSource({account:ACCOUNT,execute:keychain().execute,fetchImpl:async(url,options)=>{
    calls.push({url:String(url),options});
    return options.method==='HEAD'?imageResponse(405,'text/plain'):imageResponse(206,'image/png');
  }});

  assert.equal((await source.validate(URL,CLOUD)).contentType,'image/png');
  assert.deepEqual(calls,[
    {url:URL,options:{method:'HEAD',redirect:'manual'}},
    {url:URL,options:{method:'GET',redirect:'manual',headers:{Range:'bytes=0-0'}}}
  ]);
});

test('never returns or logs Cloudinary API credentials',async()=>{
  const secret='cloudinary-secret-must-not-leak';
  const fake=keychain({[SERVICES.cloudName]:CLOUD,[SERVICES.lastUrl]:URL,'thread-content-studio.cloudinary.api-secret':secret});
  const source=new CloudinaryImageSource({account:ACCOUNT,execute:fake.execute,fetchImpl:async()=>imageResponse()});

  const result=await source.current();
  assert.doesNotMatch(JSON.stringify(result),new RegExp(secret));
  assert.deepEqual(fake.calls.map(args=>args[args.indexOf('-s')+1]),[SERVICES.cloudName,SERVICES.lastUrl]);
});

test('missing Keychain pointer returns a safe configuration error',async()=>{
  const source=new CloudinaryImageSource({account:ACCOUNT,execute:async()=>{throw new Error('private keychain path')}});

  await assert.rejects(source.current(),error=>error.code==='IMAGE_NOT_CONFIGURED'&&!error.message.includes('private keychain'));
});
