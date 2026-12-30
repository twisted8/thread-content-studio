(function(global){
  const IMAGE_MAX=8*1024*1024,VIDEO_MAX=1024*1024*1024,MAX_ITEMS=20;
  const allowed=new Map([
    ['image/jpeg',{type:'image',extensions:['jpg','jpeg'],max:IMAGE_MAX}],
    ['image/png',{type:'image',extensions:['png'],max:IMAGE_MAX}],
    ['video/mp4',{type:'video',extensions:['mp4'],max:VIDEO_MAX}],
    ['video/quicktime',{type:'video',extensions:['mov'],max:VIDEO_MAX}]
  ]);
  const extension=name=>String(name||'').split('.').pop().toLowerCase();
  const makeId=()=>global.crypto?.randomUUID?.()||`media-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const safeMessage=error=>error?.message||'Upload media thất bại. Thử lại hoặc xóa media này.';

  function Queue({api,xhrFactory=()=>new XMLHttpRequest(),onChange=()=>{}}={}){
    let items=[],queueError='',destroyed=false;
    const notify=()=>onChange(items.map(item=>({...item,xhr:undefined,file:undefined})),queueError);
    const revoke=item=>{if(item?.ownsLocalUrl&&item.localUrl){URL.revokeObjectURL(item.localUrl);item.ownsLocalUrl=false}};
    const publicItem=item=>({type:item.type,url:item.url,altText:item.type==='image'?item.altText||'':''});

    function validateFile(file){
      const rule=allowed.get(file?.type),ext=extension(file?.name);
      if(!rule||!rule.extensions.includes(ext))throw Error('Chỉ nhận ảnh JPG/PNG và video MP4/MOV.');
      if(!Number.isSafeInteger(file.size)||file.size<1||file.size>rule.max)throw Error(rule.type==='image'?'Ảnh phải lớn hơn 0 và không quá 8 MiB.':'Video phải lớn hơn 0 và không quá 1 GiB.');
      return rule.type;
    }
    function videoDuration(url){return new Promise((resolve,reject)=>{const video=document.createElement('video');video.preload='metadata';const done=()=>{video.removeAttribute('src');video.load()};video.onloadedmetadata=()=>{const duration=video.duration;done();Number.isFinite(duration)&&duration>0&&duration<=300?resolve(duration):reject(Error('Video phải dài hơn 0 giây và không quá 5 phút.'))};video.onerror=()=>{done();reject(Error('Không đọc được thời lượng video. Dùng file MP4/MOV hợp lệ.'))};video.src=url;video.load()})}
    function cloudinaryUpload(item,signature){return new Promise((resolve,reject)=>{
      const xhr=xhrFactory();item.xhr=xhr;
      xhr.open('POST',signature.uploadUrl,true);
      xhr.upload.onprogress=event=>{if(!event.lengthComputable||item.removed||destroyed)return;item.progress=Math.max(0,Math.min(99,Math.round(event.loaded/event.total*100)));notify()};
      xhr.onload=()=>{item.xhr=null;let value;try{value=JSON.parse(xhr.responseText)}catch{}if(xhr.status<200||xhr.status>=300||!value)return reject(Error('Cloudinary không nhận được file.'));
        let parsed;try{parsed=new URL(value.secure_url)}catch{}const pathType=parsed?.pathname.includes('/video/upload/')?'video':parsed?.pathname.includes('/image/upload/')?'image':'';
        if(parsed?.protocol!=='https:'||parsed.hostname!=='res.cloudinary.com'||pathType!==item.type)return reject(Error('Cloudinary trả về media không hợp lệ.'));
        resolve(value.secure_url)
      };
      xhr.onerror=()=>{item.xhr=null;reject(Error('Mất kết nối khi upload media.'))};
      xhr.onabort=()=>{item.xhr=null;reject(Object.assign(Error('Upload đã hủy.'),{aborted:true}))};
      const form=new FormData();form.append('file',item.file,item.fileName);form.append('api_key',signature.apiKey);form.append('timestamp',String(signature.timestamp));form.append('folder',signature.folder);form.append('signature',signature.signature);xhr.send(form)
    })}
    async function upload(item){
      try{
        item.status='checking';item.error='';item.progress=0;notify();
        if(item.type==='video')await videoDuration(item.localUrl);
        if(item.removed||destroyed)return;
        item.status='signing';notify();
        const signature=await api('/api/cloudinary/upload-signature',{method:'POST',body:{name:item.fileName,mimeType:item.file.type,bytes:item.bytes}});
        if(item.removed||destroyed)return;
        item.status='uploading';notify();
        item.url=await cloudinaryUpload(item,signature);
        if(item.removed||destroyed)return;
        item.status='ready';item.progress=100;item.error='';notify();
      }catch(error){if(item.removed||destroyed||error?.aborted)return;item.status='error';item.progress=0;item.error=safeMessage(error);notify()}
    }
    function loadApproved(media){
      for(const item of items){item.removed=true;item.xhr?.abort();revoke(item)}
      destroyed=false;queueError='';items=(Array.isArray(media)?media:[]).map((item,index)=>({id:makeId(),type:item?.type==='video'?'video':'image',url:item?.url||item?.imageUrl||'',altText:item?.type==='video'?'':item?.altText||'',status:'ready',progress:100,fileName:`media đã duyệt ${index+1}`,bytes:0,localUrl:item?.url||item?.imageUrl||'',error:'',file:null,xhr:null,ownsLocalUrl:false,removed:false}));notify()
    }
    function addFiles(files){
      const selected=Array.from(files||[]);if(!selected.length)return;
      if(items.length+selected.length>MAX_ITEMS){queueError='Tối đa 20 media cho post gốc.';notify();return}
      queueError='';
      for(const file of selected){
        let type,error='';try{type=validateFile(file)}catch(reason){type=file?.type?.startsWith('video/')?'video':'image';error=safeMessage(reason)}
        const localUrl=URL.createObjectURL(file),item={id:makeId(),type,url:'',altText:'',status:error?'error':'queued',progress:0,fileName:file.name,bytes:file.size,localUrl,error,file,xhr:null,ownsLocalUrl:true,removed:false};items.push(item);if(!error)void upload(item)
      }
      notify()
    }
    function retry(id){const item=items.find(value=>value.id===id);if(!item||!item.file||item.status!=='error')return;queueError='';void upload(item)}
    function remove(id){const index=items.findIndex(value=>value.id===id);if(index<0)return;const [item]=items.splice(index,1);item.removed=true;item.xhr?.abort();revoke(item);if(items.length<=MAX_ITEMS)queueError='';notify()}
    function move(id,delta){const index=items.findIndex(value=>value.id===id),next=index+Number(delta);if(index<0||next<0||next>=items.length)return;const [item]=items.splice(index,1);items.splice(next,0,item);notify()}
    function setAltText(id,value){const item=items.find(entry=>entry.id===id);if(item?.type==='image')item.altText=String(value||'').slice(0,1000)}
    function orderedMedia(){return items.map(publicItem)}
    function ready(){return !destroyed&&!queueError&&items.length>=1&&items.length<=MAX_ITEMS&&items.every(item=>item.status==='ready'&&item.url)}
    function error(){return queueError}
    function destroy(){if(destroyed)return;destroyed=true;for(const item of items){item.removed=true;item.xhr?.abort();revoke(item)}items=[];queueError=''}
    return {loadApproved,addFiles,retry,remove,move,setAltText,orderedMedia,ready,error,destroy};
  }
  global.ThreadMediaUpload={Queue};
})(window);
