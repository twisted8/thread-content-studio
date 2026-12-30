import { randomUUID } from 'node:crypto';
import { AppError, checkRevision, addVersion, text, validateAngle, validateWriting, validateSplit } from './domain.mjs';
import {event} from './tracking.mjs';
import {alignIds} from '../public/compare.js';
import {snapshot} from './domain.mjs';
import { runAI, schemas, anglePrompt, writingPrompt, splitPrompt, styleSuggestionPrompt } from './ai.mjs';
import {profileForJob,copyWarnings,styleEvidence,validateStyleSuggestion} from './style-profile.mjs';

export class Jobs {
  constructor(store, runner=runAI){this.store=store;this.runner=runner;this.controllers=new Map();store.recover()}
  start(input) {
    if(!['angle','write','revise','style'].includes(input.kind))throw new AppError('Bước viết không hợp lệ.');
    if(this.controllers.size>=2)throw new AppError('Đang xử lý hai bài. Đợi một bài hoàn tất rồi thử tiếp.',429,'BUSY');
    const job=this.store.transact(d=>{
      const s=this.store.story(input.storyId,d);checkRevision(s,input.revision);
      if(s.deletedAt)throw new AppError('Bài đã xóa.',404);
      if(s.activePublishJob)throw new AppError('Bài đang được đăng lên Threads.',409,'THREADS_PUBLISH_BUSY');
      if(s.activeJob)throw new AppError('Bài đang được xử lý.',409,'BUSY');
      if(!['angle','style'].includes(input.kind)&&!s.angle.trim())throw new AppError('Chọn góc bài trước khi viết.');
      if(input.kind==='write'&&s.questions.length)throw new AppError('Bổ sung thông tin được hỏi rồi tìm góc bài lại.');
      const feedback=input.kind==='revise'?text(input.feedback,'góp ý sửa bài',6000,true):'';
      if(input.kind==='revise'&&!s.posts.length)throw new AppError('Chưa có bài để viết lại.');
      if(feedback)s.feedback=feedback;
      const j={id:randomUUID(),storyId:s.id,kind:input.kind,status:'running',stage:input.kind==='angle'?'Đang tìm góc bài':input.kind==='style'?'Đang rút đề xuất giọng viết':'Đang viết liền mạch',feedback,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),error:'',code:'',recovery:null,input:snapshot(s),styleProfile:input.kind==='style'?structuredClone(d.styleProfile):profileForJob(d.styleProfile,s.brief),styleEvidence:input.kind==='style'?styleEvidence(s):null,stages:[]};
      event(s,'job-start','Bắt đầu '+(input.kind==='angle'?'tìm góc bài':input.kind==='revise'?'viết lại':input.kind==='style'?'phân tích giọng viết':'viết bài'),{jobId:j.id,versionId:s.versions.at(-1)?.id,feedback},'Bạn');
      s.activeJob=j.id;s.revision++;s.updatedAt=j.createdAt;d.jobs.push(j);return j;
    });
    const controller=new AbortController();this.controllers.set(job.id,controller);
    void this.execute(job.id,controller).catch(e=>console.error('Job could not be recorded:',e.code||e.message));return job;
  }
  update(id,patch){return this.store.transact(d=>{const j=this.store.job(id,d);j.stages??=[];if(patch.recovery)j.stages.push({at:new Date().toISOString(),label:patch.stage,continuousDraft:patch.recovery.continuousDraft});Object.assign(j,patch,{updatedAt:new Date().toISOString()});return j})}
  cancel(id){const j=this.store.job(id);if(j.status!=='running')return j;this.controllers.get(id)?.abort();return this.store.transact(d=>{const item=this.store.job(id,d);event(this.store.story(item.storyId,d),'job-cancelled','Hủy lần viết',{jobId:id});item.status='cancelled';item.stage='Đã hủy';item.updatedAt=new Date().toISOString();const s=this.store.story(item.storyId,d);if(s.activeJob===id){s.activeJob=null;s.revision++;}return item})}
  async execute(id,controller){
    try{
      const j=this.store.job(id),s=structuredClone(this.store.story(j.storyId));const options={signal:controller.signal};let result;
      if(j.kind==='angle'){result=validateAngle(await this.runner(anglePrompt(s,j.styleProfile),schemas.angle,options));}
      else if(j.kind==='style'){result=validateStyleSuggestion(await this.runner(styleSuggestionPrompt(j.styleEvidence,j.styleProfile),schemas.styleSuggestion,options));}
      else{
        const written=validateWriting(await this.runner(writingPrompt(s,j.feedback,j.styleProfile),schemas.write,options));
        this.update(id,{stage:'Đang chia thread theo mạch bài',recovery:written});
        let split,error='';
        for(let attempt=0;attempt<2;attempt++){
          const raw=await this.runner(splitPrompt(written.continuousDraft,s,error),schemas.split,options);
          try{split=validateSplit(raw,written.continuousDraft,s.brief.preferredCount);break}catch(e){error=e.message;if(attempt===1)throw e;this.update(id,{stage:'Đang chỉnh lại ranh giới các posts'})}
        }
        result={...written,...split};
      }
      if(controller.signal.aborted)return;
      this.store.transact(d=>{
        const job=this.store.job(id,d),target=this.store.story(job.storyId,d);
        if(job.status!=='running'||target.activeJob!==id)return;
        if(job.kind==='style'){
          if(result){const duplicate=[...d.styleProfile.principles,...d.styleProfile.avoid,...d.styleProfile.hypotheses,...d.styleSuggestions.filter(x=>x.status==='pending').map(x=>x.principle)].some(x=>x.toLocaleLowerCase('vi')===result.principle.toLocaleLowerCase('vi'));if(!duplicate){const suggestion={id:randomUUID(),jobId:id,sourceStoryId:target.id,profileRevisionAtCreation:job.styleProfile.revision,...result,status:'pending',createdAt:new Date().toISOString(),reviewedAt:null};d.styleSuggestions.push(suggestion);job.outputStyleSuggestionId=suggestion.id}}}
        else target.styleProfileUsed=job.styleProfile;
        if(job.kind==='angle'){target.title=result.title;target.angle=result.angle;target.takeaway=result.takeaway;target.questions=result.questions;target.flowNote=result.flowNote;target.review=result.notes;addVersion(target,'Góc bài & giá trị người đọc','angle');}
        else if(job.kind!=='style'){target.title=result.title;target.postIds=alignIds(target.posts,target.postIds,result.posts,randomUUID);target.identityInferred=true;target.posts=result.posts;target.continuousDraft=result.continuousDraft;target.review=result.review;target.copyWarnings=copyWarnings(result.continuousDraft,d.stories,target.id);target.questions=[];addVersion(target,job.kind==='revise'?'AI viết lại':'AI viết bài',job.kind==='revise'?'revision':'generation',job.feedback);}
        target.activeJob=null;target.revision++;target.updatedAt=new Date().toISOString();job.status='completed';job.stage=job.kind==='style'?(job.outputStyleSuggestionId?'Đã có đề xuất chờ duyệt':'Chưa có đề xuất đủ rõ'):'Đã lưu vào Production Log';job.updatedAt=target.updatedAt;job.recovery=null;if(job.kind!=='style')job.outputVersionId=target.versions.at(-1).id;event(target,'job-completed',job.kind==='style'?'Phân tích giọng viết hoàn tất':'AI hoàn tất',{jobId:id,versionId:job.outputVersionId||null,styleSuggestionId:job.outputStyleSuggestionId||null},'AI');
      });
    }catch(error){
      const j=this.store.job(id);if(j.status==='cancelled')return;
      this.store.transact(d=>{const job=this.store.job(id,d),s=this.store.story(job.storyId,d);event(s,'job-failed','Lần viết chưa hoàn tất',{jobId:id,error:error.message},'AI');job.status=controller.signal.aborted?'cancelled':'failed';job.error=error.message||'Không hoàn tất được lần viết.';job.code=error.code||'AI_FAILED';job.stage='Chưa hoàn tất';job.updatedAt=new Date().toISOString();if(s.activeJob===id){s.activeJob=null;s.revision++;}});
    }finally{this.controllers.delete(id)}
  }
  shutdown(){for(const [id] of this.controllers)this.cancel(id)}
}
