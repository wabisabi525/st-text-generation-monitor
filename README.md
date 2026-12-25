# 文字生成监控 · SillyTavern

独立扩展，不依赖 VoiceHub，不需要 API Key，不接管酒馆的文字生成。

## 安装

1. 在酒馆「扩展 → 安装扩展」输入 `https://github.com/wabisabi525/st-text-generation-monitor.git`。如已通过旧 VoiceHub 的 Compose 文件挂载监控前端，先停用旧副本，避免重复加载。
2. 打开「扩展 → 文字生成监控」，开启「记录事件」。此时日志只在当前标签页，可以手动导出。

## 可选：把日志留在 NAS

内置接收器复用酒馆的账号会话与 CSRF，不开新端口、不需要额外容器。启用前先审核酒馆 `plugins` 目录内的其他插件。

1. 把 Releases 的服务端 ZIP 解压到现有的 `plugins` 挂载目录。或将本仓库 `server-plugin/index.mjs` 放在 `plugins/text-generation-monitor/index.mjs`。
2. 建议用负责排障的 NAS SSH 账号预先在酒馆数据目录创建权限 `0700` 的 `_text-generation-monitor`。若酒馆容器以 root 运行，接收器会让日志归该目录所有者，权限为 `0600`，便于该 SSH 账号直接读取。非 root 容器应使用相同 UID，或由 NAS 管理员通过 `sudo` 读取。保留原账号和认证配置，启用 `enableServerPlugins: true`，重启酒馆。不需修改已有 `plugins` / `data` 挂载的 Compose。
3. 在用于复现的手机标签页开启「记录事件」及「同步到此酒馆的服务器」。出现「NAS 已收到」即表示事件已写入 NAS。暂时断线的事件会在同一标签页恢复后补传；不要关闭该标签页。

NAS 日志在酒馆数据目录 `_text-generation-monitor/events.ndjson`，轮转文件为 `events.previous.ndjson`。文件各约 512 KiB，不向公网暴露下载接口。保留 `data` 挂载即可跨重建保留日志。只授权 NAS 管理员读取，例如：

```sh
sudo tail -n 100 /path/to/sillytavern/data/_text-generation-monitor/events.ndjson
```

日志只有随机标签页标识、次序、事件类型、浏览器时间、服务器收到时间和可选的后台间隔。**没有对话、提示词、账号名或密钥，也不上传给 OpenAI 或任何第三方。** 已授权的排障人员可以在复现时经 SSH 查看；本扩展不会让聊天助手在会话之外持续在线。关闭同步后，不再发送新事件。面板清空只清当前标签页及待同步队列，不删除 NAS 已收到的记录。

## 复现文字中断

开启记录后打一个标记，发送消息，看到首字后切后台约 15 秒，再返回。请分别在 Safari 和 Edge 做一轮，并记录当时用的是内网还是公网。

返回后可以比较 `hidden`、`visible`、`token` 和结束事件。iOS 挂起时网页代码可能不再执行，后台空档不能证明 NAS 或模型停止；服务器收到时间也不是模型生成时间。必要时按时间对照 NAS 的酒馆、入口代理和模型日志。扩展不会补全或恢复中断的回复。

## 开发验证

```sh
node --test tests/server.test.mjs
```
