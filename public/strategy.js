(()=>{
const byId=id=>document.getElementById(id);
const TYPES={strategy:'Chiến lược',line:'Tuyến nội dung',angle:'Content angle',branch:'Nhánh triển khai'};
const NEXT={strategy:['line'],line:['line','angle'],angle:['branch'],branch:['branch']};
let strategies=[],stories=[],strategy=null,selectedId='strategy-root',editing=null,busy=false,loaded=false,zoom=1,deleteId=null,undoSnapshot=null,fullscreen=false;

const escapeHtml=value=>String(value||'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const clone=value=>structuredClone(value);

async function request(url,options={}){
  let response;
  try{response=await fetch(url,{...options,headers:options.body?{'Content-Type':'application/json'}:{},body:options.body?JSON.stringify(options.body):undefined,cache:'no-store'})}
  catch{const error=Error('Không kết nối được tool. Cây nội dung đã lưu vẫn được giữ.');error.network=true;throw error}
  let value;try{value=await response.json()}catch{throw Error('Tool trả dữ liệu cây không hợp lệ.')}
  if(!response.ok){const error=Error(value.error||'Thao tác chưa hoàn tất.');error.code=value.code;error.status=response.status;throw error}
  return value;
}

function showError(error){if(window.showError)window.showError(error);else alert(error.message||String(error))}
function toast(message,action,actionText){if(window.notice)window.notice(message,action,actionText);}
function find(id,node=strategy,parent=null,path=[]){if(!node)return null;if(node.id===id)return{node,parent,path:[...path,node]};for(const child of node.children||[]){const result=find(id,child,node,[...path,node]);if(result)return result}return null}
function allNodes(node=strategy,result=[]){if(!node)return result;result.push(node);for(const child of node.children||[])allNodes(child,result);return result}
function descendantCount(node){return(node.children||[]).reduce((sum,child)=>sum+1+descendantCount(child),0)}
function typeLabel(node,parent){return node.type==='line'&&parent?.type==='line'?'Tuyến phụ':TYPES[node.type]}

function storiesOf(id){return stories.filter(item=>!item.deletedAt&&item.strategyNodeId===id)}
function storyCount(node){return storiesOf(node.id).length+(node.children||[]).reduce((sum,child)=>sum+storyCount(child),0)}
function storyState(item){return item.publications?.length?{label:'đã đăng',cls:'posted'}:item.status==='ready'?{label:'sẵn sàng',cls:'ready'}:{label:'bản nháp',cls:'draft'}}
function storyListHtml(list,emptyCopy){
  if(!list.length)return `<p class="strategy-empty-copy">${emptyCopy}</p>`;
  return '<ul class="strategy-story-list">'+list.map(item=>{const state=storyState(item);return `<li><button type="button" class="strategy-story-link" data-open-story="${item.id}" title="Mở bài trong Production Log"><span class="strategy-story-dot ${state.cls}"></span><span class="strategy-story-title">${escapeHtml(item.title)}</span><span class="strategy-story-state">${state.label}</span><iconify-icon icon="lucide:arrow-up-right" class="strategy-story-arrow"></iconify-icon></button></li>`}).join('')+'</ul>';
}
function setSaveState(copy,saving=false){const element=byId('strategy-save-state');element.textContent=copy;element.classList.toggle('saving',saving)}
async function mutate(action,fields={}){
  if(busy||!strategy)return null;
  busy=true;setSaveState('Đang lưu…',true);renderLocks();
  try{
    const result=await request('/api/strategies/'+encodeURIComponent(strategy.id),{method:'PATCH',body:{action,revision:strategy.revision,...fields}});
    strategy=result.strategy;const index=strategies.findIndex(item=>item.id===strategy.id);if(index>=0)strategies[index]=strategy;selectedId=result.nodeId||selectedId;renderPicker();setSaveState('Đã lưu');return result;
  }catch(error){setSaveState('Chưa lưu');showError(error);throw error}
  finally{busy=false;renderTree();renderInspector();renderLocks()}
}

function visibleLayout(){
  let leaf=0,maxDepth=0;const placed=[];
  function walk(node,depth){maxDepth=Math.max(maxDepth,depth);const children=node.collapsed?[]:node.children||[];let y;if(!children.length){y=56+leaf*112;leaf++}else{const values=children.map(child=>walk(child,depth+1));y=(values[0]+values.at(-1))/2}placed.push({node,depth,x:38+depth*280,y});return y}
  walk(strategy,0);
  return{placed,width:Math.max(940,(maxDepth+1)*280+40),height:Math.max(590,leaf*112+100)};
}

function renderTree(){
  if(!strategy)return;
  const layout=visibleLayout(),stage=byId('strategy-stage'),query=byId('strategy-search').value.trim().toLocaleLowerCase('vi');
  stage.style.width=layout.width+'px';stage.style.height=layout.height+'px';stage.style.transform='scale('+zoom+')';
  byId('strategy-nodes').innerHTML=layout.placed.map(({node,x,y})=>{
    const children=node.children?.length||0,match=!query||node.title.toLocaleLowerCase('vi').includes(query);
    return `<div class="strategy-node ${node.id===selectedId?'selected':''} ${node.type==='strategy'?'root-node':''}" data-strategy-node="${node.id}" tabindex="0" role="button" aria-pressed="${node.id===selectedId}" style="left:${x}px;top:${y}px;opacity:${match?1:.28}"><div class="strategy-node-top"><span class="strategy-node-type">${typeLabel(node,find(node.id)?.parent)}</span><span class="strategy-node-status ${node.status==='ready'?'ready':''}" title="${node.status==='ready'?'Có thể viết':'Đang quy hoạch'}"></span></div><div class="strategy-node-title">${escapeHtml(node.title)}</div><div class="strategy-node-foot"><span>${(()=>{const n=storyCount(node);return n?n+' bài':'Chưa có bài'})()}</span>${children?`<span>${node.collapsed?'Mở':'Thu'} cây</span>`:''}</div>${children?`<button class="strategy-collapse" data-strategy-collapse="${node.id}" aria-label="${node.collapsed?'Mở':'Thu'} nhánh">${node.collapsed?'+':'−'}</button>`:''}</div>`;
  }).join('');
  const positioned=new Map(layout.placed.map(item=>[item.node.id,item]));let paths='';
  for(const item of layout.placed)for(const child of item.node.children||[]){if(item.node.collapsed||!positioned.has(child.id))continue;const target=positioned.get(child.id),x1=item.x+220,y1=item.y+42,x2=target.x,y2=target.y+42,middle=x1+(x2-x1)/2,active=selectedId===item.node.id||selectedId===child.id;paths+=`<path class="${active?'active':''}" d="M ${x1} ${y1} C ${middle} ${y1}, ${middle} ${y2}, ${x2} ${y2}"/>`}
  const svg=byId('strategy-links');svg.setAttribute('width',layout.width);svg.setAttribute('height',layout.height);svg.innerHTML=paths;
  byId('strategy-empty').classList.toggle('hidden',strategy.children.length>0);
  document.querySelectorAll('[data-strategy-node]').forEach(element=>{const select=()=>selectNode(element.dataset.strategyNode);element.onclick=event=>{if(!event.target.closest('[data-strategy-collapse]'))select()};element.onkeydown=event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();select()}}});
  document.querySelectorAll('[data-strategy-collapse]').forEach(button=>button.onclick=event=>{event.stopPropagation();toggleCollapse(button.dataset.strategyCollapse)});
}

function selectNode(id){if(editing&&!discardEdit())return;selectedId=id;renderTree();renderInspector();byId('strategy-inspector').classList.add('open')}
function discardEdit(){if(!editing)return true;if(!confirm('Bỏ thay đổi chưa lưu ở node này?'))return false;editing=null;renderInspector();return true}

function parentOptions(node,currentParent){
  if(node.type==='strategy')return'';
  const allowed=node.type==='line'?['strategy','line']:node.type==='angle'?['line']:['angle','branch'];
  const blocked=new Set(node.id?allNodes(node,[]).map(item=>item.id):[]);
  return allNodes().filter(item=>allowed.includes(item.type)&&!blocked.has(item.id)).map(item=>`<option value="${item.id}" ${currentParent&&item.id===currentParent.id?'selected':''}>${escapeHtml(item.title)}</option>`).join('');
}

function viewField(label,value){return `<dt>${label}</dt><dd class="${value?'':'strategy-empty-copy'}">${escapeHtml(value||'Chưa điền')}</dd>`}
function formHtml(node,parent){return `<form class="strategy-edit-form" onsubmit="return false"><label>Tên node<input id="strategy-field-title" class="field" maxlength="160" value="${escapeHtml(node.title)}"></label>${node.type!=='strategy'?`<label>Nằm dưới<select id="strategy-field-parent" class="field">${parentOptions(node,parent)}</select></label>`:''}<label>Mục tiêu<textarea id="strategy-field-objective" class="field" maxlength="2000">${escapeHtml(node.objective||'')}</textarea></label><label>Độc giả<textarea id="strategy-field-audience" class="field" maxlength="1000">${escapeHtml(node.audience||'')}</textarea></label><label>Thông điệp chính<textarea id="strategy-field-message" class="field" maxlength="2000">${escapeHtml(node.message||'')}</textarea></label><label>Ghi chú / fact cần giữ<textarea id="strategy-field-notes" class="field" maxlength="6000">${escapeHtml(node.notes||'')}</textarea></label><label>Trạng thái<select id="strategy-field-status" class="field"><option value="planning" ${node.status==='planning'?'selected':''}>Đang quy hoạch</option><option value="ready" ${node.status==='ready'?'selected':''}>Có thể viết</option></select></label><p id="strategy-form-error" class="form-error hidden" role="alert"></p></form>`}

function renderInspector(){
  if(!strategy)return;
  const found=find(selectedId)||find(strategy.id),node=editing?.node||found.node,parent=editing?.isNew?find(editing.parentId)?.node:found.parent;
  byId('strategy-crumb').textContent=(editing?.isNew?[...(find(editing.parentId)?.path||[]),node]:found.path).map(item=>item.title).join('  /  ');
  byId('strategy-title').textContent=editing?.isNew?'Node mới':node.title;byId('strategy-type').textContent=typeLabel(node,parent);
  if(editing){
    byId('strategy-inspector-body').innerHTML=formHtml(node,parent);
    byId('strategy-actions').innerHTML='<button id="strategy-cancel-edit" class="btn secondary">Hủy</button><button id="strategy-save-edit" class="btn primary">Lưu thay đổi</button>';
    byId('strategy-cancel-edit').onclick=()=>{editing=null;renderInspector()};byId('strategy-save-edit').onclick=saveEdit;renderLocks();return;
  }
  byId('strategy-inspector-body').innerHTML=`<div class="strategy-view-note">Node đang ở chế độ xem. Chọn <strong>Chỉnh sửa</strong> khi muốn thay đổi thông tin.</div><dl class="strategy-detail-list">${viewField('Mục tiêu',node.objective)}${viewField('Độc giả',node.audience)}${viewField('Thông điệp chính',node.message)}${viewField('Ghi chú / fact cần giữ',node.notes)}<dt>Trạng thái</dt><dd>${node.status==='ready'?'Có thể viết':'Đang quy hoạch'}</dd></dl><div class="strategy-stories"><h4>Bài đã viết cho nhánh này<span class="strategy-story-count">${storiesOf(node.id).length}</span></h4>${storyListHtml(storiesOf(node.id),'Chưa có bài nào gắn trực tiếp vào nhánh này. Gắn ở tab Production Log, ô “Thuộc tuyến”.')}</div>${node.type==='strategy'?`<div class="strategy-stories"><h4>Chưa phân tuyến<span class="strategy-story-count">${stories.filter(item=>!item.deletedAt&&!item.strategyNodeId).length}</span></h4>${storyListHtml(stories.filter(item=>!item.deletedAt&&!item.strategyNodeId),'Mọi bài đều đã được gắn tuyến.')}</div>`:''}`;
  const canWrite=['angle','branch'].includes(node.type);
  const addActions=node.type==='line'
    ? '<button id="strategy-add-subline" class="btn secondary strategy-full"><iconify-icon icon="lucide:git-branch-plus"></iconify-icon>Thêm tuyến phụ</button><button id="strategy-add-child" class="btn primary strategy-full"><iconify-icon icon="lucide:plus"></iconify-icon>Thêm content angle</button>'
    : `<button id="strategy-add-child" class="btn primary strategy-full"><iconify-icon icon="lucide:plus"></iconify-icon>Thêm ${TYPES[NEXT[node.type][0]].toLocaleLowerCase('vi')}</button>`;
  byId('strategy-actions').innerHTML=`${addActions}<button id="strategy-edit-node" class="btn secondary"><iconify-icon icon="lucide:pencil"></iconify-icon>Chỉnh sửa</button>${node.type==='strategy'?'<button class="btn secondary" disabled>Node gốc</button>':'<button id="strategy-delete-node" class="btn strategy-danger"><iconify-icon icon="lucide:trash-2"></iconify-icon>Xóa nhánh</button>'}${canWrite?'<button id="strategy-write-node" class="btn secondary strategy-full"><iconify-icon icon="lucide:arrow-up-right"></iconify-icon>Viết bài từ angle này</button>':''}`;
  byId('strategy-add-child').onclick=()=>startCreate(node,NEXT[node.type].at(-1));byId('strategy-edit-node').onclick=()=>startEdit(found);
  if(byId('strategy-add-subline'))byId('strategy-add-subline').onclick=()=>startCreate(node,'line');
  if(byId('strategy-delete-node'))byId('strategy-delete-node').onclick=()=>openDelete(node);
  if(byId('strategy-write-node'))byId('strategy-write-node').onclick=()=>window.startWritingFromStrategy?.(clone(node),found.path.slice(0,-1).map(item=>item.title));
  byId('strategy-inspector-body').querySelectorAll('[data-open-story]').forEach(button=>{button.onclick=()=>window.openStoryFromStrategy?.(button.dataset.openStory)});
  renderLocks();
}

function startCreate(parent,type=NEXT[parent.type]?.[0]){
  if(busy||editing||!NEXT[parent.type]?.includes(type))return;const number=(parent.children.filter(child=>child.type===type).length+1).toString().padStart(2,'0');
  const prefix=type==='line'?(parent.type==='line'?'Tuyến phụ ':'Tuyến nội dung '):type==='angle'?'Content angle ':'Nhánh triển khai ';
  editing={isNew:true,parentId:parent.id,node:{id:'',type,title:prefix+number,objective:'',audience:'',message:'',notes:'',status:'planning',children:[]}};
  renderInspector();byId('strategy-inspector').classList.add('open');requestAnimationFrame(()=>byId('strategy-field-title')?.select());
}
function startEdit(found){if(busy||editing)return;editing={isNew:false,parentId:found.parent?.id||null,node:clone(found.node)};renderInspector();requestAnimationFrame(()=>byId('strategy-field-title')?.focus())}
function readForm(){return{title:byId('strategy-field-title').value.trim(),objective:byId('strategy-field-objective').value.trim(),audience:byId('strategy-field-audience').value.trim(),message:byId('strategy-field-message').value.trim(),notes:byId('strategy-field-notes').value.trim(),status:byId('strategy-field-status').value}}
async function saveEdit(){
  if(!editing||busy)return;const values=readForm(),error=byId('strategy-form-error');if(!values.title){error.textContent='Tên node không được để trống.';error.classList.remove('hidden');byId('strategy-field-title').focus();return}
  const draft=editing,parentId=byId('strategy-field-parent')?.value||null;
  try{if(draft.isNew){await mutate('create',{parentId,type:draft.node.type,values});}else{await mutate('update',{id:draft.node.id,parentId,values});}editing=null;renderTree();renderInspector();toast('Đã lưu node vào Bản đồ Content Angle.')}
  catch{}
}

function openDelete(node){if(busy)return;deleteId=node.id;const count=descendantCount(node);byId('strategy-delete-copy').textContent=count?`“${node.title}” có ${count} node bên dưới. Xóa nhánh này sẽ xóa toàn bộ các node đó.`:`“${node.title}” sẽ bị xóa khỏi cây. Bạn có thể hoàn tác ngay sau đó.`;byId('strategy-delete-dialog').showModal()}
async function confirmDelete(){if(!deleteId||busy)return;undoSnapshot=clone(strategy);const id=deleteId;deleteId=null;byId('strategy-delete-dialog').close();try{await mutate('delete',{id});editing=null;renderTree();renderInspector();toast('Đã xóa cả nhánh.',restoreDeleted,'Hoàn tác')}catch{undoSnapshot=null}}
async function restoreDeleted(){if(!undoSnapshot||busy)return;const snapshot=undoSnapshot;undoSnapshot=null;try{await mutate('replace',{root:snapshot});selectedId='strategy-root';renderTree();renderInspector();toast('Đã khôi phục nhánh.')}catch{undoSnapshot=snapshot}}
async function toggleCollapse(id){if(busy)return;const found=find(id);if(!found)return;try{await mutate('collapse',{id,collapsed:!found.node.collapsed})}catch{}}

function renderLocks(){const locked=busy;['strategy-new','strategy-picker','strategy-add-line','strategy-first-line','strategy-zoom-in','strategy-zoom-out','strategy-fit','strategy-fullscreen'].forEach(id=>{const element=byId(id);if(element)element.disabled=locked});byId('strategy-inspector')?.querySelectorAll('button,input,textarea,select').forEach(element=>{if(element.id!=='strategy-close-inspector')element.disabled=locked})}
function setZoom(value){zoom=Math.max(.65,Math.min(1.2,value));byId('strategy-zoom-label').textContent=Math.round(zoom*100)+'%';renderTree()}
function fitTree(){if(!strategy)return;const canvas=byId('strategy-canvas'),stage=byId('strategy-stage'),width=parseFloat(stage.style.width)||940;setZoom(Math.min(1,(canvas.clientWidth-36)/width));canvas.scrollTo({left:0,top:0,behavior:'smooth'})}
function setFullscreen(next){
  fullscreen=Boolean(next);const workspace=byId('strategy-workspace'),button=byId('strategy-fullscreen'),inspector=byId('strategy-inspector');
  workspace.classList.toggle('fullscreen',fullscreen);document.body.classList.toggle('strategy-fullscreen-active',fullscreen);
  button.setAttribute('aria-pressed',String(fullscreen));button.setAttribute('aria-label',fullscreen?'Thu nhỏ bản đồ':'Mở toàn màn hình');button.title=fullscreen?'Thu nhỏ bản đồ':'Mở toàn màn hình';
  button.querySelector('iconify-icon')?.setAttribute('icon',fullscreen?'lucide:minimize-2':'lucide:maximize-2');
  if(fullscreen)inspector.classList.remove('open');
  requestAnimationFrame(()=>{if(strategy)renderTree()});
}

function renderPicker(){const picker=byId('strategy-picker');picker.replaceChildren();for(const item of strategies)picker.append(new Option(item.title,item.id));picker.value=strategy?.id||''}
function switchStrategy(id){if(strategy?.id===id)return;if(editing&&!discardEdit()){byId('strategy-picker').value=strategy.id;return}const next=strategies.find(item=>item.id===id);if(!next)return;strategy=next;selectedId=strategy.id;zoom=1;byId('strategy-zoom-label').textContent='100%';byId('strategy-search').value='';localStorage.setItem('studio:strategy:selected',strategy.id);renderTree();renderInspector();byId('strategy-canvas').scrollTo({left:0,top:0});byId('strategy-inspector').classList.remove('open')}
function openNewStrategy(){if(busy)return;byId('strategy-new-name').value='';byId('strategy-new-error').classList.add('hidden');byId('strategy-new-dialog').showModal();requestAnimationFrame(()=>byId('strategy-new-name').focus())}
async function createNewStrategy(){const title=byId('strategy-new-name').value.trim(),error=byId('strategy-new-error');if(!title){error.textContent='Nhập tên chiến lược trước khi tạo.';error.classList.remove('hidden');byId('strategy-new-name').focus();return}if(busy)return;busy=true;byId('strategy-confirm-new').disabled=true;try{const result=await request('/api/strategies',{method:'POST',body:{title}});strategies.push(result.strategy);strategy=result.strategy;selectedId=strategy.id;localStorage.setItem('studio:strategy:selected',strategy.id);byId('strategy-new-dialog').close();renderPicker();renderTree();renderInspector();busy=false;startEdit(find(strategy.id));toast('Đã tạo chiến lược mới. Điền thêm thông tin rồi lưu.')}catch(reason){showError(reason)}finally{busy=false;byId('strategy-confirm-new').disabled=false;renderLocks()}}

async function loadStrategy(force=false){
  if(loaded&&!force){renderTree();renderInspector();return}
  byId('strategy-loading').classList.remove('hidden');byId('strategy-stage').classList.add('hidden');
  try{const [result,state]=await Promise.all([request('/api/strategies'),request('/api/state')]);strategies=result.strategies;stories=state.stories||[];const saved=localStorage.getItem('studio:strategy:selected');strategy=strategies.find(item=>item.id===saved)||strategies[0];selectedId=find(selectedId)?selectedId:strategy.id;loaded=true;renderPicker();byId('strategy-loading').classList.add('hidden');byId('strategy-stage').classList.remove('hidden');renderTree();renderInspector();setSaveState('Đã lưu')}
  catch(error){showError(error);byId('strategy-loading').textContent='Không mở được bản đồ. Chuyển tab rồi thử lại.'}
}

window.activateStrategy=()=>loadStrategy(true);
window.strategyCanLeave=()=>{if(editing&&!confirm('Bỏ thay đổi chưa lưu ở node này?'))return false;editing=null;setFullscreen(false);return true};
window.strategyHasUnsaved=()=>Boolean(editing||busy);
byId('strategy-search').oninput=renderTree;
byId('strategy-picker').onchange=event=>switchStrategy(event.target.value);
byId('strategy-new').onclick=openNewStrategy;
byId('strategy-add-line').onclick=()=>strategy&&startCreate(strategy,'line');
byId('strategy-first-line').onclick=()=>strategy&&startCreate(strategy,'line');
byId('strategy-zoom-in').onclick=()=>setZoom(zoom+.1);
byId('strategy-zoom-out').onclick=()=>setZoom(zoom-.1);
byId('strategy-fit').onclick=fitTree;
byId('strategy-fullscreen').onclick=()=>setFullscreen(!fullscreen);
byId('strategy-close-inspector').onclick=()=>{if(discardEdit())byId('strategy-inspector').classList.remove('open')};
byId('strategy-cancel-delete').onclick=()=>{deleteId=null;byId('strategy-delete-dialog').close()};
byId('strategy-confirm-delete').onclick=confirmDelete;
byId('strategy-cancel-new').onclick=()=>byId('strategy-new-dialog').close();
byId('strategy-confirm-new').onclick=createNewStrategy;
byId('strategy-new-name').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();createNewStrategy()}};
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&fullscreen&&!document.querySelector('dialog[open]')){event.preventDefault();setFullscreen(false);byId('strategy-fullscreen').focus()}});
window.addEventListener('resize',()=>{if(strategy)renderTree()});
})();
