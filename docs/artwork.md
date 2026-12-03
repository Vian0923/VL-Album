# 0.4.0 美术素材来源与重建

## 发行使用的素材

| 素材 | 来源与制作方式 |
| --- | --- |
| `artwork/cover-original.png` | 发行准备期间用 OpenAI 图像生成工具新作。只输入文字，未提供旧版书封、外部图片或第三方作品作参考图。保留了生成工具的原始 1122 × 1402 PNG。 |
| `web/assets/cover.webp` | 从该 PNG 编码的网页版本。保留原分辨率，使用 Pillow 的 WebP 编码，参数为 `quality=84, method=6`。 |
| `web/assets/{fox,home,portrait,vows,wardrobe}.svg` | 发行准备期间直接编写的原创 SVG 路径。保留了旧版图案主题、配色基调和 150 × 84 视图框架。SVG 源文件自包含，使用固定路径和填色。 |
| `web/album.css` 中的纸纹 | `scripts/paper-grain.py` 用固定随机种子生成 96 × 96 像素的低透明度无缝噪点。运行 `python3 scripts/paper-grain.py` 可重现 CSS 内的纹理数据 URL。 |

项目所有者有权许可的上述美术随 VL Album 按 [AGPL-3.0-only](../LICENSE) 再分发。AI 书封的归属依适用条款与法律；此项声明不主张超出项目所有者所拥有的权利。[OpenAI 使用条款](https://openai.com/policies/terms-of-use/)

原始书封 PNG SHA-256：`218015a1961394d1c2cbeb43263481783cc1f69e7a566c33172645d0fe9d1f01`
网页书封 WebP SHA-256：`8ba062f16018de53fa955f1e61810c3d1624e621b08adb3c58cc857e5cd1a86a`

### 新书封的生成描述

> Create a new ORIGINAL book-cover illustration for the user-owned app VL Album, with no source or reference images. One single vintage scrapbook shown closed and viewed subtly from the front, almost straight-on with just a hint of the cream page block visible on the right. Tall 4:5 product illustration composition, entire book visible with modest 10% space on all sides. In the middle a matte light sage-green linen fabric bound album, warm ivory spine on the LEFT, slim honey-gold double-ruled border, very small art-nouveau corner flourishes, elegant understated debossed gold decorative monogram with the Latin letters V and L. On the lower central face, a small precise line of typeset gold serif caps 'VL ALBUM'. No other wording. Around the monogram, sparse original botanical ornament of white lily-of-the-valley, a few small white camellias, muted olive leaflets, drawn as fine original two-dimensional watercolor and gold foil. A tiny vintage brass clasp on the right edge and a short pale ocean-blue ribbon emerging at the bottom. Warm neutral cream paper background extending fully to all edges, shadow very soft to lower right. Refined quiet Japanese picture-book still life, low saturation, soft diffused neutral daylight, fine grain, sophisticated handcrafted design, no photographs or living subjects, no UI, no watermark, no third-party logos or characters, no sample images. A single unified book cover image, suitable at small sizes. Keep an entirely original arrangement and line geometry.

字体与压缩库延用可核实的独立许可，见[第三方授权](third-party.md)。
