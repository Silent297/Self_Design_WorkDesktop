export function mountModelConfig(panel) {
  const button=document.createElement('button');button.textContent='模型配置';button.dataset.modelOpen='';(panel.querySelector('[data-agent-view="real"] .agent-tools')||panel.querySelector('.agent-tools')).append(button);
  const dialog=document.createElement('dialog');dialog.className='owned-agent-dialog model-config-dialog';
  dialog.innerHTML=`<form><h3>模型配置</h3><p>单独配置兼容 Chat Completions 的 HTTPS 接口。仅保留在本次进程内存，退出需重新填写；保存不会发请求。请在「模型对话」中连接并发送。修改或清除前先断开模型。</p>
    <label>API 基础地址<input name="baseURL" type="url" aria-label="模型 API 基础地址" placeholder="https://api.example.com/v1" required></label>
    <label>模型名称<input name="model" aria-label="模型名称" required></label>
    <label>API 密钥<input name="apiKey" type="password" aria-label="模型 API 密钥" autocomplete="off" required></label>
    <label>上下文长度<input name="contextWindow" type="number" value="32768" min="1024" max="2000000" required></label>
    <label>最大输出 Token<input name="maxTokens" type="number" value="2048" min="1" required></label>
    <p role="status" class="model-config-status"></p><button type="submit">保存到本次进程</button><button type="button" data-model-clear>清除配置</button><button type="button" data-model-close>关闭配置</button></form>`;
  const form=dialog.querySelector('form'),status=dialog.querySelector('[role="status"]');
  const key=()=>form.elements.namedItem('apiKey');
  function show(r){status.textContent=r.ok?(r.data.configured?`已在内存保存：${r.data.model}；未发送请求。`:'尚未配置模型。'):'配置未保存，请检查 HTTPS 地址、模型名、密钥和长度参数；原配置保留。';}
  button.addEventListener('click',async()=>{panel.append(dialog);dialog.showModal();try{show(await window.workbench.modelConfig('status'));}catch{status.textContent='配置服务不可用。';}});
  form.addEventListener('submit',async e=>{e.preventDefault();const input=Object.fromEntries(new FormData(form));input.contextWindow=Number(input.contextWindow);input.maxTokens=Number(input.maxTokens);key().value='';try{show(await window.workbench.modelConfig('configure',input));}catch{status.textContent='配置服务不可用。';}finally{input.apiKey='';}});
  dialog.querySelector('[data-model-clear]').addEventListener('click',async()=>{key().value='';try{show(await window.workbench.modelConfig('clear'));}catch{status.textContent='配置服务不可用。';}});
  dialog.querySelector('[data-model-close]').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{key().value='';dialog.remove();});
}
