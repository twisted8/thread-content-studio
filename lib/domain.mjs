import { randomUUID } from 'node:crypto';
import {ensureTracking,event,trackingAction} from './tracking.mjs';

export class AppError extends Error {
  constructor(message, status = 400, code = 'INVALID', details) { super(message); this.status = status; this.code = code; this.details = details; }
}
export const clean = value => String(value).replace(/\r\n?/g, '\n').split('\n').map(x => x.trim()).join('\n').trim();
export const count = value => Array.from(value).length;
export function text(value, name, max = 20000, required = false) {
  if (value !== undefined && typeof value !== 'string') throw new AppError(`${name} phải là văn bản.`);
  const result = clean(value || '');
  if (required && !result) throw new AppError(`Thiếu ${name}.`);
  if (count(result) > max) throw new AppError(`${name} vượt ${max} ký tự.`);
  return result;
}
export function postText(value) { const p = text(value, 'nội dung post', 500, true); if (/^```/.test(p)) throw new AppError('Nội dung post không được bọc trong code block.'); return p; }
export function briefInput(input = {}) {
  const result = {};
  for (const [k, label, max, required] of [['raw','nguyên liệu',20000,true],['mustKeep','ý bắt buộc giữ',4000],['audience','người đọc',1000],['takeaway','giá trị người đọc',2000],['reference','giọng văn / nội dung tham chiếu',12000],['clarification','thông tin bổ sung',6000]]) result[k] = text(input[k], label, max, required);
  result.preferredCount = input.preferredCount || 'auto';
  if (!['auto','3-4','5-7','8-10'].includes(result.preferredCount)) throw new AppError('Số posts không hợp lệ.');
  if(input.useStyleProfile!==undefined&&typeof input.useStyleProfile!=='boolean')throw new AppError('Lựa chọn giọng viết không hợp lệ.');
  result.useStyleProfile=input.useStyleProfile!==false;
  return result;
}
export function snapshot(s) { return structuredClone({ title:s.title, angle:s.angle, takeaway:s.takeaway, brief:s.brief, posts:s.posts, postIds:s.postIds, identityInferred:s.identityInferred, continuousDraft:s.continuousDraft, review:s.review, copyWarnings:s.copyWarnings||[], questions:s.questions, flowNote:s.flowNote, styleProfileUsed:s.styleProfileUsed||null }); }
export function addVersion(s, label, origin = 'manual', feedback = '') {
  if(!s.postIds||s.postIds.length!==s.posts.length)s.postIds=s.posts.map(()=>randomUUID());
  const previousStatus=s.status;
  s.versions.push({ id:randomUUID(), at:new Date().toISOString(), label, origin, feedback, data:snapshot(s) });
  s.status = 'draft';
  event(s,'version',label,{versionId:s.versions.at(-1).id,feedback,previousStatus},['angle','generation','revision'].includes(origin)?'AI':'Bạn');
}
export function createStory(input, origin = 'manual') {
  const brief = briefInput(input);
  const s = { id:randomUUID(), requestId:input.requestId || '', revision:1, title:text(input.title,'tên bài',160) || brief.raw.split('\n')[0].slice(0,100), brief, angle:'', takeaway:brief.takeaway, posts:[], continuousDraft:'', review:[], copyWarnings:[], questions:[], flowNote:'', styleProfileUsed:null, status:'draft', strategyNodeId:'', feedback:'', deletedAt:null, activeJob:null, activePublishJob:null, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString(), versions:[], postIds:[], identityInferred:false, events:[], publications:[], results:[], trackingSince:new Date().toISOString(), legacyHistory:false };
  addVersion(s, 'Lưu nguyên liệu', origin); return s;
}
export function checkRevision(s, revision) {
  if (!Number.isInteger(revision) || revision !== s.revision) throw new AppError('Bài đã thay đổi ở tab khác. Tải bản mới trước khi lưu; phần đang sửa vẫn được giữ.',409,'CONFLICT');
}
export function applyAction(s, input) {
  checkRevision(s, input.revision);
  ensureTracking(s);
  if (s.activeJob) throw new AppError('Bài đang được AI xử lý. Hủy hoặc đợi hoàn tất trước khi sửa.',409,'BUSY');
  if (s.activePublishJob) throw new AppError('Bài đang được đăng lên Threads. Đợi hoàn tất trước khi sửa.',409,'THREADS_PUBLISH_BUSY');
  if (s.deletedAt && input.action !== 'undelete') throw new AppError('Bài đang ở thùng rác.',404,'NOT_FOUND');
  if(input.action==='assign-node'){
    const id=text(input.nodeId,'mã tuyến',100);
    if(id!==s.strategyNodeId){s.strategyNodeId=id;event(s,'assign-node',id?'Gắn bài vào tuyến nội dung':'Bỏ gắn tuyến nội dung',{nodeId:id})}
    s.revision++;s.updatedAt=new Date().toISOString();return s;
  }
  if(trackingAction(s,input)){s.revision++;s.updatedAt=new Date().toISOString();return s}
  const previousStatus=s.status;
  const before = JSON.stringify(snapshot(s));
  let label = '', origin = 'manual';
  const index = () => { if (!Number.isInteger(input.index) || input.index < 0 || input.index >= s.posts.length) throw new AppError('Post không tồn tại.'); return input.index; };
  switch (input.action) {
    case 'edit-post': s.posts[index()] = postText(input.text); label='Sửa post'; break;
    case 'add-post': if (s.posts.length >= 30) throw new AppError('Một bài tối đa 30 posts.'); s.posts.push(postText(input.text)); s.postIds.push(randomUUID()); label='Thêm post'; break;
    case 'set-posts': { if (!Array.isArray(input.posts)||!input.posts.length) throw new AppError('Cần ít nhất một post.'); if (input.posts.length > 30) throw new AppError('Một bài tối đa 30 posts.'); const first=!s.posts.length; s.posts=input.posts.map(postText); s.postIds=s.posts.map((_,i)=>s.postIds[i]||randomUUID()); label=text(input.label,'nhãn phiên bản',80)||(first?'Bản viết đầu tiên':'Thay cả bài'); break; }
    case 'delete-post': if (s.posts.length <= 1) throw new AppError('Giữ ít nhất một thread chính; dùng Xóa bài để xóa toàn bộ.'); {const i=index();s.posts.splice(i,1);s.postIds.splice(i,1);} label='Xóa post'; break;
    case 'move-post': { const i=index(); if (![1,-1].includes(input.direction)||i+input.direction<0||i+input.direction>=s.posts.length) throw new AppError('Vị trí không hợp lệ.'); [s.posts[i],s.posts[i+input.direction]]=[s.posts[i+input.direction],s.posts[i]]; [s.postIds[i],s.postIds[i+input.direction]]=[s.postIds[i+input.direction],s.postIds[i]]; label='Đổi thứ tự post'; break; }
    case 'metadata': {
      const v=input.values||{}; s.title=text(v.title,'tên bài',160,true); s.angle=text(v.angle,'góc bài',2000); s.takeaway=text(v.takeaway,'giá trị người đọc',2000);
      s.brief = briefInput({...s.brief,...v.brief,takeaway:s.takeaway}); label='Sửa thông tin bài'; break;
    }
    case 'status': if (!['ready','draft'].includes(input.status)) throw new AppError('Trạng thái không hợp lệ.'); if (input.status==='ready'&&(!s.posts.length||s.posts.some(x=>!x.trim()||count(x)>500))) throw new AppError('Cần có nội dung hợp lệ trước khi đánh dấu sẵn sàng.'); s.status=input.status; break;
    case 'feedback': s.feedback=text(input.feedback,'góp ý',6000); break;
    case 'delete': s.deletedAt=new Date().toISOString(); break;
    case 'undelete': s.deletedAt=null; break;
    case 'restore-version': { const v=s.versions.find(x=>x.id===input.versionId); if (!v) throw new AppError('Phiên bản không tồn tại.'); Object.assign(s,structuredClone(v.data)); label='Khôi phục phiên bản'; origin='restore'; break; }
    default: throw new AppError('Thao tác không hợp lệ.');
  }
  if (label && before!==JSON.stringify(snapshot(s))) {
    if (['edit-post','add-post','set-posts','delete-post','move-post'].includes(input.action)) { s.continuousDraft=s.posts.join('\n\n'); s.review=[]; }
    addVersion(s,label,origin,text(input.reason,'lý do sửa',2000));
  }
  if(input.action==='status'&&previousStatus!==s.status)event(s,'status',s.status==='ready'?'Đánh dấu sẵn sàng':'Chuyển về bản nháp',{versionId:s.versions.at(-1)?.id,before:previousStatus,after:s.status});
  if(['delete','undelete'].includes(input.action))event(s,input.action,input.action==='delete'?'Xóa bài':'Khôi phục bài');
  s.revision++; s.updatedAt=new Date().toISOString(); return s;
}
export function validateAngle(v) {
  if (!v || typeof v !== 'object') throw new AppError('AI trả góc bài không hợp lệ.',502,'AI_FORMAT');
  return { title:text(v.title,'tên bài',160,true), angle:text(v.angle,'góc bài',2000,true), takeaway:text(v.takeaway,'giá trị người đọc',2000,true), flowNote:text(v.flowNote,'mạch dự kiến',3000), questions:arrayText(v.questions,3,1000), notes:arrayText(v.notes,8,2000) };
}
export function arrayText(value, maxItems=15, maxLength=3000) { if (!Array.isArray(value)||value.length>maxItems) throw new AppError('AI trả danh sách không hợp lệ.',502,'AI_FORMAT'); return value.map(x=>text(x,'nội dung',maxLength,true)); }
export function validateWriting(v) {
  if (!v||typeof v!=='object') throw new AppError('AI trả bài không hợp lệ.',502,'AI_FORMAT');
  return { title:text(v.title,'tên bài',160,true), continuousDraft:text(v.continuousDraft,'bản viết liền mạch',20000,true) };
}
export function validateSplit(v, draft, preferredCount='auto') {
  if (!v||!Array.isArray(v.posts)||!v.posts.length||v.posts.length>30) throw new AppError('AI chưa chia bài thành posts hợp lệ.',502,'AI_FORMAT');
  const posts=v.posts.map(postText);
  const normalized=x=>x.replace(/\s+/g,' ').trim();
  if (normalized(posts.join('\n\n'))!==normalized(draft)) throw new AppError('Bản chia posts làm thay đổi nội dung. Cần chia lại để giữ nguyên mạch bài.',502,'AI_SPLIT');
  const range=preferredCount==='auto'?null:preferredCount.split('-').map(Number);
  if(range&&(posts.length<range[0]||posts.length>range[1])) throw new AppError(`AI chia ${posts.length} posts, khác số lượng ${preferredCount} đã chọn.`,502,'AI_SPLIT');
  return {posts,review:arrayText(v.review,10,2000)};
}
