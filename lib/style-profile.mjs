import {randomUUID} from 'node:crypto';
import {AppError, text} from './domain.mjs';

// Every installation starts with its own empty, disabled profile.
// Approved suggestions and manually entered rules remain the only learning inputs.
export function initialStyleProfile(){
  return {id:randomUUID(),revision:1,enabled:false,updatedAt:new Date().toISOString(),sourceStoryIds:[],principles:[],avoid:[],hypotheses:[]};
}

function lines(value,name,maxItems=12){
  if(!Array.isArray(value)||value.length>maxItems)throw new AppError(`${name} cần là danh sách tối đa ${maxItems} dòng.`);
  return value.map(item=>text(item,name,500,true));
}

export function updateStyleProfile(current,input){
  if(!Number.isInteger(input.revision)||input.revision!==current.revision)throw new AppError('Giọng viết đã được sửa ở tab khác. Tải bản mới trước khi lưu.',409,'CONFLICT');
  if(typeof input.enabled!=='boolean')throw new AppError('Trạng thái giọng viết không hợp lệ.');
  const principles=lines(input.principles,'nguyên tắc'),avoid=lines(input.avoid,'điều cần tránh'),hypotheses=lines(input.hypotheses,'giả thuyết');
  if(input.enabled&&!principles.length)throw new AppError('Thêm ít nhất một nguyên tắc trước khi bật giọng viết.');
  return {...current,revision:current.revision+1,enabled:input.enabled,principles,avoid,hypotheses,updatedAt:new Date().toISOString()};
}

export function profileForJob(profile,brief){
  if(!profile?.enabled||brief.useStyleProfile===false)return null;
  return structuredClone({id:profile.id,revision:profile.revision,principles:profile.principles,avoid:profile.avoid,updatedAt:profile.updatedAt});
}

export function styleEvidence(story){
  if(story.deletedAt||(!story.publications?.length&&story.status!=='ready'))throw new AppError('Chỉ phân tích bài đã đánh dấu Sẵn sàng hoặc đã đăng.');
  const publication=story.publications?.at(-1);
  const approved=story.status==='ready'?story:publication.snapshot;
  const lastAI=[...story.versions].reverse().find(v=>['generation','revision'].includes(v.origin)&&v.data.posts?.length);
  const manualFeedback=[...story.versions].reverse().filter(v=>v.origin==='manual'&&v.feedback).slice(0,3).map(v=>v.feedback);
  const result=publication?[...(story.results||[])].reverse().find(r=>r.publicationId===publication.id&&!r.deletedAt):null;
  return {storyId:story.id,title:approved.title,posts:approved.posts,approvedAt:publication?.publishedAt||story.updatedAt,priorAIDraft:lastAI?.data.posts||[],manualFeedback,traction:result?{scope:publication.scope,recordedAt:result.recordedAt,metrics:result.metrics,learning:result.learning,next:result.next}:null};
}

export function validateStyleSuggestion(value){
  if(!value||typeof value!=='object'||typeof value.propose!=='boolean')throw new AppError('AI trả đề xuất giọng viết không hợp lệ.',502,'AI_FORMAT');
  if(!value.propose)return null;
  if(!['principle','avoid','hypothesis'].includes(value.category))throw new AppError('Loại đề xuất không hợp lệ.',502,'AI_FORMAT');
  return {category:value.category,principle:text(value.principle,'đề xuất',500,true),evidence:text(value.evidence,'bằng chứng',1000,true),caution:text(value.caution,'giới hạn',700)};
}

export function acceptStyleSuggestion(data,suggestionId,profileRevision,action){
  const suggestion=data.styleSuggestions.find(item=>item.id===suggestionId);
  if(!suggestion)throw new AppError('Không tìm thấy đề xuất.',404,'NOT_FOUND');
  if(suggestion.status!=='pending')throw new AppError('Đề xuất đã được xử lý.',409,'CONFLICT');
  if(!['accept','reject'].includes(action))throw new AppError('Thao tác không hợp lệ.');
  if(action==='accept'){
    if(!Number.isInteger(profileRevision)||profileRevision!==data.styleProfile.revision)throw new AppError('Profile đã đổi ở tab khác. Tải lại trước khi duyệt đề xuất.',409,'CONFLICT');
    const key={principle:'principles',avoid:'avoid',hypothesis:'hypotheses'}[suggestion.category];
    const values={enabled:data.styleProfile.enabled,principles:[...data.styleProfile.principles],avoid:[...data.styleProfile.avoid],hypotheses:[...data.styleProfile.hypotheses]};
    if(values[key].some(item=>item.toLocaleLowerCase('vi')===suggestion.principle.toLocaleLowerCase('vi')))throw new AppError('Nguyên tắc này đã có trong profile.',409,'CONFLICT');
    values[key].push(suggestion.principle);
    const prior=structuredClone(data.styleProfile);data.styleProfile=updateStyleProfile(prior,{revision:profileRevision,...values});data.styleProfileVersions.push(prior);
  }
  suggestion.status=action==='accept'?'accepted':'rejected';suggestion.reviewedAt=new Date().toISOString();suggestion.profileRevisionAfter=action==='accept'?data.styleProfile.revision:null;
  return {suggestion,styleProfile:data.styleProfile};
}

const words=value=>(String(value||'').toLocaleLowerCase('vi').match(/[\p{L}\p{N}]+/gu)||[]);
export function copyWarnings(draft,stories,storyId){
  const written=words(draft),warnings=[];
  if(written.length<12)return warnings;
  for(const source of stories){
    if(source.id===storyId||source.deletedAt||(!source.publications?.length&&source.status!=='ready'))continue;
    const original=source.publications?.at(-1)?.snapshot?.posts||source.posts||[];
    const old=words(original.join(' '));if(old.length<12)continue;
    const spans=new Set();
    for(let i=0;i<=old.length-12;i++){const chunk=old.slice(i,i+12);if(chunk.join(' ').length>=45)spans.add(chunk.join(' '))}
    let overlap='';
    for(let i=0;i<=written.length-12;i++){const chunk=written.slice(i,i+12).join(' ');if(spans.has(chunk)){overlap=chunk;break}}
    if(overlap)warnings.push(`Có 12 từ liên tiếp gần như trùng bài “${source.title}”: “${overlap}…”. Kiểm tra trước khi đánh dấu Sẵn sàng.`);
    if(warnings.length>=3)break;
  }
  return warnings;
}
