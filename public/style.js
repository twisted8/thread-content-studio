let styleDirty=false,styleSaving=false,styleEditingRevision=null;
const styleLines=id=>document.getElementById(id).value.split('\n').map(x=>x.trim()).filter(Boolean);
function styleValues(){return {enabled:document.getElementById('style-enabled').checked,principles:styleLines('style-principles'),avoid:styleLines('style-avoid'),hypotheses:styleLines('style-hypotheses')}}
function styleChanged(){
  if(!styleProfile)return;
  const current={enabled:styleProfile.enabled,principles:styleProfile.principles,avoid:styleProfile.avoid,hypotheses:styleProfile.hypotheses};
  styleDirty=JSON.stringify(styleValues())!==JSON.stringify(current);
  const conflict=styleEditingRevision!==styleProfile.revision;
  document.getElementById('style-save').disabled=!styleDirty||styleSaving||conflict;
  document.getElementById('style-discard').disabled=!styleDirty||styleSaving;
  document.getElementById('style-save-state').textContent=conflict?'Profile đã đổi ở tab khác · hủy thay đổi để tải bản mới':styleDirty?'Chưa lưu thay đổi':'Đã lưu';
}
function renderStyleProfile(){
  if(!styleProfile)return;
  const p=styleProfile;
  document.getElementById('style-status').textContent=p.enabled?'Đang áp dụng':'Đang tắt';
  document.getElementById('style-version').textContent='Phiên bản '+p.revision+' · cập nhật '+new Date(p.updatedAt).toLocaleString('vi-VN');
  if(!styleDirty&&!styleSaving){
    document.getElementById('style-enabled').checked=p.enabled;
    for(const [id,key] of [['style-principles','principles'],['style-avoid','avoid'],['style-hypotheses','hypotheses']])document.getElementById(id).value=p[key].join('\n');
    styleEditingRevision=p.revision;
    styleChanged();
  }else if(styleEditingRevision!==p.revision){document.getElementById('style-save-state').textContent='Profile đã đổi ở tab khác · hủy thay đổi để tải bản mới';}
  const sources=document.getElementById('style-sources');sources.replaceChildren();
  if(!p.sourceStoryIds.length){const note=document.createElement('p');note.textContent='Profile mới bắt đầu trống. Nhập nguyên tắc rồi bật, hoặc phân tích bài đã duyệt để nhận đề xuất.';sources.append(note)}
  for(const id of p.sourceStoryIds){const s=stories.find(item=>item.id===id);if(!s)continue;const card=document.createElement('div');card.className='style-source';const title=document.createElement('strong');title.textContent=s.title;const detail=document.createElement('span');const metric=s.results?.find(r=>!r.deletedAt)?.metrics;detail.textContent=metric?.views!=null?Number(metric.views).toLocaleString('vi-VN')+' views · chỉ là tín hiệu, không phải quy tắc':'Bài gốc đã lưu';card.append(title,detail);sources.append(card)}
  const history=document.getElementById('style-history-list');history.replaceChildren();const versions=[...styleProfileVersions].reverse();document.getElementById('style-history-count').textContent='('+versions.length+')';for(const v of versions){const item=document.createElement('p');item.textContent='v'+v.revision+' · '+new Date(v.updatedAt).toLocaleString('vi-VN')+' · '+(v.enabled?'Đang bật':'Đã tắt');history.append(item)}
}
function discardStyle(){if(!styleDirty)return;styleDirty=false;renderStyleProfile()}
async function saveStyle(){
  if(!styleDirty||styleSaving)return;
  const values=styleValues();
  if(values.enabled&&!values.principles.length){document.getElementById('style-save-state').textContent='Cần ít nhất một nguyên tắc để bật profile';document.getElementById('style-principles').focus();return}
  styleSaving=true;document.getElementById('style-save').disabled=true;document.getElementById('style-discard').disabled=true;
  try{const old=styleProfile;const response=await api('/api/style-profile',{method:'PUT',body:{revision:styleEditingRevision,...values}});styleProfile=response.styleProfile;styleProfileVersions.push(old);styleDirty=false;styleEditingRevision=styleProfile.revision;renderStyleProfile();renderFormState();notice('Đã lưu Giọng viết v'+styleProfile.revision+'. Bài cũ và các lần AI đang chạy không đổi.')}
  catch(e){document.getElementById('style-save-state').textContent=e.code==='CONFLICT'?'Profile đã đổi ở tab khác · hủy thay đổi để tải bản mới':e.message;showError(e)}
  finally{styleSaving=false;styleChanged()}
}
window.renderStyleProfile=renderStyleProfile;
const styleCategory={principle:'Nguyên tắc',avoid:'Điều cần tránh',hypothesis:'Giả thuyết'};
function renderStyleLearning(){
  const select=document.getElementById('style-source-select');if(!select)return;
  const previous=select.value;select.replaceChildren();
  const eligible=stories.filter(s=>!s.deletedAt&&(s.status==='ready'||s.publications?.length));
  for(const s of eligible){const option=document.createElement('option');option.value=s.id;option.textContent=s.title;select.append(option)}
  if(eligible.some(s=>s.id===previous))select.value=previous;
  const running=jobs.find(j=>j.kind==='style'&&j.status==='running');
  select.disabled=!eligible.length||!!running;
  document.getElementById('style-analyze').disabled=!eligible.length||!!running||styleSaving;
  const last=[...jobs].reverse().find(j=>j.kind==='style');
  document.getElementById('style-analysis-state').textContent=running?'Đang phân tích “'+(stories.find(s=>s.id===running.storyId)?.title||'bài đã chọn')+'”…':last?.status==='failed'?last.error:last?.status==='completed'?last.stage:eligible.length?'Chỉ chạy khi bạn bấm Phân tích bài.':'Chưa có bài Sẵn sàng hoặc đã đăng.';
  const box=document.getElementById('style-suggestions');box.replaceChildren();
  for(const item of [...styleSuggestions].reverse().slice(0,12)){
    const card=document.createElement('article');card.className='style-suggestion';
    const head=document.createElement('div');head.className='style-suggestion-head';const badge=document.createElement('span');badge.className='badge pink-badge';badge.textContent=styleCategory[item.category]||item.category;const status=document.createElement('span');status.className='text-xs muted';status.textContent=item.status==='pending'?'Chờ bạn duyệt':item.status==='accepted'?'Đã thêm vào profile':'Đã bỏ qua';head.append(badge,status);card.append(head);
    const title=document.createElement('h4');title.textContent=item.principle;card.append(title);
    const source=stories.find(s=>s.id===item.sourceStoryId);const evidence=document.createElement('p');evidence.textContent='Từ “'+(source?.title||'bài đã duyệt')+'”: '+item.evidence;card.append(evidence);
    if(item.caution){const caution=document.createElement('p');caution.textContent='Giới hạn: '+item.caution;card.append(caution)}
    if(item.status==='pending'){const actions=document.createElement('div');actions.className='style-suggestion-actions';const reject=document.createElement('button');reject.className='btn secondary';reject.textContent='Bỏ qua';reject.onclick=()=>reviewStyleSuggestion(item.id,'reject');const accept=document.createElement('button');accept.className='btn primary';accept.textContent='Thêm vào profile';accept.onclick=()=>reviewStyleSuggestion(item.id,'accept');actions.append(reject,accept);card.append(actions)}
    box.append(card);
  }
}
async function analyzeStyle(){
  if(styleDirty){notice('Lưu hoặc hủy thay đổi profile trước khi phân tích.');return}
  const id=document.getElementById('style-source-select').value,s=stories.find(item=>item.id===id);if(!s)return;
  document.getElementById('style-analyze').disabled=true;
  try{const result=await api('/api/jobs',{method:'POST',body:{storyId:s.id,revision:s.revision,kind:'style'}});replaceStory(result.story);upsertJob(result.job);renderStyleLearning();renderList();notice('Đang phân tích bài; đề xuất sẽ xuất hiện ở đây khi hoàn tất.')}
  catch(e){showError(e);renderStyleLearning()}
}
async function reviewStyleSuggestion(id,action){
  if(styleDirty){notice('Lưu hoặc hủy thay đổi profile trước khi duyệt đề xuất.');return}
  try{const prior=styleProfile;const result=await api('/api/style-suggestions/'+id,{method:'PATCH',body:{action,profileRevision:styleProfile.revision}});if(action==='accept')styleProfileVersions.push(prior);styleProfile=result.styleProfile;const i=styleSuggestions.findIndex(item=>item.id===id);if(i>=0)styleSuggestions[i]=result.suggestion;renderStyleProfile();renderStyleLearning();renderFormState();notice(action==='accept'?'Đã thêm đề xuất vào Giọng viết v'+styleProfile.revision+'.':'Đã bỏ qua đề xuất.')}
  catch(e){showError(e)}
}
window.renderStyleLearning=renderStyleLearning;
window.activateStyle=()=>{renderStyleProfile();renderStyleLearning()};
window.styleHasUnsaved=()=>styleDirty;
window.styleCanLeave=()=>{if(styleSaving)return false;if(!styleDirty)return true;if(!confirm('Profile có thay đổi chưa lưu. Bỏ thay đổi và tiếp tục?'))return false;discardStyle();return true};
