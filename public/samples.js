const SAMPLE_GUIDES=[
  {
    title:'Một quan sát cụ thể',count:'3–4 posts',
    takeaway:'Từ một quan sát có nguồn, giúp người đọc biết một việc có thể thử.',
    sections:[
      ['Nguyên liệu của bạn',`Ví dụ giả định để minh họa cách điền, không phải dữ kiện về bạn.

Một cửa hàng nhận nhiều câu hỏi giống nhau về cách chọn kích thước. Đội ngũ muốn viết một bài giải thích các bước kiểm tra trước khi mua.

Khi áp dụng, thay bằng quan sát thật, câu hỏi khách đã hỏi và hướng dẫn đã được xác minh của bạn.`],
      ['Ý bắt buộc giữ','Giữ đúng dữ kiện do người viết cung cấp. Không tự thêm số liệu, kết quả kinh doanh hoặc lời khách hàng.'],
      ['Thêm ngữ cảnh',`Viết cho: người đang cân nhắc mua nhưng chưa biết cách chọn.

Người đọc nhận được: một bước kiểm tra cụ thể trước khi quyết định.`]
    ]
  },
  {
    title:'Một trải nghiệm thật',count:'5–7 posts',
    takeaway:'Kể một tình huống, quyết định và điều học được trong phạm vi bằng chứng có sẵn.',
    sections:[
      ['Nguyên liệu của bạn',`Đây là hướng dẫn thu thập nguyên liệu, không phải câu chuyện đã xảy ra.

Ghi lại một việc bạn đã trực tiếp làm: hoàn cảnh, lựa chọn ban đầu, điều khiến bạn đổi cách làm và kết quả bạn có thể xác nhận.

Nếu chưa có số liệu, mô tả điều đã quan sát; không suy ra tác động doanh thu hoặc hiệu quả chưa được đo.`],
      ['Ý bắt buộc giữ','Sự kiện thật, phần việc bạn thực sự tham gia, giới hạn của kết luận. Ẩn tên và thông tin nhạy cảm nếu chưa được phép công bố.'],
      ['Thêm ngữ cảnh',`Viết cho: người gặp một tình huống tương tự.

Người đọc nhận được: một cách cân nhắc lựa chọn, kèm điều kiện áp dụng và điều chưa biết.`]
    ]
  }
];

let sampleGuideIndex=0;
let sampleGuideTrigger=null;

function sampleGuideElement(id){return document.getElementById(id)}

function openSampleGuide(index=0){
  sampleGuideTrigger=document.activeElement;
  showSampleGuide(index);
  const dialog=sampleGuideElement('sample-guide');
  if(!dialog.open)dialog.showModal();
  requestAnimationFrame(()=>sampleGuideElement('sample-guide-close').focus());
}

function closeSampleGuide(){sampleGuideElement('sample-guide').close()}

function showSampleGuide(index){
  sampleGuideIndex=index;
  const sample=SAMPLE_GUIDES[index];
  for(const [i,id] of ['sample-tab-observation','sample-tab-experience'].entries()){
    const tab=sampleGuideElement(id),selected=i===index;
    tab.classList.toggle('active',selected);
    tab.setAttribute('aria-selected',String(selected));
    tab.tabIndex=selected?0:-1;
  }
  sampleGuideElement('sample-guide-count').textContent=`Mẫu ${index+1} · ${sample.count}`;
  sampleGuideElement('sample-guide-name').textContent=sample.title;
  sampleGuideElement('sample-guide-takeaway').textContent=sample.takeaway;
  const holder=sampleGuideElement('sample-guide-sections');
  holder.replaceChildren();
  for(const [i,[title,value]] of sample.sections.entries()){
    const details=document.createElement('details');
    details.className='sample-guide-section';
    details.open=i<2;
    const summary=document.createElement('summary');
    summary.className='sample-guide-summary';
    const heading=document.createElement('span');
    heading.className='text-sm font-semibold';
    heading.textContent=title;
    const arrow=document.createElement('iconify-icon');
    arrow.className='sample-guide-chevron muted';
    arrow.setAttribute('icon','lucide:chevron-down');
    summary.append(heading,arrow);
    const content=document.createElement('div');
    content.className='sample-guide-content';
    content.textContent=value;
    const actions=document.createElement('div');
    actions.className='sample-guide-actions';
    const copy=document.createElement('button');
    copy.type='button';
    copy.className='btn secondary';
    copy.innerHTML='<iconify-icon icon="lucide:copy"></iconify-icon>Copy phần này';
    copy.onclick=()=>copyText(value);
    actions.append(copy);
    details.append(summary,content,actions);
    holder.append(details);
  }
}

const sampleGuideDialog=sampleGuideElement('sample-guide');
sampleGuideDialog.addEventListener('click',event=>{
  const rect=sampleGuideDialog.getBoundingClientRect();
  if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)closeSampleGuide();
});
sampleGuideDialog.addEventListener('close',()=>{
  if(sampleGuideTrigger?.isConnected)sampleGuideTrigger.focus();
  sampleGuideTrigger=null;
});
sampleGuideElement('sample-tab-observation').addEventListener('keydown',sampleTabKeydown);
sampleGuideElement('sample-tab-experience').addEventListener('keydown',sampleTabKeydown);
function sampleTabKeydown(event){
  if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
  event.preventDefault();
  const next=sampleGuideIndex===0?1:0;
  showSampleGuide(next);
  sampleGuideElement(next===0?'sample-tab-observation':'sample-tab-experience').focus();
}

showSampleGuide(0);
