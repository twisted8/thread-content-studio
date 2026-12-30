const publishPanel=()=>document.getElementById('publish-panel');
const publishDialog=()=>document.getElementById('publish-dialog');
const terminal=new Set(['completed','partial','failed','uncertain']);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const publishedCount=job=>job.posts.filter(post=>post.state==='published').length;
let pendingPublish=null;

function latestPublishJob(storyId,versionId){return [...publishJobs].reverse().find(job=>job.storyId===storyId&&job.versionId===versionId)}
function unresolvedOlderJob(storyId,versionId){return [...publishJobs].reverse().find(job=>job.storyId===storyId&&job.versionId!==versionId&&['partial','uncertain'].includes(job.status))}
function versionName(current,versionId){const index=current.versions.findIndex(version=>version.id===versionId);return index<0?'Phiên bản cũ':'Phiên bản '+(index+1)}
function setPublishResult(result){replaceStory(result.story);upsertPublishJob(result.job);renderList();renderStory()}
function publishButton(text='Đăng lên Threads'){
  const button=document.createElement('button');button.id='publish-button';button.className='btn primary';button.type='button';button.innerHTML='<iconify-icon icon="lucide:send"></iconify-icon><span></span>';button.querySelector('span').textContent=text;button.onclick=openPublishDialog;return button;
}
function accountLine(){
  const wrap=document.createElement('div'),line=document.createElement('p');line.className='publish-account';line.innerHTML='<span class="publish-account-dot" aria-hidden="true"></span><span></span>';line.lastElementChild.textContent=threadsStatus?.connected?'Kết nối @'+threadsStatus.username:'Chưa kết nối Threads';wrap.append(line);if(threadsStatus?.connected&&Number.isFinite(threadsStatus.expiresAt)){const expiry=document.createElement('p');expiry.className='publish-credential-meta';expiry.textContent='Token đến '+new Date(threadsStatus.expiresAt*1000).toLocaleDateString('vi-VN')+(threadsStatus.refreshed?' · vừa làm mới':'');wrap.append(expiry)}return wrap;
}
function cardShell(){
  const box=document.createElement('section');box.className='surface publish-card';const head=document.createElement('div');head.className='publish-card-head';const identity=document.createElement('div');const label=document.createElement('p');label.className='mini-label text-[#A72F67]';label.textContent='Đăng trực tiếp';identity.append(label,accountLine());head.append(identity);box.append(head);return {box,head};
}
function message(title,copy,kind=''){
  const body=document.createElement('div');body.className='publish-state '+kind;const heading=document.createElement('h3');heading.textContent=title;const paragraph=document.createElement('p');paragraph.textContent=copy;body.append(heading,paragraph);return body;
}
function reconciliationActions(job,state){
  const post=job.posts.find(item=>item.state==='uncertain'),context=document.createElement('div');context.className='publish-reconcile-context';const meta=document.createElement('p');meta.className='publish-reconcile-meta';const postLabel=post?.index===0?'Thread chính':'Sub-thread '+post?.index;meta.textContent=[postLabel,publishedCount(job)+'/'+job.posts.length+' đã xác nhận',job.target?.username?'@'+job.target.username:'',job.updatedAt?new Date(job.updatedAt).toLocaleString('vi-VN'):null].filter(Boolean).join(' · ');const text=document.createElement('blockquote');text.textContent=post?.text||'Không đọc được snapshot của post cần đối soát.';context.append(meta,text);state.append(context);
  const absent=document.createElement('button');absent.className='btn secondary';absent.type='button';absent.textContent='Đã kiểm tra: chưa đăng';absent.dataset.reconcilePublish=job.id;absent.onclick=()=>reconcilePublish(job.id,'absent');
  const published=document.createElement('button');published.className='btn secondary';published.type='button';published.textContent='Đã xuất hiện · nhập ID';published.dataset.reconcilePublish=job.id;published.onclick=()=>reconcilePublish(job.id,'published');
  const actions=document.createElement('div');actions.className='publish-reconcile-actions';actions.append(absent,published);state.append(actions);
}
function renderPublishing(){
  const panel=publishPanel(),current=story();if(!panel)return;panel.replaceChildren();
  if(!current||current.deletedAt||current.status!=='ready'){panel.classList.add('hidden');return}
  panel.classList.remove('hidden');const {box,head}=cardShell(),versionId=current.versions.at(-1)?.id,job=latestPublishJob(current.id,versionId),older=unresolvedOlderJob(current.id,versionId);
  if(!threadsStatus?.connected){box.append(message('Chưa thể đăng',threadsStatus?.error||'Kết nối lại tài khoản Threads trên máy này rồi tải lại trang.','warning'));panel.append(box);return}
  if(threadsStatus.warning){const warning=document.createElement('p');warning.className='publish-credential-warning';warning.textContent=threadsStatus.warning;box.append(warning)}
  if(!job&&older){const done=publishedCount(older),total=older.posts.length,state=older.status==='partial'?message(versionName(current,older.versionId)+' · '+done+'/'+total+' đã xác nhận','Lần đăng dở thuộc phiên bản cũ. Hoàn tất phần còn lại trước khi đăng phiên bản hiện tại.','warning'):message(versionName(current,older.versionId)+' · cần kiểm tra','Mở Threads và kiểm tra post cuối, sau đó ghi lại kết quả đối soát bên dưới. Tool không tự đăng lại.','danger');if(older.status==='partial'){const button=document.createElement('button');button.className='btn primary';button.type='button';button.textContent=done===total?'Hoàn tất ghi nhận':'Đăng tiếp phần còn lại';button.dataset.resumePublish=older.id;button.onclick=()=>resumePublish(older.id);state.append(button)}else reconciliationActions(older,state);box.append(state);panel.append(box);syncPublishingLocks();return}
  if(!job){head.append(publishButton());panel.append(box);syncPublishingLocks();return}
  const done=publishedCount(job),total=job.posts.length;
  if(job.status==='publishing'||job.status==='queued'){
    box.append(job.rootPhase==='processing'?message('Threads đang xử lý video…','Container đã được lưu. Giữ cửa sổ này mở; tool sẽ đăng ngay khi video sẵn sàng.','progress'):message('Đang đăng '+done+'/'+total+'…','Giữ cửa sổ này mở. Các post đang được đăng lần lượt.','progress'));
    const progress=document.createElement('div');progress.className='publish-progress';progress.setAttribute('role','progressbar');progress.setAttribute('aria-valuemin','0');progress.setAttribute('aria-valuemax',String(total));progress.setAttribute('aria-valuenow',String(done));const bar=document.createElement('span');bar.style.width=(total?done/total*100:0)+'%';progress.append(bar);box.append(progress);
  }else if(job.status==='completed'){
    const state=message('Đã đăng đủ '+total+'/'+total,'Phiên bản này đã được ghi nhận trong Kết quả.','success');
    if(job.rootPermalink){const link=document.createElement('a');link.className='publish-link';link.href=job.rootPermalink;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Mở bài trên Threads ↗';state.append(link)}
    if(job.warning){const warning=document.createElement('p');warning.className='publish-inline-warning';warning.textContent=job.warning;state.append(warning)}box.append(state);
  }else if(job.status==='partial'){
    const completeOnly=done===total,state=message(done+'/'+total+' đã xác nhận',completeOnly?'Các post đã được đối soát. Hoàn tất để lưu kết quả và lấy link thread.':'Phần đã xác nhận được giữ nguyên. Chỉ các post còn lại sẽ được đăng tiếp.','warning');const button=document.createElement('button');button.className='btn primary';button.type='button';button.textContent=completeOnly?'Hoàn tất ghi nhận':'Đăng tiếp phần còn lại';button.dataset.resumePublish=job.id;button.onclick=()=>resumePublish(job.id);state.append(button);box.append(state);
  }else if(job.status==='uncertain'){
    const state=message('Cần kiểm tra trước khi tiếp tục','Mở Threads và kiểm tra post cuối, sau đó ghi lại kết quả đối soát bên dưới. Tool sẽ không tự đăng lại.','danger');reconciliationActions(job,state);box.append(state);
  }else{
    const state=message('Chưa đăng được',job.error||'Chưa có post nào được xác nhận là đã đăng. Kiểm tra nội dung rồi thử lại.','danger');state.append(publishButton('Thử đăng lại'));box.append(state);
  }
  panel.append(box);syncPublishingLocks();
}
function syncPublishingLocks(){
  const current=story(),locked=busy||!!edit||!!current?.activeJob||!!current?.activePublishJob;
  document.getElementById('publish-button')?.toggleAttribute('disabled',locked);
  document.querySelectorAll('[data-resume-publish],[data-reconcile-publish]').forEach(button=>button.disabled=locked);
}
function syncMediaConfirm(message=''){
  const confirm=document.getElementById('publish-confirm'),state=document.getElementById('publish-media-state'),request=pendingPublish,queue=request?.queue,items=request?.queueItems||[],queueError=request?.queueError||queue?.error?.()||'',previewErrors=request?.previewErrors?.size||0;
  const ready=Boolean(queue?.ready()&&!previewErrors);if(confirm)confirm.disabled=!ready;
  if(!state)return;
  const uploading=items.filter(item=>['queued','checking','signing','uploading'].includes(item.status)).length,failed=items.filter(item=>item.status==='error').length;
  state.textContent=message||queueError||(failed?`${failed} media chưa upload được. Thử lại hoặc xóa media lỗi.`:uploading?`Đang chuẩn bị ${uploading} media…`:!items.length?'Cần ít nhất 1 media cho post gốc.':previewErrors?'Có media không tải được preview. Xóa media đó hoặc thử lại.':`${items.length} media đã sẵn sàng.`);
  state.classList.toggle('error',Boolean(queueError||failed||(!items.length&&request?.previewLoaded)||previewErrors));
}
function mediaBytes(value){const bytes=Number(value)||0;if(bytes<1)return '';if(bytes<1024)return bytes+' B';if(bytes<1024*1024)return (bytes/1024).toFixed(bytes<10*1024?1:0)+' KB';if(bytes<1024*1024*1024)return (bytes/(1024*1024)).toFixed(bytes<10*1024*1024?1:0)+' MB';return (bytes/(1024*1024*1024)).toFixed(1)+' GB'}
function renderPublishMedia(items=[],queueError=''){
  const request=pendingPublish,list=document.getElementById('publish-media-list'),count=document.getElementById('publish-media-count');if(!request||!list)return;
  request.queueItems=items;request.queueError=queueError;request.previewErrors=new Set();list.replaceChildren();if(count)count.textContent=items.length+'/20 media';
  items.forEach((item,index)=>{
    const card=document.createElement('article');card.className='publish-media-item';card.dataset.mediaCard='';card.dataset.status=item.status;card.dataset.type=item.type;card.dataset.file=item.fileName;card.draggable=true;
    const preview=document.createElement('div');preview.className='publish-media-thumb';let visual;
    if(item.type==='video'){visual=document.createElement('video');visual.muted=true;visual.controls=true;visual.playsInline=true;visual.preload='metadata';visual.src=item.localUrl||item.url;visual.setAttribute('aria-label','Preview '+item.fileName)}else{visual=document.createElement('img');visual.alt=item.altText||'';visual.src=item.localUrl||item.url}
    visual.dataset.mediaPreview='';preview.append(visual);
    if(item.status==='ready'){
      request.previewErrors.add(item.id);
      const loaded=()=>{if(pendingPublish!==request)return;request.previewErrors.delete(item.id);syncMediaConfirm()};
      visual.addEventListener(item.type==='video'?'loadedmetadata':'load',loaded);visual.addEventListener('error',()=>{if(pendingPublish!==request)return;request.previewErrors.add(item.id);syncMediaConfirm()});
      if(item.type==='image'&&visual.complete&&visual.naturalWidth)loaded();
    }
    const body=document.createElement('div');body.className='publish-media-body';const top=document.createElement('div');top.className='publish-media-item-head';const identity=document.createElement('div');const title=document.createElement('strong');title.textContent=item.fileName;const meta=document.createElement('span'),size=mediaBytes(item.bytes);meta.textContent=[index+1,item.type==='video'?'Video':'Ảnh',size,item.status==='ready'?'Sẵn sàng':item.status==='error'?'Có lỗi':item.status==='uploading'?item.progress+'%':'Đang chuẩn bị'].filter(Boolean).join(' · ');identity.append(title,meta);top.append(identity);
    const controls=document.createElement('div');controls.className='publish-media-item-actions';
    const control=(label,icon,handler,disabled=false)=>{const button=document.createElement('button');button.type='button';button.className='publish-media-icon';button.setAttribute('aria-label',label);button.innerHTML=`<iconify-icon icon="lucide:${icon}"></iconify-icon>`;button.disabled=disabled;button.onclick=handler;return button};
    controls.append(control('Đưa '+item.fileName+' lên','arrow-up',()=>request.queue.move(item.id,-1),index===0),control('Đưa '+item.fileName+' xuống','arrow-down',()=>request.queue.move(item.id,1),index===items.length-1),control('Xóa '+item.fileName,'trash-2',()=>request.queue.remove(item.id)));top.append(controls);body.append(top);
    if(item.status==='uploading'){const progress=document.createElement('div');progress.className='publish-media-upload-progress';progress.innerHTML='<span></span>';progress.firstElementChild.style.width=item.progress+'%';body.append(progress)}
    if(item.error){const error=document.createElement('p');error.className='publish-media-error';error.textContent=item.error;body.append(error);if(item.status==='error'&&item.bytes){const retry=document.createElement('button');retry.type='button';retry.className='btn secondary publish-media-retry';retry.textContent='Thử lại';retry.setAttribute('aria-label','Thử lại '+item.fileName);retry.onclick=()=>request.queue.retry(item.id);body.append(retry)}}
    if(item.type==='image'){const label=document.createElement('label');label.className='publish-media-alt';label.textContent='Alt text';const input=document.createElement('input');input.className='field';input.maxLength=1000;input.value=item.altText||'';input.dataset.mediaAlt='';input.setAttribute('aria-label','Alt text '+item.fileName);input.oninput=()=>request.queue.setAltText(item.id,input.value);label.append(input);body.append(label)}
    card.addEventListener('dragstart',event=>event.dataTransfer?.setData('text/plain',item.id));card.addEventListener('dragover',event=>event.preventDefault());card.addEventListener('drop',event=>{event.preventDefault();const source=event.dataTransfer?.getData('text/plain'),from=items.findIndex(value=>value.id===source);if(from>=0)request.queue.move(source,index-from)});
    card.append(preview,body);list.append(card)
  });
  syncMediaConfirm();
}
async function openPublishDialog(){
  const current=story();if(!current||current.status!=='ready'||busy||edit||current.activeJob||current.activePublishJob||!threadsStatus?.connected)return;
  const request={storyId:current.id,revision:current.revision,versionId:current.versions.at(-1)?.id,previewLoaded:false,queue:null,queueItems:[],queueError:'',previewErrors:new Set()};pendingPublish=request;
  document.getElementById('publish-dialog-account').textContent='@'+threadsStatus.username;
  document.getElementById('publish-dialog-version').textContent='Phiên bản '+current.versions.length;
  document.getElementById('publish-dialog-count').textContent=current.posts.length+' posts';
  const caption=document.getElementById('publish-dialog-caption'),input=document.getElementById('publish-media-input'),add=document.getElementById('publish-add-media');caption.textContent='Đang tải nội dung đã duyệt…';document.getElementById('publish-media-list').replaceChildren();input.disabled=true;add.disabled=true;request.queue=new window.ThreadMediaUpload.Queue({api,onChange:(items,error)=>{if(pendingPublish===request)renderPublishMedia(items,error)}});input.onchange=()=>{request.queue.addFiles(input.files);input.value=''};add.onclick=()=>input.click();syncMediaConfirm('Đang kiểm tra media đã duyệt…');
  publishDialog().showModal();
  try{
    const preview=await api('/api/stories/'+current.id+'/publish-preview?revision='+current.revision);
    if(pendingPublish!==request||!publishDialog()?.open)return;
    Object.assign(request,preview,{queue:request.queue,previewLoaded:true});caption.textContent=preview.rootText;const media=Array.isArray(preview.media)?preview.media:[{type:'image',url:preview.imageUrl,altText:preview.altText||''}];request.queue.loadApproved(media);input.disabled=false;add.disabled=false;
  }catch(error){if(pendingPublish===request){request.previewLoaded=true;request.queueError=error.message||'Không lấy được media đã duyệt.';syncMediaConfirm()}}
}
function closePublishDialog(){const request=pendingPublish;pendingPublish=null;request?.queue?.destroy();const input=document.getElementById('publish-media-input');if(input){input.onchange=null;input.value=''}publishDialog()?.close()}
async function watchPublishJob(id,{pause=sleep,now=()=>Date.now(),fetchJob=value=>api('/api/publish-jobs/'+value),onResult=setPublishResult,timeoutMs=6*60*1000}={}){
  const deadline=now()+timeoutMs;let attempt=0;
  while(now()<deadline){
    await pause(attempt++===0?150:1000);const result=await fetchJob(id);onResult(result);if(terminal.has(result.job.status))return result;
  }
  throw Error('Chưa nhận được trạng thái cuối của lần đăng. Tải lại trang để kiểm tra.')
}
function confirmPublish(){
  const current=story(),approved=pendingPublish;if(!current||!approved||!publishDialog()?.open)return;
  if(!approved.queue?.ready()||approved.previewErrors?.size){syncMediaConfirm('Media chưa sẵn sàng nên chưa thể đăng.');return}
  if(current.id!==approved.storyId||current.revision!==approved.revision||current.versions.at(-1)?.id!==approved.versionId){closePublishDialog();notice('Bài đã thay đổi. Mở lại xác nhận để xem đúng phiên bản trước khi đăng.');return}
  const media=approved.queue.orderedMedia();closePublishDialog();perform(async()=>{const result=await api('/api/stories/'+approved.storyId+'/publish',{method:'POST',body:{revision:approved.revision,media}});setPublishResult(result);await watchPublishJob(result.job.id);notice('Đã cập nhật trạng thái đăng Threads.')})
}
function resumePublish(id){
  perform(async()=>{const result=await api('/api/publish-jobs/'+id+'/resume',{method:'POST',body:{}});setPublishResult(result);await watchPublishJob(id);notice('Đã cập nhật trạng thái đăng Threads.')})
}
function reconcilePublish(id,outcome){
  let remoteId;
  if(outcome==='published'){remoteId=prompt('Dán Threads post ID của post đã xuất hiện. ID này được lưu để nối đúng sub-thread.');if(!remoteId?.trim())return}
  perform(async()=>{const result=await api('/api/publish-jobs/'+id+'/reconcile',{method:'POST',body:{outcome,remoteId}});setPublishResult(result);notice(outcome==='published'?'Đã ghi nhận post xuất hiện trên Threads.':'Đã ghi nhận post chưa xuất hiện. Chỉ phần chưa đăng mới được thử lại.')})
}

Object.assign(window,{renderPublishing,syncPublishingLocks,openPublishDialog,closePublishDialog,confirmPublish,resumePublish,reconcilePublish,watchPublishJob});
publishDialog()?.addEventListener('cancel',event=>{event.preventDefault();closePublishDialog()});
renderPublishing();
