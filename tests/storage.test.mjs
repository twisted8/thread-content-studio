import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../lib/store.mjs';
import { createStory, applyAction, validateSplit, AppError } from '../lib/domain.mjs';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'thread-store-test-'));
test('disk reload preserves edits, versions, status and soft delete/restore',()=>{
  const dir=temp();try{const store=new Store(dir);let s=store.transact(d=>{const s=createStory({raw:'Nguyên liệu thật'});d.stories.push(s);return s});
  s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'add-post',text:'Nội dung tiếng Việt 😊'}));
  const original=s.versions.at(-1).id;
  s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'edit-post',index:0,text:'Bản mới'}));
  s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'restore-version',versionId:original}));
  assert.equal(s.posts[0],'Nội dung tiếng Việt 😊');assert.equal(s.versions.length,4);
  s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'status',status:'ready'}));
  const reopened=new Store(dir);assert.equal(reopened.story(s.id).status,'ready');assert.equal(reopened.story(s.id).posts[0],s.posts[0]);
  s=reopened.transact(d=>applyAction(reopened.story(s.id,d),{revision:s.revision,action:'delete'}));assert.ok(s.deletedAt);
  s=reopened.transact(d=>applyAction(reopened.story(s.id,d),{revision:s.revision,action:'undelete'}));assert.equal(s.deletedAt,null);assert.ok(fs.existsSync(path.join(dir,'production-log.json.bak')));
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('stale revisions and rejected content never overwrite newer state',()=>{
  const dir=temp();try{const st=new Store(dir);let s=st.transact(d=>{const s=createStory({raw:'brief'});d.stories.push(s);return s});const rev=s.revision;
  s=st.transact(d=>applyAction(st.story(s.id,d),{revision:rev,action:'add-post',text:'Phiên bản mới'}));
  assert.throws(()=>st.transact(d=>applyAction(st.story(s.id,d),{revision:rev,action:'edit-post',index:0,text:'stale'})),e=>e.code==='CONFLICT');
  assert.throws(()=>st.transact(d=>applyAction(st.story(s.id,d),{revision:s.revision,action:'edit-post',index:0,text:'😊'.repeat(501)})));
  assert.equal(st.story(s.id).posts[0],'Phiên bản mới');assert.equal(new Store(dir).story(s.id).posts[0],'Phiên bản mới');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('failed disk write does not commit in-memory or truncate prior file',()=>{
  const dir=temp();try{const st=new Store(dir);st.transact(d=>d.stories.push(createStory({raw:'Original'})));const before=fs.readFileSync(st.file,'utf8');const realWrite=st.write;st.write=()=>{throw new AppError('Disk full',500,'SAVE_FAILED')};
  assert.throws(()=>st.transact(d=>d.stories[0].title='Must not commit'));assert.equal(fs.readFileSync(st.file,'utf8'),before);assert.notEqual(st.data.stories[0].title,'Must not commit');st.write=realWrite;
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('split preserves all source words and rejects changes / count violations',()=>{
  const draft='Một ý đầu.\n\nMột ý tiếp.';assert.equal(validateSplit({posts:['Một ý đầu.','Một ý tiếp.'],review:[]},draft).posts.length,2);
  assert.throws(()=>validateSplit({posts:['Một ý đầu.','Bịa thêm.'],review:[]},draft),e=>e.code==='AI_SPLIT');
  assert.throws(()=>validateSplit({posts:['Một ý đầu.','Một ý tiếp.'],review:[]},draft,'3-4'),e=>e.code==='AI_SPLIT');
});
test('corrupt database is preserved, not replaced by empty data',()=>{const dir=temp();try{const file=path.join(dir,'production-log.json');fs.writeFileSync(file,'broken');assert.throws(()=>new Store(dir));assert.equal(fs.readFileSync(file,'utf8'),'broken')}finally{fs.rmSync(dir,{recursive:true,force:true})}});

test('set-posts replaces every post in one version',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-'));const store=new Store(path.join(dir,'log.json'));
  try{
    let s=store.transact(d=>{const x=createStory({raw:'Nguyên liệu'});d.stories.push(x);return x});
    s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'add-post',text:'Cũ'}));
    const before=s.versions.length,keepId=s.postIds[0];
    s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'set-posts',posts:['Mới 1','Mới 2','Mới 3']}));
    assert.deepEqual(s.posts,['Mới 1','Mới 2','Mới 3']);assert.equal(s.postIds.length,3);assert.equal(s.postIds[0],keepId);
    assert.equal(s.versions.length,before+1);assert.equal(s.versions.at(-1).label,'Thay cả bài');assert.equal(s.continuousDraft,'Mới 1\n\nMới 2\n\nMới 3');
    s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'set-posts',posts:['Final'],label:'Bản final'}));assert.equal(s.versions.at(-1).label,'Bản final');
    const fresh=store.transact(d=>{const x=createStory({raw:'Mới'});d.stories.push(x);return x});const f=store.transact(d=>applyAction(store.story(fresh.id,d),{revision:fresh.revision,action:'set-posts',posts:['A']}));assert.equal(f.versions.at(-1).label,'Bản viết đầu tiên');assert.equal(s.continuousDraft,'Final');
    assert.throws(()=>store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'set-posts',posts:[]})));
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('assign-node gắn và gỡ tuyến mà không tạo phiên bản mới',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-'));const store=new Store(path.join(dir,'log.json'));
  try{
    let s=store.transact(d=>{const x=createStory({raw:'Nguyên liệu'});d.stories.push(x);return x});
    assert.equal(s.strategyNodeId,'');
    const versions=s.versions.length;
    s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'assign-node',nodeId:'node-1'}));
    assert.equal(s.strategyNodeId,'node-1');
    assert.equal(s.versions.length,versions);
    assert.equal(s.events.at(-1).type,'assign-node');
    s=store.transact(d=>applyAction(store.story(s.id,d),{revision:s.revision,action:'assign-node',nodeId:''}));
    assert.equal(s.strategyNodeId,'');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('legacy storage gains publish jobs and an inactive publish lock without changing history',()=>{
  const dir=temp();
  try{
    const story=createStory({raw:'Bài cũ'});
    const versions=structuredClone(story.versions),events=structuredClone(story.events);
    delete story.activePublishJob;
    fs.writeFileSync(path.join(dir,'production-log.json'),JSON.stringify({schema:1,stories:[story],jobs:[],createdAt:'2026-01-01T00:00:00.000Z'}));
    const store=new Store(dir);
    assert.deepEqual(store.data.publishJobs,[]);
    assert.equal(store.story(story.id).activePublishJob,null);
    assert.deepEqual(store.story(story.id).versions,versions);
    assert.deepEqual(store.story(story.id).events,events);
    const saved=fs.readFileSync(store.file,'utf8');
    new Store(dir);
    assert.equal(fs.readFileSync(store.file,'utf8'),saved,'migration is idempotent');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('legacy publish jobs gain typed root media and conservative phase defaults idempotently',()=>{
  const dir=temp();
  try{
    const story=createStory({raw:'Bài cũ'}),image='https://res.cloudinary.com/demo-cloud/image/upload/v1/thread-studio/root.png';
    story.publications.push({id:'legacy-publication',rootImageUrl:image,rootAltText:'Ảnh cũ',rootMedia:[{url:image,altText:'Ảnh cũ'}]});
    const job={id:'legacy-job',storyId:story.id,status:'partial',rootImageUrl:image,rootAltText:'Ảnh cũ',rootMedia:[{url:image,altText:'Ảnh cũ'}],posts:[{index:0,text:'Root',mediaType:'IMAGE',state:'failed',remoteId:null}]};
    fs.writeFileSync(path.join(dir,'production-log.json'),JSON.stringify({schema:1,stories:[story],jobs:[],publishJobs:[job],createdAt:'2026-01-01T00:00:00.000Z'}));
    const store=new Store(dir),migrated=store.publishJob('legacy-job');
    assert.deepEqual(migrated.rootMedia,[{type:'image',url:image,altText:'Ảnh cũ'}]);
    assert.equal(migrated.rootPhase,'');assert.deepEqual(migrated.carouselItemContainerIds,[]);
    assert.deepEqual(store.story(story.id).publications[0].rootMedia,[{type:'image',url:image,altText:'Ảnh cũ'}]);
    const saved=fs.readFileSync(store.file,'utf8');new Store(dir);assert.equal(fs.readFileSync(store.file,'utf8'),saved);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
