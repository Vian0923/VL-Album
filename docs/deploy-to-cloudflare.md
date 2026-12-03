# Deploy to Cloudflare 一键部署模板

**验证状态：官方规范已核对，发行模板已完成本地打包预检，一键部署仍待公开后用安卓真机验证。** 现在可按[六文件部署教程](deploy.md)建馆。

本仓根目录就是 Worker 模板。Wrangler 配置中的 `DB` 只声明绑定名，由部署流程配置新的 D1。示例配置 `.dev.vars.example` 只声明一项必填 Secret `OWNER_PASSWORD`。访客口令可在建馆后按需添加。

Cloudflare 官方按钮支持公开的 GitHub 和 GitLab Worker 源码仓库。部署页预期由用户选择仓库及 Worker 名称，创建独立 D1，并输入主人网站口令。[官方按钮说明](https://developers.cloudflare.com/workers/platform/deploy-buttons/) · [Wrangler 资源自动配置](https://developers.cloudflare.com/changelog/post/2025-10-24-automatic-resource-provisioning/)

## 待验证的按钮

发行仓公开后，把 `OWNER/REPOSITORY` 换成公开发行仓路径，先用这段地址做验收。通过后，将按钮加到 README 的部署小节。

```markdown
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/OWNER/REPOSITORY)
```

## 安卓验收步骤

1. 用独立测试项目从按钮打开设置，选择新的 GitHub 仓库和自定义 Worker 名称。核对 Cloudflare 创建的 Worker 和生成仓库中 `wrangler.jsonc` 的 `name` 一致。
2. 确认按钮页面为 `DB` 新建独立 D1。若页面自动填入已有数据库，返回选择新建。
3. 仅填写 `OWNER_PASSWORD`，核对其保存为该 Worker 的运行时 Secret。观察 `VISITOR_PASSWORD` 是否可省略，并确认部署成功。如果首次页面未自动要求主人口令，记录该项尚未通过，再用手动教程中的正确设置入口完成试用。
4. 登录主人入口、启用随附网页并设相册解密密码。用无痕窗口走访客入口，再验证设置访客网站口令后的入口变化；两种访问方式下访客均为只读。
5. 通过后再显示正式按钮。如果从按钮创建新 D1 或输入必需 Secret 仍需手动步骤，在 README 标注实测流程并保留六文件包下载。
