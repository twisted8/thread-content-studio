import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.mjs';
import {ensureTracking,event} from './tracking.mjs';
import {defaultStrategy,validateStrategy} from './strategy.mjs';
import {initialStyleProfile} from './style-profile.mjs';

export class Store {
  constructor(dir, seed=[]) {
    this.dir=dir; fs.mkdirSync(dir,{recursive:true,mode:0o700}); this.file=path.join(dir,'production-log.json');
    if(fs.existsSync(this.file)) {
      try {this.data=JSON.parse(fs.readFileSync(this.file,'utf8'));if(this.data.schema!==1||!Array.isArray(this.data.stories)||!Array.isArray(this.data.jobs))throw Error('schema');if(this.data.strategy)validateStrategy(this.data.strategy);if(this.data.strategies&&!Array.isArray(this.data.strategies))throw Error('strategies');this.data.strategies?.forEach(validateStrategy);}
      catch {throw new Error('Không đọc được Production Log. Giữ nguyên file lỗi; kiểm tra bản .bak trước khi khởi động lại.');}
    }else{this.data={schema:1,stories:seed,jobs:[],publishJobs:[],strategies:[defaultStrategy()],styleProfile:initialStyleProfile(seed),styleProfileVersions:[],styleSuggestions:[],createdAt:new Date().toISOString()};this.write(this.data)}
    if(!this.data.strategies)this.transact(d=>{d.strategies=[d.strategy||defaultStrategy()];delete d.strategy});
    if(!this.data.styleProfile)this.transact(d=>{d.styleProfile=initialStyleProfile(d.stories);d.styleProfileVersions=[]});
    if(!this.data.styleProfileVersions)this.transact(d=>{d.styleProfileVersions=[]});
    if(!this.data.styleSuggestions)this.transact(d=>{d.styleSuggestions=[]});
    if(!Array.isArray(this.data.publishJobs)||this.data.stories.some(s=>s.activePublishJob===undefined))this.transact(d=>{if(!Array.isArray(d.publishJobs))d.publishJobs=[];for(const s of d.stories)if(s.activePublishJob===undefined)s.activePublishJob=null});
    if(this.data.publishJobs.some(job=>!Array.isArray(job.rootMedia)||job.rootMedia.some(item=>!item?.type)||job.rootPhase===undefined||!Array.isArray(job.carouselItemContainerIds)))this.transact(d=>{for(const job of d.publishJobs){
      const source=Array.isArray(job.rootMedia)?job.rootMedia:(job.rootImageUrl?[{type:'image',url:job.rootImageUrl,altText:job.rootAltText||''}]:[]);
      job.rootMedia=source.map(item=>({type:item?.type||'image',url:item?.url||'',altText:(item?.type||'image')==='image'?item?.altText||'':''}));
      if(job.rootPhase===undefined)job.rootPhase=job.status==='publishing'?'publishing':job.status==='completed'?'published':'';
      if(!Array.isArray(job.carouselItemContainerIds))job.carouselItemContainerIds=[];
    }});
    if(this.data.stories.some(s=>!s.trackingSince||!s.postIds||s.versions.some(v=>!v.data.postIds)||s.publications?.some(publication=>!Array.isArray(publication.rootMedia)||publication.rootMedia.some(item=>!item?.type))))this.transact(d=>{d.stories.forEach(ensureTracking)});
  }
  write(value) {
    const tmp=this.file+'.'+randomUUID()+'.tmp';
    try {
      const fd=fs.openSync(tmp,'wx',0o600);
      try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
      if(fs.existsSync(this.file))fs.copyFileSync(this.file,this.file+'.bak');
      fs.renameSync(tmp,this.file);
      try{const fd=fs.openSync(this.dir,'r');fs.fsyncSync(fd);fs.closeSync(fd)}catch{}
    }catch(e){try{fs.unlinkSync(tmp)}catch{}throw new AppError('Không lưu được Production Log xuống máy. Nội dung cũ vẫn được giữ; kiểm tra dung lượng/quyền ghi và thử lại.',500,'SAVE_FAILED');}
  }
  transact(fn) { const draft=structuredClone(this.data);const result=fn(draft);this.write(draft);this.data=draft;return structuredClone(result); }
  story(id,data=this.data) {const s=data.stories.find(s=>s.id===id);if(!s)throw new AppError('Không tìm thấy bài.',404,'NOT_FOUND');return s}
  job(id,data=this.data) {const j=data.jobs.find(j=>j.id===id);if(!j)throw new AppError('Không tìm thấy lần viết.',404,'NOT_FOUND');return j}
  publishJob(id,data=this.data) {const j=data.publishJobs.find(j=>j.id===id);if(!j)throw new AppError('Không tìm thấy lần đăng.',404,'NOT_FOUND');return j}
  recover() {
    if(!this.data.jobs.some(j=>['running','queued'].includes(j.status)))return;
    this.transact(d=>{for(const j of d.jobs){if(!['running','queued'].includes(j.status))continue;j.status='failed';j.error='Tool đã khởi động lại giữa lúc viết. Bản trước vẫn được giữ; bạn có thể thử lại.';j.updatedAt=new Date().toISOString();const s=d.stories.find(x=>x.id===j.storyId);if(s?.activeJob===j.id){event(s,'job-failed','Lần viết bị ngắt khi khởi động lại',{jobId:j.id,error:j.error},'Tool');s.activeJob=null;s.revision++;}}});
  }
}
