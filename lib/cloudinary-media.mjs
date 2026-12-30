import {executeSecurity,credentialAccount} from './secret-store.mjs';
import {AppError} from './domain.mjs';

const SERVICES={cloudName:'thread-content-studio.cloudinary.cloud-name',lastUrl:'thread-content-studio.cloudinary.last-url',lastUrls:'thread-content-studio.cloudinary.last-urls'};

const clean=value=>String(value??'').trim();
const missingKeychainItem=error=>Number(error?.code??error?.status)===44;
const invalidUrl=()=>new AppError('Media Cloudinary đã lưu không hợp lệ. Upload lại media trước khi đăng.',400,'IMAGE_URL_INVALID');
const unavailable=()=>new AppError('Không tải được media Cloudinary đã lưu. Kiểm tra media rồi thử lại.',503,'IMAGE_UNAVAILABLE');
const notConfigured=copy=>new AppError(copy,503,'IMAGE_NOT_CONFIGURED');

export class CloudinaryMediaSource{
  constructor({account=credentialAccount(),execute=executeSecurity,fetchImpl=globalThis.fetch}={}){this.account=account;this.execute=execute;this.fetchImpl=fetchImpl}
  async read(service){return clean(await this.execute(['find-generic-password','-w','-s',service,'-a',this.account]))}
  async readMaybe(service){try{return {exists:true,value:await this.read(service)}}catch(error){if(missingKeychainItem(error))return {exists:false,value:''};throw new AppError('Không đọc được media đã duyệt từ kho credential. Chưa thay đổi dữ liệu đã lưu.',503,'MEDIA_POINTER_READ_FAILED')}}
  async cloudName(){try{const value=await this.read(SERVICES.cloudName);if(!/^[A-Za-z0-9_-]+$/.test(value))throw Error();return value}catch{throw notConfigured('Chưa cấu hình media Cloudinary đã duyệt trên máy này.')}}
  async current(){let cloudName,url;try{cloudName=await this.cloudName();url=await this.read(SERVICES.lastUrl);if(!url)throw Error()}catch(error){if(error?.code==='IMAGE_NOT_CONFIGURED')throw error;throw notConfigured('Chưa có media Cloudinary đã duyệt để đăng.')}return this.validate(url,cloudName)}
  async currentAll(){
    const cloudName=await this.cloudName();let urls;
    try{urls=JSON.parse(await this.read(SERVICES.lastUrls))}catch{try{urls=[await this.read(SERVICES.lastUrl)]}catch{throw notConfigured('Chưa có media Cloudinary đã duyệt để đăng.')}}
    if(!Array.isArray(urls)||urls.length<1||urls.length>20||urls.some(url=>typeof url!=='string'||!url.trim()))throw notConfigured('Danh sách media Cloudinary đã duyệt không hợp lệ.');
    return Promise.all(urls.map(url=>this.validate(url,cloudName)));
  }
  async validate(value,configuredCloudName){
    const url=clean(value),cloudName=configuredCloudName||await this.cloudName();let parsed;
    try{parsed=new URL(url)}catch{throw invalidUrl()}
    const segments=parsed.pathname.split('/').filter(Boolean),resourceType=segments[1];
    if(!url||parsed.protocol!=='https:'||parsed.hostname!=='res.cloudinary.com'||parsed.username||parsed.password||parsed.port||segments[0]!==cloudName||!['image','video'].includes(resourceType)||segments[2]!=='upload')throw invalidUrl();
    let response;try{response=await this.fetchImpl(url,{method:'HEAD',redirect:'manual'})}catch{throw unavailable()}
    if([405,501].includes(response.status)){try{response=await this.fetchImpl(url,{method:'GET',redirect:'manual',headers:{Range:'bytes=0-0'}})}catch{throw unavailable()}}
    if(!response.ok)throw unavailable();
    const contentType=clean(response.headers?.get?.('content-type')).split(';')[0].toLowerCase(),detected=contentType.startsWith('image/')?'image':contentType.startsWith('video/')?'video':'';
    if(!detected)throw unavailable();
    if(detected!==resourceType)throw invalidUrl();
    return {type:detected,url,cloudName,contentType};
  }
  async write(service,value){await this.execute(['add-generic-password','-U','-a',this.account,'-s',service,'-w',value])}
  async remove(service){try{await this.execute(['delete-generic-password','-a',this.account,'-s',service])}catch(error){if(!missingKeychainItem(error))throw error}}
  async restore(service,snapshot){if(snapshot.exists)await this.write(service,snapshot.value);else await this.remove(service)}
  async saveApproved(media){
    const urls=Array.isArray(media)?media.map(item=>clean(item?.url)):[];
    if(urls.length<1||urls.length>20||urls.some(url=>!url))throw invalidUrl();
    const beforeAll=await this.readMaybe(SERVICES.lastUrls),beforeOne=await this.readMaybe(SERVICES.lastUrl);
    try{await this.write(SERVICES.lastUrls,JSON.stringify(urls));await this.write(SERVICES.lastUrl,urls[0])}
    catch{
      const rollback=await Promise.allSettled([this.restore(SERVICES.lastUrls,beforeAll),this.restore(SERVICES.lastUrl,beforeOne)]);
      if(rollback.some(result=>result.status==='rejected'))throw new AppError('Không lưu được media đã duyệt và không xác nhận được trạng thái kho credential. Mở lại popup để kiểm tra trước khi đăng.',503,'MEDIA_POINTER_ROLLBACK_FAILED');
      throw new AppError('Không lưu được media đã duyệt vào kho credential. Media cũ vẫn được giữ.',503,'MEDIA_POINTER_WRITE_FAILED');
    }
  }
}
