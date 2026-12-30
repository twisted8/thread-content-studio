import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createStory,applyAction} from '../lib/domain.mjs';
import {Store} from '../lib/store.mjs';
import {comparePosts,wordDiff} from '../public/compare.js';
import {recordApiPublication} from '../lib/tracking.mjs';
const change=(s,action,fields={})=>applyAction(s,{revision:s.revision,action,...fields});
function ready(){const s=createStory({raw:'Thị trường và khách hàng'});for(const t of ['Mở đầu','Khách cần gì?','Kiểm tra bằng số liệu'])change(s,'add-post',{text:t});change(s,'status',{status:'ready'});s.versions.forEach(v=>v.at='2026-01-01T00:00:00.000Z');return s}
const publish=s=>change(s,'add-publication',{versionId:s.versions.at(-1).id,publishedAt:'2026-02-01T09:00:00Z',scope:'root',url:'https://www.threads.com/@example/post/example'});
const result=s=>({publicationId:s.publications[0].id,recordedAt:'2026-02-02T09:00:00Z',metrics:{views:0},learning:'Người đọc hỏi bước tiếp theo.',next:'Dùng ví dụ cụ thể.'});
test('post identities track edited and reordered subthreads; insertion is not movement',()=>{const s=ready(),before=structuredClone(s.versions.at(-1).data);const id=s.postIds[1];change(s,'edit-post',{index:1,text:'Khách hàng đang cần gì?',reason:'Làm rõ câu hỏi'});change(s,'move-post',{index:1,direction:1});let rows=comparePosts(before,s);assert.equal(s.postIds[2],id);assert(rows.find(r=>r.id===id).edited);assert(rows.find(r=>r.id===id).moved);assert(s.events.some(e=>e.feedback==='Làm rõ câu hỏi'));const b=structuredClone(s);change(s,'add-post',{text:'Bước mới'});rows=comparePosts(b,s);assert.equal(rows.filter(r=>r.added).length,1);assert.equal(rows.filter(r=>r.moved).length,0);change(s,'delete-post',{index:0});rows=comparePosts(b,s);assert.equal(rows.filter(r=>r.deleted).length,1);assert.equal(rows.filter(r=>r.moved).length,0)});
test('word diff preserves Vietnamese whitespace, emoji, punctuation and highlights both sides',()=>{const a='Khách cần gì?\n\nMình thử 😊',b='Khách hàng cần gì?\nMình kiểm tra 😊';const d=wordDiff(a,b);assert.equal(d.before.map(x=>x.text).join(''),a);assert.equal(d.after.map(x=>x.text).join(''),b);assert(d.before.some(x=>x.changed));assert(d.after.some(x=>x.changed))});
test('results keep immutable published version across later edits and restore; full audit survives restart',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tracking-test-'));try{const store=new Store(dir);let s=ready();publish(s);const versionId=s.publications[0].versionId;change(s,'add-result',result(s));const r=s.results[0];assert.equal(r.metrics.views,0);assert.equal(r.metrics.likes,null);change(s,'edit-result',{...result(s),resultId:r.id,metrics:{views:200},learning:'Đã rõ hơn'});const edited=s.events.at(-1);assert.equal(edited.before.metrics.views,0);assert.equal(edited.after.metrics.views,200);change(s,'edit-post',{index:1,text:'Bản sau khi đăng'});assert.equal(s.status,'draft');assert.equal(s.publications[0].snapshot.posts[1],'Khách cần gì?');change(s,'delete-result',{resultId:r.id});assert(r.deletedAt);change(s,'restore-result',{resultId:r.id});assert.equal(r.deletedAt,null);change(s,'restore-version',{versionId});assert.equal(s.publications[0].versionId,versionId);store.transact(d=>d.stories.push(s));const loaded=new Store(dir).story(s.id);assert.equal(loaded.results[0].metrics.views,200);assert.deepEqual(loaded.events,s.events)}finally{fs.rmSync(dir,{recursive:true,force:true})}});
test('result validation: unknown vs zero, date boundaries, duplicates, numeric values and version scope',()=>{const s=ready();publish(s);const base=result(s);for(const overrides of [{recordedAt:'2026-01-30T00:00:00Z'},{recordedAt:'2999-01-01T00:00:00Z'},{metrics:{views:-1}},{metrics:{views:1.1}},{metrics:{views:'10'}},{metrics:{views:Infinity}},{metrics:{},learning:'',next:''}])assert.throws(()=>change(s,'add-result',{...base,...overrides}));change(s,'add-result',base);assert.throws(()=>change(s,'add-result',base),/đã tồn tại/);assert.throws(()=>change(s,'edit-publication',{publicationId:s.publications[0].id,versionId:s.publications[0].versionId,publishedAt:s.publications[0].publishedAt,scope:'chain'}),/đã có kết quả/);change(s,'add-result',{...base,recordedAt:'2026-02-03T00:00:00Z',metrics:{},learning:'Chỉ ghi chú'});assert.equal(s.results[1].metrics.views,null)});
test('migration is idempotent and preserves old content/version dates without inventing events',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tracking-migrate-'));try{const s=ready();delete s.postIds;delete s.trackingSince;delete s.events;delete s.publications;delete s.results;for(const v of s.versions)delete v.data.postIds;const raw={schema:1,stories:[s],jobs:[]};fs.writeFileSync(path.join(dir,'production-log.json'),JSON.stringify(raw));const st=new Store(dir),m=st.story(s.id);assert.deepEqual(m.posts,s.posts);assert.equal(m.legacyHistory,true);assert.equal(m.events.length,0);assert(m.versions.every(v=>v.data.postIds.length===v.data.posts.length));const saved=fs.readFileSync(st.file,'utf8');new Store(dir);assert.equal(fs.readFileSync(st.file,'utf8'),saved)}finally{fs.rmSync(dir,{recursive:true,force:true})}});

test('API publication stores an immutable chain snapshot and one audit event',()=>{
  const s=ready(),version=s.versions.at(-1),snapshot=structuredClone(version.data);
  const beforeEvents=s.events.length;
  const publication=recordApiPublication(s,{
    versionId:version.id,
    snapshot,
    publishedAt:'2026-10-02T05:00:00.000Z',
    url:'https://www.threads.com/@demo_writer/post/root',
    publishJobId:'publish-job-1',
    remotePostIds:['remote-root','remote-reply-1','remote-reply-2'],
    rootImageUrl:'https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root.png',
    rootAltText:'Biểu đồ so sánh hiệu quả hai creator'
  });
  snapshot.posts[0]='mutated outside';
  assert.equal(publication.source,'threads-api');
  assert.equal(publication.scope,'chain');
  assert.equal(publication.publishJobId,'publish-job-1');
  assert.deepEqual(publication.remotePostIds,['remote-root','remote-reply-1','remote-reply-2']);
  assert.equal(publication.rootImageUrl,'https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root.png');
  assert.equal(publication.rootAltText,'Biểu đồ so sánh hiệu quả hai creator');
  assert.equal(publication.snapshot.posts[0],'Mở đầu');
  assert.equal(s.publications.at(-1).id,publication.id);
  assert.equal(s.events.length,beforeEvents+1);
  assert.equal(s.events.at(-1).type,'publish-completed');
  assert.equal(s.events.at(-1).publicationId,publication.id);
});

test('API publication stores typed mixed root media without mislabeling a leading video as an image',()=>{
  const s=ready(),version=s.versions.at(-1),video='https://res.cloudinary.com/demo-cloud/video/upload/v1/thread-studio/root.mp4',image='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root.png';
  const publication=recordApiPublication(s,{
    versionId:version.id,snapshot:structuredClone(version.data),publishedAt:'2026-10-02T05:00:00.000Z',publishJobId:'mixed-job',remotePostIds:['root','reply-1','reply-2'],
    rootMedia:[{type:'video',url:video,altText:'discarded'},{url:image,altText:'Ảnh hai'}],rootImageUrl:video,rootAltText:'wrong legacy value'
  });
  assert.deepEqual(publication.rootMedia,[{type:'video',url:video,altText:''},{type:'image',url:image,altText:'Ảnh hai'}]);
  assert.equal(publication.rootImageUrl,'');assert.equal(publication.rootAltText,'');
});
