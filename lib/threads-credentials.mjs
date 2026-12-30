import {executeSecurity,credentialAccount} from './secret-store.mjs';
import {AppError} from './domain.mjs';

const SERVICES={
  token:'thread-content-studio.threads-token',
  userId:'thread-content-studio.threads-user-id',
  expiresAt:'thread-content-studio.threads-token-expires-at'
};
const DEFAULT_ACCOUNT=credentialAccount();
const THIRTY_DAYS=30*24*60*60*1000;



const cleanOutput=value=>String(value??'').trim();
const publicStatus=(credential,refreshed=false,warning='')=>({
  connected:true,
  username:credential.username,
  userId:credential.userId,
  expiresAt:credential.expiresAt,
  refreshed,
  warning
});

export class ThreadsCredentials{
  constructor({account=DEFAULT_ACCOUNT,execute=executeSecurity,username=account}={}){
    this.account=account;this.username=username;
    this.execute=execute;
  }

  async read(service){
    return cleanOutput(await this.execute(['find-generic-password','-w','-s',service,'-a',this.account]));
  }

  async load(){
    try{
      const token=await this.read(SERVICES.token);
      const userId=await this.read(SERVICES.userId);
      const rawExpiry=await this.read(SERVICES.expiresAt);
      const expiresAt=Number(rawExpiry);
      if(!token||!userId||!Number.isSafeInteger(expiresAt)||expiresAt<=0)throw new Error('invalid credential');
      const username=this.execute===executeSecurity?await this.read('thread-content-studio.threads-username'):this.username;
      if(!username)throw Error('missing username');
      return {username,userId,token,expiresAt};
    }catch{
      throw new AppError('Chưa kết nối tài khoản Threads trên máy này.',503,'THREADS_NOT_CONNECTED');
    }
  }

  async saveToken({token,expiresAt},{previous}={}){
    if(typeof token!=='string'||!token||!Number.isSafeInteger(expiresAt)||expiresAt<=0)throw new AppError('Token Threads mới không hợp lệ.',502,'THREADS_REFRESH_INVALID');
    let tokenWritten=false;
    try{
      await this.execute(['add-generic-password','-U','-s',SERVICES.token,'-a',this.account,'-w',token]);
      tokenWritten=true;
      await this.execute(['add-generic-password','-U','-s',SERVICES.expiresAt,'-a',this.account,'-w',String(expiresAt)]);
    }catch{
      let rollbackFailed=false;
      if(tokenWritten&&typeof previous?.token==='string'&&previous.token&&Number.isSafeInteger(previous.expiresAt)){
        try{
          await this.execute(['add-generic-password','-U','-s',SERVICES.token,'-a',this.account,'-w',previous.token]);
          await this.execute(['add-generic-password','-U','-s',SERVICES.expiresAt,'-a',this.account,'-w',String(previous.expiresAt)]);
        }catch{rollbackFailed=true}
      }
      if(rollbackFailed)throw new AppError('Keychain có thể đang chứa token và hạn dùng không đồng bộ. Cập nhật lại cả hai trước khi đăng.',500,'THREADS_KEYCHAIN_RECONCILE');
      throw new AppError('Không cập nhật được token Threads trong Keychain.',500,'THREADS_KEYCHAIN_WRITE');
    }
  }
}

export async function ensureFreshCredential({credentials,client,now=Date.now,refreshBeforeMs=THIRTY_DAYS}){
  const credential=await credentials.load();
  const nowMs=now();
  if(credential.expiresAt*1000-nowMs>refreshBeforeMs)return {credential,status:publicStatus(credential)};
  try{
    const refreshed=await client.refreshToken({token:credential.token});
    if(typeof refreshed?.token!=='string'||!refreshed.token||!Number.isSafeInteger(refreshed.expiresIn)||refreshed.expiresIn<=0)throw new Error('invalid refresh');
    const next={...credential,token:refreshed.token,expiresAt:Math.floor(nowMs/1000)+refreshed.expiresIn};
    await credentials.saveToken(next,{previous:credential});
    return {credential:next,status:publicStatus(next,true)};
  }catch(error){
    if(['THREADS_KEYCHAIN_WRITE','THREADS_KEYCHAIN_RECONCILE'].includes(error?.code))throw error;
    if(credential.expiresAt*1000<=nowMs)throw new AppError('Token Threads đã hết hạn. Kết nối lại tài khoản trước khi đăng.',401,'THREADS_TOKEN_EXPIRED');
    return {credential,status:publicStatus(credential,false,'Không tự làm mới được token; token hiện tại vẫn được giữ.')};
  }
}
