import {executeSecurity,credentialAccount} from './secret-store.mjs';
import {createHash} from 'node:crypto';
import {AppError} from './domain.mjs';

const MiB=1024*1024;
const SERVICES={
  cloudName:'thread-content-studio.cloudinary.cloud-name',
  apiKey:'thread-content-studio.cloudinary.api-key',
  apiSecret:'thread-content-studio.cloudinary.api-secret'
};
const FILES=new Map([
  ['.jpg',{mime:'image/jpeg',max:8*MiB}],
  ['.jpeg',{mime:'image/jpeg',max:8*MiB}],
  ['.png',{mime:'image/png',max:8*MiB}],
  ['.mp4',{mime:'video/mp4',max:1024*MiB}],
  ['.mov',{mime:'video/quicktime',max:1024*MiB}]
]);



const clean=value=>String(value??'').trim();
const invalidFile=()=>new AppError('File media không hợp lệ hoặc vượt giới hạn Threads.',400,'MEDIA_FILE_INVALID');

export function cloudinarySignature(params,secret){
  const source=Object.entries(params).filter(([,value])=>value!==undefined&&value!==null&&value!=='').sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>`${key}=${value}`).join('&');
  return createHash('sha1').update(source+secret).digest('hex');
}

export class CloudinaryUploadSigner{
  constructor({account=credentialAccount(),execute=executeSecurity,now=()=>new Date(),folder='thread-studio/threads'}={}){
    this.account=account;this.execute=execute;this.now=now;this.folder=folder;
  }

  validate({name,mimeType,bytes}={}){
    const filename=clean(name),mime=clean(mimeType).toLowerCase(),size=Number(bytes);
    if(!filename||filename.length>255||/[\\/]/.test(filename)||!Number.isSafeInteger(size)||size<=0)throw invalidFile();
    const dot=filename.lastIndexOf('.'),extension=dot>=0?filename.slice(dot).toLowerCase():'',rule=FILES.get(extension);
    if(!rule||rule.mime!==mime||size>rule.max)throw invalidFile();
  }

  async read(service){return clean(await this.execute(['find-generic-password','-w','-s',service,'-a',this.account]))}

  async sign(input){
    this.validate(input);
    let cloudName,apiKey,apiSecret;
    try{
      [cloudName,apiKey,apiSecret]=await Promise.all([this.read(SERVICES.cloudName),this.read(SERVICES.apiKey),this.read(SERVICES.apiSecret)]);
      if(!/^[A-Za-z0-9_-]+$/.test(cloudName)||!apiKey||!apiSecret)throw Error('missing credential');
    }catch{
      throw new AppError('Chưa cấu hình quyền upload Cloudinary trên máy này.',503,'MEDIA_UPLOAD_NOT_CONFIGURED');
    }
    const timestamp=Math.floor(new Date(this.now()).getTime()/1000);
    if(!Number.isSafeInteger(timestamp)||timestamp<=0)throw new AppError('Không tạo được chữ ký upload Cloudinary.',503,'MEDIA_UPLOAD_NOT_CONFIGURED');
    return {cloudName,apiKey,timestamp,folder:this.folder,signature:cloudinarySignature({folder:this.folder,timestamp},apiSecret),uploadUrl:`https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`};
  }
}
