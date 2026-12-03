# 安卓手机从零建馆

准备一个 GitHub 账户、一个 Cloudflare 账户和能解压 ZIP 的手机文件管理器。已有馆藏的用户请走[原位升级](backup-upgrade.md#从-demo-030-升级)。

1. 下载 [VL-Album-Android.zip](../releases/0.4.0/VL-Album-Android.zip)。如果 GitHub 显示文件预览，点 **Download raw file**。已收到发行包时可直接使用。在手机文件管理器中解压，应得到六个文件，其中包括 `worker.js`、`wrangler.jsonc` 和 `album-ui.vlui`。
2. 在自己的 GitHub 新建一个 **Private** 仓库。空仓库点 **uploading an existing file**，已有 README 时点 **Add file → Upload files**。将六个文件上传到仓库首页同一层。看到六个文件分别列出即可。
3. 登录 Cloudflare，进入 **Workers & Pages → Create application**，选择从现有 Git 仓库导入 **Worker**，再连接 **GitHub**。选择刚创建的私有仓库与存放文件的分支，通常是 `main`。

   - 看不到 GitHub 账号时，点 **Add GitHub account**，按提示安装并授权。
   - 看得到账号却找不到仓库时，打开 [GitHub 已安装的应用](https://github.com/settings/installations)，在 **Cloudflare Workers and Pages → Configure** 中授权这个仓库，再返回 Cloudflare 刷新。

4. 创建新 Worker。按随包配置可用 `vl-album-demo`。如需自定义，先在自己仓库的 `wrangler.jsonc` 里改 `name`，然后在 Cloudflare 使用同一个名称。根目录保留默认，部署命令用 `npx wrangler deploy`。手机上找不到上传或设置按钮时，可试用浏览器的「桌面版网站」。
5. 部署成功后，在 **Bindings** 核对 `DB` 指向为本馆新建的 D1。每本相册各用一份 D1。若出现已有数据库，请确认绑定目标再建馆。
6. 在本 Worker 的 **Settings → Variables and Secrets** 添加下表的 `OWNER_PASSWORD`，类型设为 **Secret**。若页面提供运行时 Secret 输入框，也可在部署时填写。密码只填在 Cloudflare 和本相册对应页面。
7. 打开分配到的 **workers.dev** 地址，输入主人网站口令。点 **主人入口 → 安装相册网页 → 暂存随附网页 → 切换到 本次新版 → 返回相册**。若启用了访客口令，登录按钮为 **进入相册**。在装订页设置相册解密密码，看到相册整理台即已建成。

| 设置 | 在哪里填 |
| --- | --- |
| `OWNER_PASSWORD` | Cloudflare 必填 Secret，16–256 个字符。 |
| `VISITOR_PASSWORD` | Cloudflare 可选 Secret，16–256 个字符，与主人网站口令不同。留空时新馆默认允许访客直接进入。 |
| 相册解密密码 | 建册页填写，至少 10 个字符。用于翻开馆藏，请单独保存。 |

## 访客入口

设置有效的 `VISITOR_PASSWORD` 后，首页自动启用访客网站口令。访客通过任一入口取得的都是只读身份，仍要输入相册解密密码。

已有馆的 `VISITOR_ENTRY=password` 或其他旧限制值仍会阻止免口令进入。若要更改旧馆的访问方式，先阅读[原位升级](backup-upgrade.md#从-demo-030-升级)。

## 自有域名

已有 Cloudflare 托管域名时，可在本 Worker 的 **Settings → Domains & Routes → Add → Custom Domain** 添加自己的子域名。启用 HTTPS 后，从新地址重新登录并解锁。[Cloudflare 自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
