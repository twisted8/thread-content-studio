(async()=>{
  const box=document.createElement('aside');
  box.id='setup-status';box.setAttribute('aria-live','polite');
  box.style.cssText='position:fixed;bottom:16px;left:16px;z-index:20;max-width:min(380px,calc(100vw - 32px));background:#fff;border:1px solid #e9e2e7;border-radius:12px;padding:10px 14px;font:12px/1.6 system-ui;box-shadow:0 4px 18px #0000000d';
  try{
    const response=await fetch('/api/setup');if(!response.ok)return;
    const state=await response.json();
    if(state.signedIn&&state.authMethod==='chatgpt')return;
    const message=document.createElement('p');
    message.textContent=!state.codexInstalled?'Cần cài Codex CLI để viết bằng tài khoản của bạn.':state.authMethod==='apiKey'?'Codex đang dùng API key. Muốn dùng subscription, đăng nhập lại bằng ChatGPT.':'Cần đăng nhập Codex bằng tài khoản ChatGPT của bạn.';
    const command=document.createElement('code');command.textContent=!state.codexInstalled?'npm install -g @openai/codex':state.authMethod==='apiKey'?'codex logout → codex login':'codex login';
    const note=document.createElement('p');note.textContent='Chạy trong Terminal, sau đó tải lại trang. Vẫn có thể biên tập và quản lý bài khi chưa nối AI.';
    const close=document.createElement('button');close.textContent='Đóng';close.type='button';close.onclick=()=>box.remove();close.style.cssText='margin-top:6px;text-decoration:underline';
    box.append(message,command,note,close);document.body.append(box);
  }catch{}
})();
