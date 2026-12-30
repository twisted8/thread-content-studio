import {randomUUID} from 'node:crypto';
import {AppError,checkRevision,postText,text} from './domain.mjs';
import {ensureFreshCredential} from './threads-credentials.mjs';
import {event,recordApiPublication} from './tracking.mjs';

const activeStatus=new Set(['queued','publishing']);
const abortableWait=(ms,signal)=>new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return}
  const timer=setTimeout(done,ms);
  function cleanup(){signal?.removeEventListener('abort',abort)}
  function done(){cleanup();resolve()}
  function abort(){clearTimeout(timer);cleanup();reject(signal.reason)}
  signal?.addEventListener('abort',abort,{once:true});
});
const definiteFailureMessages={
  THREADS_AUTH:'Token Threads không hợp lệ hoặc đã hết hạn.',
  THREADS_PERMISSION:'Tài khoản chưa cấp đủ quyền đăng Threads.',
  THREADS_RATE_LIMIT:'Threads đang giới hạn lượt đăng. Hãy thử lại sau.',
  THREADS_MEDIA_FETCH:'Threads không tải được media từ Cloudinary. Kiểm tra URL media rồi thử lại.',
  THREADS_VIDEO_PROCESSING:'Threads không xử lý được video. Kiểm tra định dạng video rồi thử lại.',
  THREADS_VIDEO_EXPIRED:'Container video đã hết hạn trước khi đăng. Hãy tạo lần đăng mới.',
  THREADS_PROCESSING_TIMEOUT:'Threads vẫn đang xử lý video. Có thể tiếp tục lần đăng này mà không upload hoặc tạo container mới.'
};
const asDate=value=>{const date=value instanceof Date?value:new Date(value);return Number.isFinite(date.getTime())?date:new Date()};
const mediaForPost=(job,post)=>Array.isArray(post?.media)?post.media:(post?.index===0&&Array.isArray(job.rootMedia)?job.rootMedia:[]);
const phaseForPost=(job,post)=>post?.phase??(post?.index===0?job.rootPhase:null);
function processingError(code){const error=new AppError(definiteFailureMessages[code],code==='THREADS_PROCESSING_TIMEOUT'?503:400,code);if(code==='THREADS_PROCESSING_TIMEOUT')error.resumable=true;return error}
function completeConfirmedJob(data,job,at){
  const story=data.stories.find(item=>item.id===job.storyId);if(!story)return false;
  job.status='completed';job.code='';job.error='';job.rootPermalink='';job.warning='Đã đăng đủ nhưng tool dừng trước khi lấy được link bài.';job.updatedAt=at;job.completedAt=at;
  job.rootPhase='published';
  if(!story.publications.some(publication=>publication.publishJobId===job.id))recordApiPublication(story,{versionId:job.versionId,snapshot:job.snapshot,publishedAt:job.posts[0].publishedAt||at,url:'',publishJobId:job.id,remotePostIds:job.posts.map(item=>item.remoteId),rootImageUrl:job.rootImageUrl||'',rootAltText:job.rootAltText||'',rootMedia:job.rootMedia||[],postMedia:job.posts.map(item=>mediaForPost(job,item))});
  if(story.activePublishJob===job.id)story.activePublishJob=null;story.revision++;story.updatedAt=at;return true;
}

export class PublishJobs{
  constructor(store,{client,credentials,imageSource=null,now=()=>new Date(),makeId=randomUUID,wait=abortableWait,containerPollMs=60000,containerPollLimit=5}={}){
    this.store=store;
    this.client=client;
    this.credentials=credentials;
    this.imageSource=imageSource;
    this.now=now;
    this.makeId=makeId;
    this.wait=wait;
    this.containerPollMs=containerPollMs;
    this.containerPollLimit=containerPollLimit;
    this.stopping=false;
    this.controllers=new Map();
    this.recover();
  }

  at(){return asDate(this.now()).toISOString()}
  get(id){return this.store.publishJob(id)}

  recover(){
    if(!this.store.data.publishJobs.some(job=>activeStatus.has(job.status)))return;
    const at=this.at();
    this.store.transact(data=>{
      for(const job of data.publishJobs){
        if(!activeStatus.has(job.status))continue;
        if(job.posts?.length&&job.posts.every(post=>post.state==='published'&&post.remoteId)){completeConfirmedJob(data,job,at);continue}
        const publishingPost=job.posts?.find(post=>post.state==='publishing'),resumable=publishingPost&&['creating','processing'].includes(phaseForPost(job,publishingPost));
        job.status=resumable?'partial':'uncertain';job.code=resumable?'THREADS_INTERRUPTED_RESUMABLE':'THREADS_INTERRUPTED';job.error=resumable?'Tool đã dừng khi đang chuẩn bị media. Có thể tiếp tục mà không tạo lại container đã lưu.':'Tool đã dừng giữa lúc đăng. Kiểm tra tài khoản Threads trước khi thao tác tiếp.';job.updatedAt=at;
        for(const post of job.posts||[])if(post.state==='publishing')post.state=resumable?'failed':'uncertain';
        const story=data.stories.find(item=>item.id===job.storyId);
        if(story?.activePublishJob===job.id){story.activePublishJob=null;story.revision++;story.updatedAt=at;event(story,resumable?'publish-partial':'publish-uncertain',resumable?'Lần đăng có thể tiếp tục sau khi chuẩn bị media bị ngắt':'Lần đăng bị ngắt khi tool dừng',{publishJobId:job.id},'Tool')}
      }
    });
  }

  async connection(){
    return ensureFreshCredential({credentials:this.credentials,client:this.client,now:()=>asDate(this.now()).getTime()});
  }

  async connectionStatus(){return (await this.connection()).status}

  async preview({storyId,revision}){
    if(!this.imageSource)throw new AppError('Chưa cấu hình nguồn ảnh Cloudinary.',503,'IMAGE_NOT_CONFIGURED');
    const {story,version,posts}=this.validateStart(this.store.data,storyId,revision);
    const [items,{status}]=await Promise.all([this.imageSource.currentAll?this.imageSource.currentAll():this.imageSource.current().then(item=>[item]),this.connection()]);
    const media=items.map((item,index)=>({type:item.type||'image',url:item.url,altText:(item.type||'image')==='image'?Array.from(items.length===1?'Ảnh minh họa cho: '+story.title:`Ảnh ${index+1}/${items.length} minh họa cho: ${story.title}`).slice(0,1000).join(''):''}));
    const firstImage=media[0]?.type==='image'?media[0]:null;
    return {account:status.username,storyId:story.id,revision:story.revision,versionId:version.id,postCount:posts.length,media,imageUrl:firstImage?.url||'',altText:firstImage?.altText||'',rootText:posts[0]};
  }

  validateStart(data,storyId,revision){
    const story=this.store.story(storyId,data);
    checkRevision(story,revision);
    if(story.deletedAt)throw new AppError('Bài đã bị xóa.',404,'NOT_FOUND');
    if(story.status!=='ready')throw new AppError('Chỉ đăng bài đã đánh dấu Sẵn sàng.',400,'THREADS_NOT_READY');
    if(story.activeJob||story.activePublishJob)throw new AppError('Bài đang được xử lý.',409,'THREADS_PUBLISH_BUSY');
    if(data.publishJobs.some(job=>activeStatus.has(job.status)))throw new AppError('Một bài khác đang được đăng. Đợi hoàn tất rồi thử lại.',409,'THREADS_PUBLISH_BUSY');
    const unresolved=[...data.publishJobs].reverse().find(job=>job.storyId===story.id&&['partial','uncertain'].includes(job.status));
    if(unresolved?.status==='uncertain')throw new AppError('Chưa xác định được Threads đã nhận post của bài này hay chưa. Kiểm tra tài khoản trước khi thao tác tiếp.',409,'THREADS_UNCERTAIN_RETRY');
    if(unresolved?.status==='partial')throw new AppError('Bài này còn một lần đăng dở. Dùng Đăng tiếp phần còn lại để tránh đăng trùng.',409,'THREADS_RESUME_REQUIRED');
    let posts;
    try{posts=story.posts.map(postText)}catch{throw new AppError('Nội dung bài chưa hợp lệ để đăng.',400,'THREADS_INVALID_STORY')}
    const version=story.versions.at(-1);
    if(!posts.length||!version?.data?.posts?.length||JSON.stringify(version.data.posts)!==JSON.stringify(posts))throw new AppError('Phiên bản sẵn sàng chưa hợp lệ để đăng.',400,'THREADS_INVALID_STORY');
    if(story.publications.some(publication=>publication.versionId===version.id))throw new AppError('Phiên bản này đã được ghi nhận là đã đăng.',409,'THREADS_ALREADY_PUBLISHED');
    const prior=[...data.publishJobs].reverse().find(job=>job.storyId===story.id&&job.versionId===version.id);
    if(prior?.status==='uncertain'||prior?.posts?.some(post=>post.state==='uncertain'))throw new AppError('Chưa xác định được Threads đã nhận post của phiên bản này hay chưa. Kiểm tra tài khoản trước khi thao tác tiếp.',409,'THREADS_UNCERTAIN_RETRY');
    if(prior?.status==='partial'||prior?.posts?.some(post=>post.state==='published'))throw new AppError('Phiên bản này đã đăng một phần. Dùng Đăng tiếp phần còn lại để tránh đăng trùng.',409,'THREADS_RESUME_REQUIRED');
    return {story,version,posts};
  }

  async start({storyId,revision,imageUrl='',altText='',media}={}){
    if(this.stopping)throw new AppError('Tool đang dừng.',503,'THREADS_PUBLISH_BUSY');
    const initial=this.validateStart(this.store.data,storyId,revision);
    if(!this.imageSource)throw new AppError('Chưa cấu hình nguồn media Cloudinary.',503,'IMAGE_NOT_CONFIGURED');
    const requested=Array.isArray(media)?media:(imageUrl?[{type:'image',url:imageUrl,altText}]:[]);
    if(requested.length<1||requested.length>20)throw new AppError('Cần từ 1 đến 20 media đã duyệt.',400,'IMAGE_URL_INVALID');
    const approvedMedia=[],mediaByPost=Array.from({length:initial.posts.length},()=>[]);
    for(const item of requested){
      const postIndex=item?.postIndex===undefined?0:item.postIndex;
      if(!Number.isInteger(postIndex)||postIndex<0||postIndex>=initial.posts.length)throw new AppError('Vị trí media trong thread không hợp lệ.',400,'IMAGE_URL_INVALID');
      const rawUrl=item?.url??item?.imageUrl;
      const validated=await this.imageSource.validate(rawUrl);
      const detected=validated.type||'image',declared=item?.type;
      if(!['image','video'].includes(detected)||(declared!==undefined&&(!['image','video'].includes(declared)||declared!==detected)))throw new AppError('Loại media không khớp với file Cloudinary.',400,'IMAGE_URL_INVALID');
      const value={type:detected,url:validated.url,altText:detected==='image'?text(item?.altText,'alt text ảnh',1000):''};
      approvedMedia.push(value);mediaByPost[postIndex].push(value);
    }
    if(this.imageSource.saveApproved)await this.imageSource.saveApproved(approvedMedia);
    const {credential}=await this.connection();
    if(this.stopping)throw new AppError('Tool đang dừng.',503,'THREADS_PUBLISH_BUSY');
    const at=this.at(),id=this.makeId();
    const job=this.store.transact(data=>{
      const {story,version,posts}=this.validateStart(data,storyId,revision);
      const rootMedia=mediaByPost[0],firstImage=rootMedia[0]?.type==='image'?rootMedia[0]:null;
      const value={id,storyId:story.id,versionId:version.id,snapshot:structuredClone(version.data),rootImageUrl:firstImage?.url||'',rootAltText:firstImage?.altText||'',rootMedia:structuredClone(rootMedia),rootPhase:rootMedia.length?'creating':null,carouselItemContainerIds:[],creationContainerId:null,status:'publishing',target:{username:credential.username,userId:credential.userId},posts:posts.map((post,index)=>{const postMedia=structuredClone(mediaByPost[index]),mediaType=postMedia.length>1?'CAROUSEL':postMedia[0]?.type.toUpperCase()||'TEXT';return{index,text:post,media:postMedia,mediaType,phase:postMedia.length?'creating':null,carouselItemContainerIds:[],creationContainerId:null,state:'pending',remoteId:null,startedAt:null,publishedAt:null}}),rootPermalink:'',warning:'',error:'',code:'',createdAt:at,updatedAt:at,completedAt:null};
      data.publishJobs.push(value);story.activePublishJob=id;story.revision++;story.updatedAt=at;event(story,'publish-start','Bắt đầu đăng lên Threads',{publishJobId:id,versionId:version.id,postCount:posts.length,targetUsername:credential.username,rootImageUrl:value.rootImageUrl||null,rootMedia:structuredClone(rootMedia),postMedia:value.posts.map(item=>structuredClone(item.media))},'Bạn');return value;
    });
    void this.execute(id,credential.token);
    return job;
  }

  async resume(id){
    if(this.stopping)throw new AppError('Tool đang dừng.',503,'THREADS_PUBLISH_BUSY');
    const current=this.store.publishJob(id);
    if(current.status==='uncertain')throw new AppError('Không thể tự đăng lại khi chưa biết Threads đã nhận post hay chưa.',409,'THREADS_UNCERTAIN_RETRY');
    if(current.status!=='partial')throw new AppError('Chỉ có thể đăng tiếp một lần đăng dở đã xác nhận.',409,'THREADS_RESUME_INVALID');
    if(this.store.data.publishJobs.some(job=>job.id!==id&&activeStatus.has(job.status)))throw new AppError('Một bài khác đang được đăng.',409,'THREADS_PUBLISH_BUSY');
    const {credential}=await this.connection(),at=this.at();
    if(this.stopping)throw new AppError('Tool đang dừng.',503,'THREADS_PUBLISH_BUSY');
    if(credential.userId!==current.target?.userId)throw new AppError('Tài khoản Threads hiện tại khác tài khoản đã bắt đầu lần đăng này.',409,'THREADS_ACCOUNT_MISMATCH');
    const job=this.store.transact(data=>{
      const value=this.store.publishJob(id,data),story=this.store.story(value.storyId,data);
      if(data.publishJobs.some(item=>item.id!==id&&activeStatus.has(item.status)))throw new AppError('Một bài khác đang được đăng.',409,'THREADS_PUBLISH_BUSY');
      if(value.status!=='partial'||story.activePublishJob)throw new AppError('Lần đăng không còn sẵn sàng để tiếp tục.',409,'THREADS_RESUME_INVALID');
      value.status='publishing';value.error='';value.code='';value.updatedAt=at;
      for(const post of value.posts)if(post.state==='failed')post.state='pending';
      story.activePublishJob=id;story.revision++;story.updatedAt=at;event(story,'publish-resume','Đăng tiếp phần còn lại',{publishJobId:id},'Bạn');return value;
    });
    void this.execute(id,credential.token);
    return job;
  }

  async reconcile(id,{outcome,remoteId}={}){
    if(this.stopping)throw new AppError('Tool đang dừng.',503,'THREADS_PUBLISH_BUSY');
    if(!['absent','published'].includes(outcome))throw new AppError('Kết quả đối soát không hợp lệ.',400,'THREADS_RECONCILE_INVALID');
    const cleanRemoteId=typeof remoteId==='string'?remoteId.trim():'';
    if(outcome==='published'&&(!cleanRemoteId||cleanRemoteId.length>200||!/^[A-Za-z0-9_-]+$/.test(cleanRemoteId)))throw new AppError('Cần nhập đúng Threads post ID đã xác nhận.',400,'THREADS_RECONCILE_INVALID');
    const current=this.store.publishJob(id);
    if(current.status!=='uncertain'||!current.posts.some(item=>item.state==='uncertain'))throw new AppError('Lần đăng không còn ở trạng thái cần đối soát.',409,'THREADS_RECONCILE_INVALID');
    if(outcome==='published'){
      const {credential}=await this.connection();
      if(this.stopping)throw new AppError('Tool đang dừng.',503,'THREADS_PUBLISH_BUSY');
      if(credential.userId!==current.target?.userId)throw new AppError('Tài khoản Threads hiện tại khác tài khoản đã bắt đầu lần đăng này.',409,'THREADS_ACCOUNT_MISMATCH');
      await this.client.getPermalink({token:credential.token,id:cleanRemoteId});
    }
    const at=this.at();
    return this.store.transact(data=>{
      const job=this.store.publishJob(id,data),story=this.store.story(job.storyId,data);
      if(job.status!=='uncertain'||story.activePublishJob)throw new AppError('Lần đăng không còn ở trạng thái cần đối soát.',409,'THREADS_RECONCILE_INVALID');
      const post=job.posts.find(item=>item.state==='uncertain');
      if(!post)throw new AppError('Không tìm thấy post cần đối soát.',409,'THREADS_RECONCILE_INVALID');
      post.state=outcome==='published'?'published':'failed';post.remoteId=outcome==='published'?cleanRemoteId:null;if(outcome==='published')post.publishedAt=at;
      job.status='partial';job.code=outcome==='published'?'THREADS_RECONCILED_PUBLISHED':'THREADS_RECONCILED_ABSENT';job.error=outcome==='published'?'Đã ghi nhận post được xác nhận trên Threads. Có thể tiếp tục phần còn lại.':'Đã xác nhận post chưa xuất hiện. Có thể đăng lại từ post này.';job.updatedAt=at;
      story.revision++;story.updatedAt=at;event(story,'publish-reconciled',outcome==='published'?'Đã xác nhận post xuất hiện trên Threads':'Đã xác nhận post chưa xuất hiện trên Threads',{publishJobId:id,index:post.index,outcome,remoteId:outcome==='published'?cleanRemoteId:null},'Bạn');
      return job;
    });
  }

  async awaitVideoContainer({token,id,signal}){
    for(let attempt=0;attempt<this.containerPollLimit;attempt++){
      const {status}=await this.client.getContainerStatus({token,id,signal});
      if(status==='FINISHED')return;
      if(status==='ERROR')throw processingError('THREADS_VIDEO_PROCESSING');
      if(status==='EXPIRED')throw processingError('THREADS_VIDEO_EXPIRED');
      if(attempt+1<this.containerPollLimit)await this.wait(this.containerPollMs,signal);
    }
    throw processingError('THREADS_PROCESSING_TIMEOUT');
  }

  async execute(id,token){
    const controller=new AbortController();this.controllers.set(id,controller);
    try{
      while(true){
        const job=this.store.publishJob(id);
        if(job.status!=='publishing')return;
        const post=job.posts.find(item=>item.state!=='published');
        if(!post)break;
        const prior=[...job.posts].slice(0,post.index).reverse().find(item=>item.state==='published');
        const at=this.at();
        this.store.transact(data=>{const value=this.store.publishJob(id,data),item=value.posts[post.index];if(value.status!=='publishing')return;item.state='publishing';item.startedAt=at;value.updatedAt=at});
        try{
          let result;
          const media=mediaForPost(job,post).map(item=>({...item,type:item.type||'image'}));
          if(media.length){
            let creationId=post.creationContainerId??(post.index===0?job.creationContainerId:null);
            if(!creationId){
              if(media.length===1){
                const item=media[0],created=item.type==='video'
                  ?await this.client.createVideoContainer({token,videoUrl:item.url,text:post.text,replyToId:prior?.remoteId,signal:controller.signal})
                  :await this.client.createImageContainer({token,imageUrl:item.url,text:post.text,altText:item.altText,replyToId:prior?.remoteId,signal:controller.signal});
                creationId=created.id;
                const containerAt=this.at();
                this.store.transact(data=>{const value=this.store.publishJob(id,data),saved=value.posts[post.index];if(value.status!=='publishing'||saved.state!=='publishing')return;saved.creationContainerId=creationId;saved.phase=item.type==='video'?'processing':'creating';if(post.index===0){value.creationContainerId=creationId;value.rootPhase=saved.phase}value.updatedAt=containerAt});
                if(item.type==='video')await this.awaitVideoContainer({token,id:creationId,signal:controller.signal});
              }else{
                const childIds=[...(post.carouselItemContainerIds??(post.index===0?job.carouselItemContainerIds:[])??[])];
                for(let index=0;index<media.length;index++){
                  const item=media[index];
                  if(!childIds[index]){
                    const child=await this.client.createCarouselMediaItem({token,media:item,signal:controller.signal});
                    childIds[index]=child.id;
                    const childAt=this.at();
                    this.store.transact(data=>{const value=this.store.publishJob(id,data),saved=value.posts[post.index];if(value.status!=='publishing'||saved.state!=='publishing')return;saved.carouselItemContainerIds=[...childIds];saved.phase=item.type==='video'?'processing':'creating';if(post.index===0){value.carouselItemContainerIds=[...childIds];value.rootPhase=saved.phase}value.updatedAt=childAt});
                  }else if(item.type==='video'){
                    const processingAt=this.at();
                    this.store.transact(data=>{const value=this.store.publishJob(id,data),saved=value.posts[post.index];if(value.status!=='publishing'||saved.state!=='publishing')return;saved.phase='processing';if(post.index===0)value.rootPhase='processing';value.updatedAt=processingAt});
                  }
                  if(item.type==='video')await this.awaitVideoContainer({token,id:childIds[index],signal:controller.signal});
                }
                const created=await this.client.createCarouselContainer({token,children:childIds,text:post.text,replyToId:prior?.remoteId,signal:controller.signal});
                creationId=created.id;
                const containerAt=this.at();
                this.store.transact(data=>{const value=this.store.publishJob(id,data),saved=value.posts[post.index];if(value.status!=='publishing'||saved.state!=='publishing')return;saved.creationContainerId=creationId;if(post.index===0)value.creationContainerId=creationId;value.updatedAt=containerAt});
              }
            }else if(media.length===1&&media[0].type==='video'&&phaseForPost(job,post)!=='publishing'){
              await this.awaitVideoContainer({token,id:creationId,signal:controller.signal});
            }
            const publishAt=this.at();
            this.store.transact(data=>{const value=this.store.publishJob(id,data),saved=value.posts[post.index];if(value.status!=='publishing'||saved.state!=='publishing')return;saved.phase='publishing';if(post.index===0)value.rootPhase='publishing';value.updatedAt=publishAt});
            result=await this.client.publishContainer({token,creationId,signal:controller.signal});
          }else{
            const publishReply=this.client.publishTextReply?.bind(this.client)||this.client.publishText.bind(this.client);
            result=await publishReply({token,text:post.text,replyToId:prior?.remoteId,signal:controller.signal});
          }
          const publishedAt=this.at();
          this.store.transact(data=>{
            const value=this.store.publishJob(id,data),item=value.posts[post.index];if(value.status!=='publishing'||item.state!=='publishing')return;
            item.state='published';item.remoteId=result.id;item.publishedAt=publishedAt;if(media.length)item.phase='published';if(post.index===0)value.rootPhase='published';value.updatedAt=publishedAt;
            const story=this.store.story(value.storyId,data);event(story,'publish-post','Đã đăng '+(post.index===0?'thread chính':'sub-thread '+post.index),{publishJobId:id,index:post.index,remoteId:result.id},'Tool');
          });
        }catch(error){this.fail(id,post.index,error);return}
      }
      const job=this.store.publishJob(id),rootId=job.posts[0]?.remoteId;let permalink='',warning='';
      try{permalink=await this.client.getPermalink({token,id:rootId,signal:controller.signal});if(!permalink)warning='Đã đăng xong nhưng chưa lấy được link bài.'}
      catch{warning='Đã đăng xong nhưng chưa lấy được link bài.'}
      if(this.store.publishJob(id).status!=='publishing')return;
      const completedAt=this.at();
      this.store.transact(data=>{
        const value=this.store.publishJob(id,data);if(value.status!=='publishing'||value.posts.some(item=>item.state!=='published'))return;
        const story=this.store.story(value.storyId,data);value.status='completed';value.rootPermalink=permalink;value.warning=warning;value.updatedAt=completedAt;value.completedAt=completedAt;
        recordApiPublication(story,{versionId:value.versionId,snapshot:value.snapshot,publishedAt:value.posts[0].publishedAt||completedAt,url:permalink,publishJobId:id,remotePostIds:value.posts.map(item=>item.remoteId),rootImageUrl:value.rootImageUrl||'',rootAltText:value.rootAltText||'',rootMedia:value.rootMedia||[],postMedia:value.posts.map(item=>mediaForPost(value,item))});
        story.activePublishJob=null;story.revision++;story.updatedAt=completedAt;
      });
    }finally{if(this.controllers.get(id)===controller)this.controllers.delete(id)}
  }

  fail(id,index,error){
    if(this.store.publishJob(id).status!=='publishing')return;
    const at=this.at();
    this.store.transact(data=>{
      const job=this.store.publishJob(id,data);if(job.status!=='publishing')return;
      const failedPost=job.posts[index],prePublishMedia=mediaForPost(job,failedPost).length>0&&['creating','processing'].includes(phaseForPost(job,failedPost)),resumable=Boolean(error?.resumable)||(Boolean(error?.uncertain)&&prePublishMedia),uncertain=Boolean(error?.uncertain)&&!resumable,published=job.posts.filter(item=>item.state==='published').length;
      const definiteMessage=definiteFailureMessages[error?.code];
      job.status=uncertain?'uncertain':resumable||published?'partial':'failed';job.code=uncertain?'THREADS_UNCERTAIN':error?.code||'THREADS_REJECTED';job.error=uncertain?'Không xác nhận được Threads đã nhận post hay chưa. Kiểm tra tài khoản trước khi thử lại.':definiteMessage?(published?definiteMessage+' Nội dung đã đăng trước đó được giữ nguyên.':definiteMessage):resumable?'Không xác nhận được bước chuẩn bị media. Có thể tiếp tục mà không đăng trùng post.':published?'Threads từ chối post này. Nội dung đã đăng trước đó được giữ nguyên.':'Threads từ chối post đầu tiên. Chưa có nội dung nào được xác nhận là đã đăng.';job.updatedAt=at;
      job.posts[index].state=uncertain?'uncertain':'failed';
      const story=this.store.story(job.storyId,data);story.activePublishJob=null;story.revision++;story.updatedAt=at;event(story,uncertain?'publish-uncertain':resumable||published?'publish-partial':'publish-failed',uncertain?'Không xác nhận được một post':resumable?'Video vẫn đang được xử lý; lần đăng có thể tiếp tục':published?'Lần đăng dừng giữa chừng':'Lần đăng chưa bắt đầu',{publishJobId:id,index,confirmedCount:published,code:job.code},'Tool');
    });
  }

  shutdown(){
    if(this.stopping)return;this.stopping=true;
    if(!this.store.data.publishJobs.some(job=>job.status==='publishing'))return;
    const at=this.at();
    this.store.transact(data=>{
      for(const job of data.publishJobs){
        if(job.status!=='publishing')continue;
        if(job.posts?.length&&job.posts.every(post=>post.state==='published'&&post.remoteId)){completeConfirmedJob(data,job,at);continue}
        const publishingPost=job.posts?.find(post=>post.state==='publishing'),resumable=publishingPost&&['creating','processing'].includes(phaseForPost(job,publishingPost));
        job.status=resumable?'partial':'uncertain';job.code=resumable?'THREADS_INTERRUPTED_RESUMABLE':'THREADS_INTERRUPTED';job.error=resumable?'Tool đã dừng khi đang chuẩn bị media. Có thể tiếp tục mà không tạo lại container đã lưu.':'Tool đã dừng giữa lúc đăng. Kiểm tra tài khoản Threads trước khi thao tác tiếp.';job.updatedAt=at;
        for(const post of job.posts)if(post.state==='publishing')post.state=resumable?'failed':'uncertain';
        const story=data.stories.find(item=>item.id===job.storyId);if(story?.activePublishJob===job.id){story.activePublishJob=null;story.revision++;story.updatedAt=at;event(story,resumable?'publish-partial':'publish-uncertain',resumable?'Lần đăng có thể tiếp tục sau khi chuẩn bị media bị ngắt':'Lần đăng bị ngắt khi tool dừng',{publishJobId:job.id},'Tool')}
      }
    });
    for(const controller of this.controllers.values())controller.abort();
    this.controllers.clear();
  }
}
