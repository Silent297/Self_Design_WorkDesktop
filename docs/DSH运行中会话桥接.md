# DSH 运行中会话桥接

工作台的「外部 DSH → 连接运行中的 DSH」连接已加载插件的 Desktop Host。插件通过宿主的活动 Agent 注册表找到配置指定的会话。同一个宿主处理 DSH 原端和工作台发来的消息，工作台显示该会话的历史、生成中的文本和已提交回复。断开工作台连接后，DSH 照常处理已接收的请求。

## 在测试 profile 启用

插件源码在 [plugins/dsh-workbench-bridge](../plugins/dsh-workbench-bridge)。通过 DSH Desktop 插件管理安装后，bundle 已提供 ID 为 `workdesktop-bridge` 的禁用条目。在获准使用的 profile 的 `cordis.patch.yml` 中按该 ID 启用，填入空闲的本机端口和明确选定的 Session ID。默认只读。

```yaml
- id: workdesktop-bridge
  disabled: false
  config:
    port: 49183
    sessionId: session-your-test-id
    label: DSH 测试会话
    pairingKey: "<64 位十六进制字符>"
```

在直接验证源码的隔离 profile 中，可以用以下条目加载尚未安装的插件。将文件 URL 换成 `bridge.mjs` 的实际位置。

```yaml
- insert:
    - id: workdesktop-bridge
      name: file:///C:/path/to/plugins/dsh-workbench-bridge/bridge.mjs
      config:
        port: 49183
        sessionId: session-your-test-id
        label: DSH 测试会话
        pairingKey: "<64 位十六进制字符>"
```

可在本机用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 生成配对密钥。将密钥保存在对应测试 profile，工作台通过 `http://127.0.0.1:49183/?token=密钥` 配对。桥接 HTTP 请求把密钥放在 Authorization 头中。工作台不会把密钥写入配置、会话快照或日志。插件只监听 IPv4 回环，拒绝带网页 Origin 的请求。

本机 Desktop profile 已为用户指定的会话配置只读桥接。其配对链接保存在该 profile 的 `workdesktop-bridge-pairing.txt`，可复制到工作台开发版的「连接运行中的 DSH」。

在 DSH 侧打开配置所指的会话，再在工作台选择对应行。未激活的会话需要在 DSH 中打开。若插件管理器提示需要重启，按其提示完成一次加载。移除该插件条目并完成热应用后，工作台会显示断线状态。

## 发送与回执

启用发送时，在插件条目的 `config` 中增加 `allowPrompt: true` 和 `receiptDirectory: 'C:/path/to/isolated-profile/workdesktop-receipts'`。回执目录应为该 profile 专用并限当前用户访问。DSH 使用该会话已有的模型、工具和权限。

工作台每次发送生成一个请求 ID。插件在派发前独占写入请求摘要，同 ID 同文本只查询原回执，同 ID 不同文本会被拒绝。会话忙碌时返回明确状态。已接收表示 DSH 已入队，回复以会话事件为准。发送结果不明时，重连并选择同一会话后可使用「核对发送状态」。如果仍显示待确认，在 DSH 中检查原会话。工作台不会自动重发。当前可在 DSH 原端停止生成。

当前桥接能力限定在单个活动会话，文本历史按游标分页，每条显示最多 4096 个字符。桥接未接入工作台业务工具和文件提案。已有 Web Host 历史浏览和工作台自有模型对话继续提供各自的入口。

## 验证

先执行 `npm run build:renderer`，再执行 `node scripts/p5/verify-dsh-bridge.cjs`。脚本会启动本机安装包内的 Desktop Host，使用独立 DSH Home、两个合成 Session 和确定性模型。验证同一宿主进程热加载、单会话配对、历史、实时输出、请求防重、工作台 Electron 界面续聊和热卸载。具体结果保存在 Git 忽略的 `_work/p5/dsh-bridge-*/summary.json`。
