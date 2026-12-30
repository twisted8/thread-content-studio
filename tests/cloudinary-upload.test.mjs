import test from 'node:test';
import assert from 'node:assert/strict';
import {CloudinaryUploadSigner,cloudinarySignature} from '../lib/cloudinary-upload.mjs';

const MiB=1024*1024;
const services={
  cloudName:'thread-content-studio.cloudinary.cloud-name',
  apiKey:'thread-content-studio.cloudinary.api-key',
  apiSecret:'thread-content-studio.cloudinary.api-secret'
};

function keychain(overrides={}){
  const values=new Map([
    [services.cloudName,'demo-cloud'],
    [services.apiKey,'public-key'],
    [services.apiSecret,'topsecret'],
    ...Object.entries(overrides)
  ]);
  const calls=[];
  return {calls,execute:async args=>{calls.push(args);const service=args[args.indexOf('-s')+1];if(!values.has(service))throw Error('security failed and must not leak topsecret');return values.get(service)}};
}

test('signs sorted Cloudinary parameters with the provider SHA-1 format',()=>{
  assert.equal(cloudinarySignature({timestamp:1700000000,folder:'thread-studio/threads'},'topsecret'),'52f3e0ef9835bbef2345be7706d3eaa379ce5e71');
});

test('returns a narrow signed upload configuration without the API secret',async()=>{
  const fake=keychain(),signer=new CloudinaryUploadSigner({account:'test-user',execute:fake.execute,now:()=>new Date('2023-11-14T22:13:20.000Z')});
  const result=await signer.sign({name:'feature.png',mimeType:'image/png',bytes:8*MiB});
  assert.deepEqual(result,{
    cloudName:'demo-cloud',apiKey:'public-key',timestamp:1700000000,folder:'thread-studio/threads',
    signature:'52f3e0ef9835bbef2345be7706d3eaa379ce5e71',
    uploadUrl:'https://api.cloudinary.com/v1_1/demo-cloud/auto/upload'
  });
  assert.equal(JSON.stringify(result).includes('topsecret'),false);
  assert.deepEqual(fake.calls.map(args=>args[args.indexOf('-s')+1]),[services.cloudName,services.apiKey,services.apiSecret]);
});

test('accepts exact image and video size boundaries',async()=>{
  const signer=new CloudinaryUploadSigner({execute:keychain().execute,now:()=>new Date(1700000000000)});
  await assert.doesNotReject(()=>signer.sign({name:'photo.jpg',mimeType:'image/jpeg',bytes:8*MiB}));
  await assert.doesNotReject(()=>signer.sign({name:'clip.mp4',mimeType:'video/mp4',bytes:1024*MiB}));
  await assert.doesNotReject(()=>signer.sign({name:'clip.mov',mimeType:'video/quicktime',bytes:1024*MiB}));
});

test('rejects oversized, unsupported and forged file metadata before reading credentials',async()=>{
  const fake=keychain(),signer=new CloudinaryUploadSigner({execute:fake.execute});
  const invalid=[
    {name:'photo.png',mimeType:'image/png',bytes:8*MiB+1},
    {name:'clip.mp4',mimeType:'video/mp4',bytes:1024*MiB+1},
    {name:'clip.mp4',mimeType:'image/jpeg',bytes:100},
    {name:'photo.jpg',mimeType:'video/mp4',bytes:100},
    {name:'photo.webp',mimeType:'image/webp',bytes:100},
    {name:'empty.png',mimeType:'image/png',bytes:0}
  ];
  for(const input of invalid)await assert.rejects(()=>signer.sign(input),error=>error.code==='MEDIA_FILE_INVALID'&&error.status===400);
  assert.equal(fake.calls.length,0);
});

test('missing Keychain values return a redacted configuration error',async()=>{
  const fake=keychain([[services.apiSecret,undefined]]),signer=new CloudinaryUploadSigner({execute:async args=>{const service=args[args.indexOf('-s')+1];if(service===services.apiSecret)throw Error('topsecret should never escape');return fake.execute(args)}});
  await assert.rejects(()=>signer.sign({name:'photo.png',mimeType:'image/png',bytes:10}),error=>{
    assert.equal(error.code,'MEDIA_UPLOAD_NOT_CONFIGURED');
    assert.equal(error.status,503);
    assert.equal((error.message+JSON.stringify(error)).includes('topsecret'),false);
    return true;
  });
});
