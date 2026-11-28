const errorMessages = {
  INVALID_MODEL_CONFIG: '请检查模型名称、接口地址、密钥和长度。地址支持 HTTPS 和本机 127.0.0.1 HTTP。更换接口地址时需输入该接口的密钥。',
  MODEL_STORAGE_UNAVAILABLE: '系统的凭据加密不可用。',
  MODEL_STORAGE_READ_FAILED: '无法读取这台设备保存的模型配置。',
  MODEL_STORAGE_WRITE_FAILED: '配置保存失败，请重试。',
  MODEL_CONFIG_CHANGED: '配置已在另一个窗口更新，请核对后重试。',
  SERVICE_BUSY: '断开当前模型后即可修改配置或切换模型。',
};
export const runtimeMessages = {
  DSH_RUNTIME_NOT_FOUND: '找不到 DSH 运行时。请在模型配置中选择 DeepSeek Harness.exe。',
  DSH_RUNTIME_UNSUPPORTED: '所选 DSH 版本不受支持。请使用兼容的 Windows x64 DSH 0.2.1-rc.5。',
  DSH_RUNTIME_SETTINGS: '无法读取或保存 DSH 路径，请重新选择。',
};
const fields = ['name', 'baseURL', 'model', 'contextWindow', 'maxTokens'];

export function mountModelConfig(panel) {
  const real = panel.querySelector('[data-agent-view="real"]');
  const picker = real.querySelector('[data-active-model]');
  const button = document.createElement('button');
  button.textContent = '模型配置';
  button.dataset.modelOpen = '';
  real.querySelector('.agent-tools').append(button);

  const dialog = document.createElement('dialog');
  dialog.className = 'owned-agent-dialog model-config-dialog';
  dialog.setAttribute('aria-label', '模型配置');
  dialog.innerHTML = `<form>
    <div class="agent-dialog-heading"><h3>模型配置</h3><button type="button" data-model-close>关闭</button></div>
    <div class="model-config-bar">
      <label>已保存的模型<select aria-label="已保存的模型" data-model-edit></select></label>
      <button type="button" data-model-new>新增模型</button>
    </div>
    <fieldset>
      <label>显示名称<input name="name" maxlength="160" required></label>
      <label>API 基础地址<input name="baseURL" type="url" aria-label="模型 API 基础地址" placeholder="https://api.example.com/v1" required></label>
      <p class="model-config-note">本机接口可以使用 http://127.0.0.1:端口/v1，其他地址使用 HTTPS。</p>
      <label>模型名称<input name="model" aria-label="模型名称" required></label>
      <label>API 密钥<input name="apiKey" type="password" aria-label="模型 API 密钥" autocomplete="off"></label>
      <div class="model-config-limits">
        <label>上下文长度<input name="contextWindow" type="number" value="32768" min="1024" max="2000000" required></label>
        <label>最大输出 Token<input name="maxTokens" type="number" value="2048" min="1" required></label>
      </div>
    </fieldset>
    <p class="model-config-note">API 密钥由系统加密保存在本机。点击发送时，当前对话上下文会发给所选模型服务。</p>
    <p role="status" class="model-config-status"></p>
    <div class="model-config-actions"><button type="submit">保存模型</button><button type="button" data-model-clear>删除模型</button></div>
    <p class="model-config-note" data-runtime-status role="status"></p>
    <button type="button" data-runtime-choose>选择 DSH 运行时</button>
  </form>`;
  const form = dialog.querySelector('form');
  const edit = dialog.querySelector('[data-model-edit]');
  const key = form.elements.namedItem('apiKey');
  const status = dialog.querySelector('.model-config-status');
  const pickerStatus = real.querySelector('.owned-model-status');
  const remove = dialog.querySelector('[data-model-clear]');
  const submit = dialog.querySelector('[type=submit]');
  const runtimeStatus = dialog.querySelector('[data-runtime-status]');
  const runtimeButton = dialog.querySelector('[data-runtime-choose]');
  let snapshot = { profiles: [], activeId: null }, phase, editedId = '', pending = false, deleting = false;

  function options(select, emptyLabel, id) {
    select.replaceChildren(new Option(emptyLabel, ''),
      ...snapshot.profiles.map(profile => new Option(profile.name, profile.id)));
    select.value = id || '';
  }
  function busy() { return pending || ['connecting', 'connected', 'closing'].includes(phase); }
  function updateControls() {
    picker.disabled = busy() || !snapshot.profiles.length || !!snapshot.storageError;
    picker.title = busy() ? '断开模型后可以切换' : '选择下次连接使用的模型';
    edit.disabled = pending;
    form.querySelector('fieldset').disabled = busy() || !!snapshot.storageError;
    submit.disabled = busy() || !!snapshot.storageError;
    remove.disabled = busy() || !editedId || !!snapshot.storageError;
    remove.textContent = deleting ? '确认删除' : '删除模型';
  }
  function fill(id) {
    editedId = id || '';
    const profile = snapshot.profiles.find(item => item.id === id);
    options(edit, '新增模型', editedId);
    for (const name of fields) {
      const defaultValue = name === 'contextWindow' ? 32768 : name === 'maxTokens' ? 2048 : '';
      form.elements.namedItem(name).value = profile?.[name] ?? defaultValue;
    }
    key.value = '';
    key.required = !profile;
    key.placeholder = profile ? '留空保留已保存的密钥' : '';
    deleting = false;
    updateControls();
  }
  function accept(result) {
    if (!result.data?.profiles) return;
    snapshot = result.data;
    options(picker, '请选择模型', snapshot.activeId);
    updateControls();
  }
  async function call(method, input, output) {
    if (pending) return null;
    pending = true;
    updateControls();
    try {
      const result = await window.workbench.modelConfig(method, input);
      accept(result);
      output.textContent = errorMessages[result.error?.code || result.data?.storageError]
        || (result.ok ? '' : '模型配置服务不可用。');
      return result.ok ? result.data : null;
    } catch {
      output.textContent = '模型配置服务不可用。';
      return null;
    } finally {
      pending = false;
      updateControls();
    }
  }
  async function runtimeCall(method) {
    runtimeButton.disabled = true;
    try {
      const result = await window.workbench.dshRuntime(method);
      if (result.data?.canceled) return;
      runtimeStatus.textContent = result.ok
        ? (result.data.executable ? `DSH 运行时：${result.data.executable}` : '连接时会检测常用 DSH 安装目录。')
        : runtimeMessages[result.error?.code] || '先断开工作台中的模型和合成会话，再更换 DSH 运行时。';
    } catch { runtimeStatus.textContent = 'DSH 配置服务不可用。'; }
    finally { runtimeButton.disabled = false; }
  }
  runtimeButton.addEventListener('click', () => void runtimeCall('choose'));
  button.addEventListener('click', async () => {
    panel.append(dialog);
    fill(snapshot.activeId);
    dialog.showModal();
    void runtimeCall('status');
    const result = await call('status', undefined, status);
    if (result && dialog.open) {
      fill(result.activeId);
      if (busy()) status.textContent = errorMessages.SERVICE_BUSY;
    }
  });
  dialog.querySelector('[data-model-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { key.value = ''; dialog.remove(); });
  edit.addEventListener('change', () => { status.textContent = ''; fill(edit.value); });
  dialog.querySelector('[data-model-new]').addEventListener('click', () => { status.textContent = ''; fill(''); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy()) return;
    const previous = new Set(snapshot.profiles.map(item => item.id));
    const input = Object.fromEntries(new FormData(form));
    input.contextWindow = Number(input.contextWindow);
    input.maxTokens = Number(input.maxTokens);
    if (editedId) input.id = editedId;
    key.value = '';
    const result = await call('save', input, status);
    input.apiKey = '';
    if (result && dialog.open) {
      fill(input.id || result.profiles.find(item => !previous.has(item.id))?.id);
      status.textContent = '模型已保存。';
    }
  });
  remove.addEventListener('click', async () => {
    if (!deleting) {
      deleting = true;
      status.textContent = '再次点击确认删除该模型配置。';
      updateControls();
      return;
    }
    const result = await call('remove', { id: editedId }, status);
    if (result) {
      fill(result.activeId);
      status.textContent = result.profiles.length ? '模型配置已删除。' : '尚未配置模型。';
    }
  });
  picker.addEventListener('change', async () => {
    if (picker.value) await call('select', { id: picker.value }, pickerStatus);
    picker.value = snapshot.activeId || '';
  });
  void call('status', undefined, pickerStatus);
  return { setPhase(next) { phase = next; updateControls(); } };
}
