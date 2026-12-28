# IB 服务器存储 V1

把 IB 的浏览器数据保存成可恢复的服务器版本。VPS 是持久保存处，浏览器仍保留工作副本。

此版本按单人、一次只打开一个 IB 页面设计。它是自动保存与显式恢复，不提供多设备实时合并、逐条在线查询或后台保证送达。服务器已有新版本时，旧设备暂停上传，用户选择恢复服务器版本或明确把本机保存为新版本。未出现“已存服务器”前，最新改动仍可能仅在本机。

## 保存什么

- `InternalBeyondDB` 与所有 `IB_` 开头的 IndexedDB 数据库，包含库版本、对象仓、索引、主键和值。
- 对话、暂存 CC 消息、设置、收藏、文件、记忆、日历等原生数据。
- 图片、音频、视频等实际存进这些数据库的 Blob、File、ArrayBuffer。网络歌曲与外部链接不会被下载成为附件。
- `ib_`、`ib.`、`ibf_`、`gd16-` 开头的 localStorage 数据；`ib_server_` 同步凭据和元数据始终排除。
- 不读取 sessionStorage、其他站点、Cookie、浏览器密码。CC relay 的会话授权仍需单独连接。

生产依赖只有 Ubuntu 自带 Python 3 与 SQLite，浏览器需要 HTTPS、IndexedDB.databases、Web Locks、Web Crypto。服务器 API 固定同源 `/ib-data/`，不经过模型，不额外调用模型 API。

## 持久性与限制

每份数据库在一个只读事务中读取，捕获期间检测到写入则重试，最多三次；持续写入时提示稍后重试。附件和值编码后切成至多 2 MiB 的块，SHA-256 校验、重复块复用；仅在全部块齐全且版本号匹配时，在 SQLite 事务中提交完整清单。发送结果不明时，持久化的操作编号保证重试不会产生重复提交。这个保证针对服务器版本提交，不改变原 CC relay 的消息发送协议。

本版快照总上限为 512 MiB，包含附件 base64 编码后的体积；仍会在浏览器内读取完整工作副本，较大图库会占用较多内存。默认每六小时检查并保存改动；点击“立即备份到服务器”按钮可以直接上传，无需导出文件，后台或关闭页面不能保证完成。上传中断后下次继续检查，旧完整版本仍可用。每个版本是完整恢复点，服务保留最近 10 版；每日还保留最近 10 份本机 SQLite 备份。浏览器自动存储和服务端存储都不是不可损坏保证。

一次只打开一个带此模块的 IB 页面。运行中的页面持有 Web Lock，恢复页必须独占取得锁。旧版页面没有这把锁，首次迁移务必关闭旧页面。版本冲突不会自动覆盖；没有可靠服务器确认时，页面不会宣称保存成功。

## 安装到现有 VPS

不要安装到 WSL。需要在已有 nginx 和 `/var/www/ib/index.html` 的 VPS 上，以 root 运行。

将本目录放到 VPS 后运行：

```bash
python3 server-storage/install.py
```

首次会询问当前 IB 的 HTTPS 网址，可粘贴完整 `/ib/` 链接。安装器只取其域名作为允许的 Origin。默认使用 `/etc/nginx/conf.d/tidal-echo.conf`，只在唯一的 `/chat/` location 旁添加 `/ib-data/`，无法确定时退出，不猜配置。自定义路径可用 `--nginx-site` 和 `--web-root`。此安装路径假定页面访问入口为 `/ib/`。

- 程序 `/opt/ib-storage/`。
- 数据 `/var/lib/ib-storage/ib.sqlite3`，SQLite WAL 开启且同步级别 FULL。
- 独立服务账号 `ib-storage`，只监听 `127.0.0.1:3012`，nginx 转发；不新增公网监听。
- 独立高熵密钥 `/etc/ib-storage/key`，目录 0700、文件 0600；重新安装保留原密钥与数据。
- `ib-storage.service` 与 `ib-storage-backup.timer`。每天北京时间 04:15 附近运行一致性备份并清理孤立上传块。
- nginx 与原 IB HTML 备份到 `/root/ib-trial/*before-storage*`。

安装器会在当前 VPS 的 HTML 中加入一行独立脚本，不替换整份 HTML，因此不会覆盖 CC 刚部署的其他 UI 修改。以后重新部署 HTML 时，需保留 `<script id="ib-server-sync" src="server-sync.js"></script>`。仓库本分支也包含这行。

首次安装未迁移数据。确认 `systemctl status ib-storage` 正常后，在私人的 VPS 终端读取密钥，复制到 `/ib/server-storage.html`。不要把密钥发到聊天、提交 GitHub 或加入 URL。

## 首次迁移与换设备

1. 在数据最完整的手机上，先用 IB 原生 Data 导出一次备份（包含媒体选项）。
2. 关闭其他 IB 页面。在同一浏览器打开 `/ib/server-storage.html`。
3. 输入独立存储密钥，点“连接服务器”。服务器为空时，选择“首次上传／处理版本冲突”。程序先下载完整本机恢复文件；请确认已下载。
4. 等到“已存服务器”。返回聊天，后续更改按六小时间隔自动保存。首次上传失败不会清空本机。
5. 新手机或清网站数据后，先打开管理页，输入密钥，选择“用所选服务器版本恢复本机”。不要用新设备的空数据上传覆盖已有版本。
6. 恢复前先下载本机备份，再确认替换。恢复是多数据库操作，不能跨库原子提交；若中断，会留下恢复标志，完成前阻止回到聊天。可重复从服务器恢复，或用本功能导出的完整本机 JSON 文件恢复。
7. 聊天页和服务器管理页都有“立即备份到服务器”按钮。首次迁移完成后点击即可直接上传；没有变化时只核对服务器，不另占一个版本。该按钮不会自动解除版本冲突、覆盖其他设备版本，也不会触发本机 JSON 文件下载。手动保存成功后重新计算六小时间隔。
8. 恢复历史旧版本后，服务器头版本仍较新，自动保存会暂停。若决定以旧版本为准，明确选择“首次上传／处理版本冲突”发布一个新的头版本。

由于全部数据库随版本恢复，应使用相同或兼容的 IB 应用版本。旧应用不一定能打开更新版数据库。原生 IB 导出文件继续通过原生 Data 导入，本模块的恢复文件通过本模块导入。

## 备份与回滚

`/var/lib/ib-storage/backups/` 的 SQLite 副本与数据库同在这台 VPS，**不是异地备份**。尚未配置 VPS 外的加密存放目的地，不能承诺 VPS 丢失后自动恢复。下一步应选独立存放位置，再配置加密和定期外传。备份包含 API 凭据与聊天等私密数据，不可公开下载或提交代码仓库。

立即生成本机一致性备份：

```bash
systemctl start ib-storage-backup.service
```

停用自动同步可从管理页退出连接（服务器数据保留）。撤回部署时先停用 `ib-storage.service` 与备份 timer，恢复 HTML 备份；保留 SQLite、密钥和备份目录，不删除数据。不要直接 `cp` 正在使用的 SQLite 主文件而忽略 WAL；使用随附备份命令。迁移到新 VPS 时先停止服务，妥善搬迁密钥与一致性数据库副本，再启动。

API 不支持匿名读写；密钥通过请求头，不在 URL。它授权整个私人数据空间，并非逐人账号系统；任何拿到它的人都能读取和保存版本。保护设备、域名、TLS、数据库和密钥均必要。前端现有第三方脚本权限未在此项目中全面审计，此模块不能消除原前端的所有风险。不要把“放 VPS”理解为自动端到端加密。

## 测试

```bash
python3 -m unittest discover -s server-storage -p test_server.py -v
cd server-storage
npm install --ignore-scripts
node test_client.cjs
```

后端测试覆盖鉴权、跨 Origin 拒绝、断线重复提交、并发旧版本冲突、缺块拒绝、备份完整性与历史保留。客户端使用 fake-indexeddb，与真实本机 HTTP 服务测试编解码、二进制附件、跨库与索引恢复、命名空间隔离、不上传同步密钥、丢失确认、离线、冲突、完整 JSON 恢复与事务完成通知。未在目标华为/iPhone 真机或真实 VPS 上验收。

参考：Python sqlite3 的 Connection.backup（https://docs.python.org/3/library/sqlite3.html）、MDN IndexedDB transaction（https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction）、nginx client_max_body_size（https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size）。

