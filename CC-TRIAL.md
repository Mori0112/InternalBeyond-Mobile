# IB Mobile 文字单聊试用版

基于 Mori0112/InternalBeyond-Mobile 的 ae80033fcf4c4e4089fd9d2b8348e07f95171d46，保留 Sui 的署名及 LICENSE。本版修改 index.html 新增 Tidal Desktop Channel 入口，并调整 ib-sw.js 的缓存范围。仅限非商业用途。

## 安装前

这是静态网页包，尚未部署。单独打开文件无法连接。使用自己控制的 HTTPS 站点。请先检查现有 nginx 配置、站点路径及中继版本。现有 Tidal 路径 /chat/ 和中继路径 /relay/ 都保留。建议使用单独受信任的 HTTPS 子域，在该域名下把 /relay/ 转发到已配置的中继，把静态文件作为 /ib/ 发布。若与 Tidal 同域部署，两个应用可以访问同一域的浏览器存储，请勿加载不受信任的脚本、插件或备份。避免覆盖已有目录，避免把连接密钥写入配置、网址、日志或 Git。中继请求与响应应禁用代理缓存。

如使用 nginx 且将 index.html、ib-sw.js、manifest.webmanifest、两张图标、LICENSE 及 apps/ 放到 /var/www/ib，已有 /relay/ 转发的目标站点 server 块中可参考以下独立配置。先核对路径、备份配置并通过 nginx -t 检查后再重载。

```nginx
location = /ib { return 301 /ib/; }
location ^~ /ib/ {
    root /var/www;
    index index.html;
    try_files $uri $uri/ =404;
    add_header Cache-Control "no-cache";
}
```

## 试聊

1. 在 WSL 运行已接入 Tidal Channel 的 Claude Code。用 /status 确认登录的是订阅账号，留意是否开启额外付费。Tidal 选择 Desktop，试聊过程中不要切换到 API。
2. 从自己部署的 /ib/ 打开，解锁后进入聊天列表，点“连接 Claude Code”。核对页面显示的中继域名，输入 Tidal 连接密钥。密钥仅在当前页面内存中使用。断开或刷新后需重新输入。
3. 试发一句短消息，确认只出现一次并收到回复。锁屏后再打开页面查看补收。顶部显示“中继已连接”仅说明中继可用，不代表 WSL 在线。发送结果不确定时先去 Tidal 核对，再决定是否重发。
4. 点击会话中继状态条可断开。停用时可直接回到原来的 Tidal，移除新增的静态路径即可。需要保留记录时先导出备份。

## 范围与限制

- 单人主对话的文字收发，共用 Tidal 收件箱。首次连接会分页读取历史来定位末尾，不导入之前的消息。之后前台定时读取新增记录，后台暂停，恢复前台补收。同步到 IB 的消息会保存在浏览器中，也可能进入 IB 备份。请勿将备份发给他人。
- 本版依赖 GET /relay/app/brain 返回 desktop、POST /relay/app/send 及 GET /relay/app/history。发送前检查模式，检查与发送为两次请求，无法阻止其他设备在中间切换模式。旧中继缺少检查接口时会停止连接。没有修改中继，也无法在网页判断 CC 实际计费方式。其他 IB 功能仍依赖各自的配置。
- 不转发 IB 的提示词、记忆、群聊或工具调用。请在 Tidal 中查看图片和附件。没有单独推送服务。试用阶段请只开一个 IB 标签页。
- channel.test.cjs 为模拟测试。在仓库根目录使用 Node.js 20+ 执行 node channel.test.cjs。尚未完成手机浏览器实测和真实账号联调。
