import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../lib/store.mjs';
import {Jobs} from '../lib/jobs.mjs';
import {createStory} from '../lib/domain.mjs';
import {initialStyleProfile,updateStyleProfile,profileForJob,copyWarnings,acceptStyleSuggestion} from '../lib/style-profile.mjs';
import {anglePrompt,writingPrompt,styleSuggestionPrompt} from '../lib/ai.mjs';
import {makeServer} from '../server.mjs';

const dir=()=>fs.mkdtempSync(path.join(os.tmpdir(),'thread-style-test-'));
const approved=()=>['Bài mẫu A','Bài mẫu B'].map(title=>({id:title,title,deletedAt:null}));
async function done(store,id){for(let i=0;i<100;i++){const job=store.job(id);if(job.status!=='running')return job;await new Promise(r=>setTimeout(r,10))}throw Error('Timed out')}

test('profile starts empty for every installation, is editable with revision checks and opt-out',()=>{
  const p=initialStyleProfile(approved());assert.equal(p.enabled,false);assert.deepEqual(p.sourceStoryIds,[]);assert.deepEqual(p.principles,[]);assert.deepEqual(p.hypotheses,[]);
  const changed=updateStyleProfile(p,{revision:p.revision,enabled:true,principles:['Giữ cách nghĩ, không copy câu chữ.'],avoid:['Không bịa.'],hypotheses:['Cần thêm dữ liệu.']});
  assert.equal(changed.revision,p.revision+1);assert.equal(profileForJob(changed,{useStyleProfile:false}),null);assert.equal(profileForJob(changed,{useStyleProfile:true}).revision,2);
  assert.throws(()=>updateStyleProfile(changed,{revision:1,enabled:false,principles:[],avoid:[],hypotheses:[]}),e=>e.code==='CONFLICT');
  assert.throws(()=>updateStyleProfile(changed,{revision:2,enabled:true,principles:[],avoid:[],hypotheses:[]}));
  assert.ok(writingPrompt({brief:{preferredCount:'auto',reference:'Giọng riêng'},angle:'Một góc',takeaway:'Một ý',flowNote:''},'',changed).includes('Giữ cách nghĩ, không copy câu chữ'));
  assert.ok(anglePrompt({brief:{raw:'Một ý'}},changed).includes('GIỌNG VIẾT ĐÃ ĐƯỢC DUYỆT'));
  assert.ok(!anglePrompt({brief:{raw:'Một ý'}},null).includes('GIỌNG VIẾT ĐÃ ĐƯỢC DUYỆT'));
});

test('exact long overlap warns against approved story but does not warn on short motif',()=>{
  const sentence='Khách đang vướng ở đâu mà chưa mua và việc mình định làm có giải quyết đúng chỗ đó không';
  const old={id:'old',title:'Bài cũ',status:'ready',deletedAt:null,posts:[sentence],publications:[]};
  assert.equal(copyWarnings('Có thể thử: '+sentence+'.',[old],'new').length,1);
  assert.equal(copyWarnings('Khách đang vướng ở đâu?',[old],'new').length,0);
  assert.equal(copyWarnings(sentence,[old],'old').length,0);
});

test('legacy log migration adds profile without changing existing stories and persists revisions',()=>{
  const folder=dir();try{const file=path.join(folder,'production-log.json');const stories=approved().map(({title})=>createStory({title,raw:'Nguyên liệu gốc'}));fs.writeFileSync(file,JSON.stringify({schema:1,stories,jobs:[],strategies:[],createdAt:'2026-09-01T00:00:00.000Z'}));
    const before=JSON.parse(fs.readFileSync(file)).stories;const store=new Store(folder);assert.deepEqual(store.data.stories,before);assert.equal(store.data.styleProfile.enabled,false);assert.ok(fs.existsSync(file+'.bak'));
    store.transact(d=>{d.styleProfileVersions.push(structuredClone(d.styleProfile));d.styleProfile=updateStyleProfile(d.styleProfile,{revision:1,enabled:false,principles:d.styleProfile.principles,avoid:d.styleProfile.avoid,hypotheses:d.styleProfile.hypotheses})});
    const reopened=new Store(folder);assert.equal(reopened.data.styleProfile.enabled,false);assert.equal(reopened.data.styleProfileVersions.length,1);
  }finally{fs.rmSync(folder,{recursive:true,force:true})}
});

test('job freezes profile at start even when global profile changes before AI returns',async()=>{
  const folder=dir();try{const store=new Store(folder);const s=store.transact(d=>{const story=createStory({raw:'Một ý mới.'});story.angle='Một góc';d.stories.push(story);d.styleProfile=updateStyleProfile(d.styleProfile,{revision:1,enabled:true,principles:['Giọng cũ đã duyệt.'],avoid:[],hypotheses:[]});return story});
    let release;const gate=new Promise(resolve=>release=resolve);const seen=[];const runner=async(prompt,schema)=>{seen.push(prompt);await gate;return schema.properties.continuousDraft?{title:'Bài mới',continuousDraft:'Một ý mới.'}:{posts:['Một ý mới.'],review:[]}};
    const jobs=new Jobs(store,runner);const job=jobs.start({storyId:s.id,revision:s.revision,kind:'write'});
    store.transact(d=>{d.styleProfile=updateStyleProfile(d.styleProfile,{revision:2,enabled:true,principles:['Giọng mới.'],avoid:[],hypotheses:[]})});release();
    assert.equal((await done(store,job.id)).status,'completed');assert.ok(seen[0].includes('Giọng cũ đã duyệt.'));assert.ok(!seen[0].includes('Giọng mới.'));assert.equal(store.story(s.id).styleProfileUsed.revision,2);assert.equal(store.story(s.id).versions.at(-1).data.styleProfileUsed.revision,2);
  }finally{fs.rmSync(folder,{recursive:true,force:true})}
});

test('profile API saves revision and rejects stale tab',async()=>{
  const folder=dir();const {server}=makeServer({dataDir:folder,seed:[]});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  try{const current=(await(await fetch(root+'/api/state')).json()).styleProfile;const input={revision:current.revision,enabled:true,principles:['Một nguyên tắc.'],avoid:[],hypotheses:[]};
    let response=await fetch(root+'/api/style-profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(input)});assert.equal(response.status,200);const saved=(await response.json()).styleProfile;assert.equal(saved.revision,2);
    response=await fetch(root+'/api/style-profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(input)});assert.equal(response.status,409);
    const state=await(await fetch(root+'/api/state')).json();assert.equal(state.styleProfileVersions.length,1);assert.equal(state.styleProfile.principles[0],'Một nguyên tắc.');
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(folder,{recursive:true,force:true})}
});

test('copy warning appears on manual duplicate and clears after rewrite',async()=>{
  const folder=dir();const passage='Khách đang vướng ở đâu mà chưa mua và việc mình định làm có giải quyết đúng chỗ đó không';
  const source=createStory({title:'Bài đã duyệt',raw:'Nguyên liệu'});source.posts=[passage];source.status='ready';
  const {server}=makeServer({dataDir:folder,seed:[source]});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const root='http://127.0.0.1:'+server.address().port;
  const request=(url,body)=>fetch(root+url,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try{
    const created=(await(await fetch(root+'/api/stories',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({raw:'Ý riêng'})})).json()).story;
    let response=await request('/api/stories/'+created.id,{action:'add-post',revision:created.revision,text:passage});let s=(await response.json()).story;assert.equal(s.copyWarnings.length,1);assert.equal(s.versions.at(-1).data.copyWarnings.length,1);
    response=await request('/api/stories/'+s.id,{action:'edit-post',revision:s.revision,index:0,text:'Một cách diễn đạt hoàn toàn khác.'});s=(await response.json()).story;assert.equal(s.copyWarnings.length,0);assert.equal(s.versions.at(-1).data.copyWarnings.length,0);
  }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(folder,{recursive:true,force:true})}
});

test('review job suggests but never promotes a style rule until explicit acceptance',async()=>{
  const folder=dir();try{const store=new Store(folder);const s=store.transact(d=>{const story=createStory({raw:'Chọn việc cần làm từ vấn đề của khách.',title:'Bài đã duyệt'});story.posts=['Tôi quan sát một vấn đề thật rồi chỉ ra quyết định cần làm.'];story.status='ready';d.stories.push(story);return story});
    const runner=async(prompt,schema)=>{assert.ok(schema.properties.propose);assert.ok(prompt.includes('KHÔNG chứng minh'));return {propose:true,category:'principle',principle:'Bắt đầu từ quan sát thật, rồi đi đến một quyết định rõ.',evidence:'Bài đã duyệt đi từ quan sát đến quyết định.',caution:'Chỉ một bài; chưa đủ kết luận về hiệu quả.'}};
    const jobs=new Jobs(store,runner);const j=jobs.start({storyId:s.id,revision:s.revision,kind:'style'});assert.equal((await done(store,j.id)).status,'completed');
    const suggestion=store.data.styleSuggestions[0];assert.equal(suggestion.status,'pending');assert.equal(store.data.styleProfile.revision,1);assert.equal(store.story(s.id).versions.length,s.versions.length);
    const result=store.transact(d=>acceptStyleSuggestion(d,suggestion.id,1,'accept'));assert.equal(result.suggestion.status,'accepted');assert.equal(result.styleProfile.revision,2);assert.equal(store.data.styleProfile.principles.at(-1),suggestion.principle);assert.equal(store.data.styleProfileVersions.length,1);
    assert.throws(()=>store.transact(d=>acceptStyleSuggestion(d,suggestion.id,2,'accept')),e=>e.code==='CONFLICT');
    assert.ok(styleSuggestionPrompt({title:'Một bài',posts:['Một ý']},store.data.styleProfile).includes('Chỉ đề xuất MỘT'));
  }finally{fs.rmSync(folder,{recursive:true,force:true})}
});
