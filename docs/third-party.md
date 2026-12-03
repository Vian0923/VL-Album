# 项目授权与第三方资源

VL Album 项目源码采用 GNU Affero General Public License v3.0（仅第 3 版，SPDX `AGPL-3.0-only`）。[许可全文](../LICENSE)

修改后作为在线服务运行的版本，应遵守 AGPL-3.0 第 13 条，向与之通过网络交互的用户显著提供取得对应源码的方式。公开发布网页包和部署包时，发行页同处提供对应的完整源码。用户保存的馆藏、照片、口令和个人数据不在项目源码授权范围内。

| 内容 | 授权及随包义务 |
| --- | --- |
| JSZip 3.10.1 | 采用上游提供的 MIT 许可选项，保留版权与完整许可文本。 |
| JSZip 内嵌组件 | pako 的 MIT 和 zlib 声明，lie、immediate、setImmediate 的 MIT 声明随文件保留。 |
| Noto Serif CJK SC Regular 字体子集 | SIL OFL 1.1，保留原版权、许可全文及来源。字体单独受 OFL 约束，不与项目代码一起改授 AGPL。若再次修改或重制子集，核对上游保留字体名条件。 |
| 开发工具 | Wrangler 4.169.1（MIT 或 Apache-2.0）、Miniflare 5.20261127.1-beta（MIT）、workerd 1.20261127.1（Apache-2.0）、Playwright Core 1.62.1（Apache-2.0）。按锁文件安装。可选的 Sharp/libvips 开发依赖含 LGPL-3.0-or-later 组件，应保留其上游许可。发行源码及安卓包不附带工具二进制或 `node_modules`。 |
| 项目美术 | 新书封由本项目使用 OpenAI 图像生成工具创作，五枚徽章和纸纹为本次发行原创。项目所有者有权许可的部分按本项目 AGPL-3.0-only 随源码和网页包分发。[素材来源及重建记录](artwork.md) |

第三方完整声明见 [web/vendor/notices.js](../web/vendor/notices.js)，该文件也随生成的两份网页分发。[JSZip 上游许可](https://github.com/Stuk/jszip/blob/v3.10.1/LICENSE.markdown) · [Noto CJK Serif 许可](https://github.com/notofonts/noto-cjk/blob/main/Serif/LICENSE) · [OFL 官方说明](https://openfontlicense.org/ofl-faq/)
