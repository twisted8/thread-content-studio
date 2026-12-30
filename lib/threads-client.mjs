import {AppError} from './domain.mjs';

const messages={
  THREADS_AUTH:'Token Threads không hợp lệ hoặc đã hết hạn.',
  THREADS_PERMISSION:'Tài khoản chưa cấp đủ quyền đăng Threads.',
  THREADS_RATE_LIMIT:'Threads đang giới hạn lượt đăng. Hãy thử lại sau.',
  THREADS_MEDIA_FETCH:'Threads không tải được media từ Cloudinary. Kiểm tra URL media rồi thử lại.',
  THREADS_REJECTED:'Threads từ chối nội dung này.',
  THREADS_UNCERTAIN:'Không xác nhận được Threads đã nhận bài hay chưa. Kiểm tra tài khoản trước khi thử lại.'
};

export class ThreadsApiError extends AppError{
  constructor(code,status=502,{uncertain=false,details}={}){
    super(messages[code]||messages.THREADS_REJECTED,status,code,details);
    this.uncertain=uncertain;
  }
}

function graphError(error,status){
  if(status>=500||error?.is_transient===true)return new ThreadsApiError('THREADS_UNCERTAIN',status||502,{uncertain:true,details:{metaCode:Number(error?.code)||null,errorSubcode:Number(error?.error_subcode)||null}});
  const metaCode=Number(error?.code);
  const errorSubcode=Number(error?.error_subcode);
  const metaMessage=typeof error?.message==='string'?error.message:'';
  const mediaFetch=/(?:media|image|video).*(?:download|fetch|url)|(?:download|fetch).*(?:media|image|video)/i.test(metaMessage);
  const code=mediaFetch?'THREADS_MEDIA_FETCH'
    :metaCode===190?'THREADS_AUTH'
    :[10,200].includes(metaCode)?'THREADS_PERMISSION'
    :[4,17,32,613].includes(metaCode)?'THREADS_RATE_LIMIT'
    :'THREADS_REJECTED';
  return new ThreadsApiError(code,status,{details:{metaCode,errorSubcode:errorSubcode||null}});
}

export class ThreadsClient{
  constructor({fetchImpl=globalThis.fetch,baseUrl='https://graph.threads.net'}={}){
    this.fetchImpl=fetchImpl;
    this.baseUrl=baseUrl.endsWith('/')?baseUrl:baseUrl+'/';
  }

  async request(path,{method='GET',params={},signal}={}){
    const url=new URL(String(path).replace(/^\//,''),this.baseUrl);
    for(const [key,value] of Object.entries(params))if(value!==undefined&&value!==null&&value!=='')url.searchParams.set(key,String(value));
    let response;
    try{response=await this.fetchImpl(url,{method,signal});}
    catch{throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})}
    let value;
    try{value=await response.json();}
    catch{throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true})}
    if(!value||typeof value!=='object'||Array.isArray(value))throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    if(!response.ok||value.error){
      if(!value.error||typeof value.error!=='object'||Array.isArray(value.error))throw new ThreadsApiError('THREADS_UNCERTAIN',response.status||502,{uncertain:true});
      throw graphError(value.error,response.status||502);
    }
    return value;
  }

  async publishText({token,text,replyToId,signal}){
    const value=await this.request('me/threads',{method:'POST',signal,params:{media_type:'TEXT',text,auto_publish_text:true,access_token:token,reply_to_id:replyToId}});
    if(typeof value.id!=='string'||!value.id)throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    return {id:value.id};
  }

  async publishTextReply(input){return this.publishText(input)}

  async createImageContainer({token,imageUrl,text,altText,replyToId,signal}){
    const value=await this.request('me/threads',{method:'POST',signal,params:{media_type:'IMAGE',image_url:imageUrl,text,alt_text:altText,access_token:token,reply_to_id:replyToId}});
    if(typeof value.id!=='string'||!value.id)throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    return {id:value.id};
  }

  async createVideoContainer({token,videoUrl,text,replyToId,signal}){
    const value=await this.request('me/threads',{method:'POST',signal,params:{media_type:'VIDEO',video_url:videoUrl,text,access_token:token,reply_to_id:replyToId}});
    if(typeof value.id!=='string'||!value.id)throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    return {id:value.id};
  }

  async createCarouselMediaItem({token,media,signal}){
    const isVideo=media?.type==='video';
    const value=await this.request('me/threads',{method:'POST',signal,params:{
      media_type:isVideo?'VIDEO':'IMAGE',
      image_url:isVideo?undefined:media?.url,
      video_url:isVideo?media?.url:undefined,
      is_carousel_item:true,
      alt_text:isVideo?undefined:media?.altText,
      access_token:token
    }});
    if(typeof value.id!=='string'||!value.id)throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    return {id:value.id};
  }

  async createCarouselImageItem({token,imageUrl,altText,signal}){
    return this.createCarouselMediaItem({token,media:{type:'image',url:imageUrl,altText},signal});
  }

  async createCarouselContainer({token,children,text,replyToId,signal}){
    const value=await this.request('me/threads',{method:'POST',signal,params:{media_type:'CAROUSEL',children:children.join(','),text,access_token:token,reply_to_id:replyToId}});
    if(typeof value.id!=='string'||!value.id)throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    return {id:value.id};
  }

  async getContainerStatus({token,id,signal}){
    const value=await this.request(encodeURIComponent(id),{signal,params:{fields:'status,error_message',access_token:token}});
    const statuses=new Set(['IN_PROGRESS','FINISHED','ERROR','EXPIRED']);
    if(!statuses.has(value.status))throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    return {status:value.status,errorMessage:typeof value.error_message==='string'?value.error_message:''};
  }

  async publishContainer({token,creationId,signal}){
    const value=await this.request('me/threads_publish',{method:'POST',signal,params:{creation_id:creationId,access_token:token}});
    if(typeof value.id!=='string'||!value.id)throw new ThreadsApiError('THREADS_UNCERTAIN',502,{uncertain:true});
    return {id:value.id};
  }

  async getPermalink({token,id,signal}){
    const value=await this.request(encodeURIComponent(id),{signal,params:{fields:'id,permalink',access_token:token}});
    if(typeof value.permalink!=='string'||!value.permalink)throw new ThreadsApiError('THREADS_REJECTED',502);
    return value.permalink;
  }

  async refreshToken({token}){
    const value=await this.request('refresh_access_token',{params:{grant_type:'th_refresh_token',access_token:token}});
    if(typeof value.access_token!=='string'||!value.access_token||!Number.isSafeInteger(value.expires_in)||value.expires_in<=0)throw new ThreadsApiError('THREADS_REJECTED',502);
    return {token:value.access_token,expiresIn:value.expires_in};
  }
}
