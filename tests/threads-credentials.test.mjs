import test from 'node:test';
import assert from 'node:assert/strict';
import { ThreadsCredentials, ensureFreshCredential } from '../lib/threads-credentials.mjs';

const ACCOUNT='demo_writer';
const SERVICES={
  token:'thread-content-studio.threads-token',
  userId:'thread-content-studio.threads-user-id',
  expiresAt:'thread-content-studio.threads-token-expires-at'
};

function memorySecurity(values={}){
  const items=new Map(Object.entries(values));
  const calls=[];
  return {
    calls,
    items,
    execute:async args=>{
      calls.push([...args]);
      const service=args[args.indexOf('-s')+1];
      const account=args[args.indexOf('-a')+1];
      assert.equal(account,ACCOUNT);
      if(args[0]==='find-generic-password'){
        if(!items.has(service))throw new Error('Keychain item missing');
        return items.get(service)+'\n';
      }
      if(args[0]==='add-generic-password'){
        const value=args[args.indexOf('-w')+1];
        items.set(service,value);
        return '';
      }
      throw new Error('Unexpected security command');
    }
  };
}

test('loads the three exact Keychain services without exposing command output',async()=>{
  const token='token-private-value';
  const fake=memorySecurity({
    [SERVICES.token]:token,
    [SERVICES.userId]:'100000000000001',
    [SERVICES.expiresAt]:'1796098642'
  });
  const credentials=new ThreadsCredentials({account:ACCOUNT,execute:fake.execute});

  assert.deepEqual(await credentials.load(),{
    username:ACCOUNT,
    userId:'100000000000001',
    token,
    expiresAt:1796098642
  });
  assert.deepEqual(fake.calls,[
    ['find-generic-password','-w','-s',SERVICES.token,'-a',ACCOUNT],
    ['find-generic-password','-w','-s',SERVICES.userId,'-a',ACCOUNT],
    ['find-generic-password','-w','-s',SERVICES.expiresAt,'-a',ACCOUNT]
  ]);
});

test('missing token returns THREADS_NOT_CONNECTED',async()=>{
  const leaked='token-that-must-not-leak';
  const credentials=new ThreadsCredentials({account:ACCOUNT,execute:async()=>{throw new Error('missing '+leaked)}});

  await assert.rejects(credentials.load(),error=>{
    assert.equal(error.code,'THREADS_NOT_CONNECTED');
    assert.equal(error.status,503);
    assert.doesNotMatch(error.message,new RegExp(leaked));
    return true;
  });
});

test('refreshes inside 30 days and writes token before expiry',async()=>{
  const now=Date.parse('2026-11-10T00:00:00Z');
  const oldToken='old-private-token';
  const newToken='new-private-token';
  const fake=memorySecurity({
    [SERVICES.token]:oldToken,
    [SERVICES.userId]:'100000000000001',
    [SERVICES.expiresAt]:String(Math.floor(now/1000)+86400)
  });
  const credentials=new ThreadsCredentials({account:ACCOUNT,execute:fake.execute});
  const client={refreshToken:async({token})=>{
    assert.equal(token,oldToken);
    return {token:newToken,expiresIn:5184000};
  }};

  const result=await ensureFreshCredential({credentials,client,now:()=>now});

  assert.equal(result.credential.token,newToken);
  assert.equal(result.credential.expiresAt,Math.floor(now/1000)+5184000);
  assert.deepEqual(result.status,{
    connected:true,
    username:ACCOUNT,
    userId:'100000000000001',
    expiresAt:Math.floor(now/1000)+5184000,
    refreshed:true,
    warning:''
  });
  const writes=fake.calls.filter(args=>args[0]==='add-generic-password');
  assert.equal(writes.length,2);
  assert.equal(writes[0][writes[0].indexOf('-s')+1],SERVICES.token);
  assert.equal(writes[0][writes[0].indexOf('-w')+1],newToken);
  assert.equal(writes[1][writes[1].indexOf('-s')+1],SERVICES.expiresAt);
});

test('refresh failure keeps old credential and returns a redacted warning',async()=>{
  const now=Date.parse('2026-11-10T00:00:00Z');
  const oldToken='old-token-never-public';
  const fake=memorySecurity({
    [SERVICES.token]:oldToken,
    [SERVICES.userId]:'100000000000001',
    [SERVICES.expiresAt]:String(Math.floor(now/1000)+86400)
  });
  const credentials=new ThreadsCredentials({account:ACCOUNT,execute:fake.execute});
  const client={refreshToken:async()=>{throw new Error('Meta rejected '+oldToken)}};

  const result=await ensureFreshCredential({credentials,client,now:()=>now});

  assert.equal(result.credential.token,oldToken);
  assert.equal(result.status.connected,true);
  assert.equal(result.status.refreshed,false);
  assert.match(result.status.warning,/không tự làm mới/i);
  assert.doesNotMatch(JSON.stringify(result.status),new RegExp(oldToken));
  assert.equal(fake.calls.filter(args=>args[0]==='add-generic-password').length,0);
});

test('failed expiry write rolls the Keychain token back to the original pair',async()=>{
  const now=Date.parse('2026-11-10T00:00:00Z'),oldToken='old-rollback-token',newToken='new-rollback-token',oldExpiry=Math.floor(now/1000)+86400,newExpiry=Math.floor(now/1000)+5184000;
  const fake=memorySecurity({[SERVICES.token]:oldToken,[SERVICES.userId]:'100000000000001',[SERVICES.expiresAt]:String(oldExpiry)});let failed=false;
  const execute=async args=>{
    const service=args[args.indexOf('-s')+1],value=args[args.indexOf('-w')+1];
    if(args[0]==='add-generic-password'&&service===SERVICES.expiresAt&&value===String(newExpiry)&&!failed){failed=true;throw new Error('simulated expiry write failure')}
    return fake.execute(args);
  };
  const credentials=new ThreadsCredentials({account:ACCOUNT,execute});
  await assert.rejects(ensureFreshCredential({credentials,client:{refreshToken:async()=>({token:newToken,expiresIn:5184000})},now:()=>now}),error=>error.code==='THREADS_KEYCHAIN_WRITE');
  assert.equal(fake.items.get(SERVICES.token),oldToken);
  assert.equal(fake.items.get(SERVICES.expiresAt),String(oldExpiry));
});

test('rollback failure reports that Keychain needs manual reconciliation',async()=>{
  const now=Date.parse('2026-11-10T00:00:00Z'),oldToken='old-token',newToken='new-token',oldExpiry=Math.floor(now/1000)+86400,newExpiry=Math.floor(now/1000)+5184000;let writes=0;
  const fake=memorySecurity({[SERVICES.token]:oldToken,[SERVICES.userId]:'100000000000001',[SERVICES.expiresAt]:String(oldExpiry)});
  const execute=async args=>{
    if(args[0]==='add-generic-password'){
      writes++;const service=args[args.indexOf('-s')+1],value=args[args.indexOf('-w')+1];
      if(service===SERVICES.expiresAt&&value===String(newExpiry))throw new Error('expiry write failed');
      if(writes>2&&service===SERVICES.token&&value===oldToken)throw new Error('rollback failed');
    }
    return fake.execute(args);
  };
  const credentials=new ThreadsCredentials({account:ACCOUNT,execute});
  await assert.rejects(ensureFreshCredential({credentials,client:{refreshToken:async()=>({token:newToken,expiresIn:5184000})},now:()=>now}),error=>error.code==='THREADS_KEYCHAIN_RECONCILE');
});
