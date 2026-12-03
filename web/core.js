"use strict";
const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}) =>
  Object.assign(document.createElement(tag), attrs);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true });
const b64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
const un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const uid = () =>
  Array.from(random(16), (n) => n.toString(16).padStart(2, "0")).join("");
const validID = (id) => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);
const pathFor = (id) => {
  if (!validID(id)) throw Error("馆藏文件编号异常。");
  return "media/" + id + ".bin";
};
const catDefaults = [
  ["portrait", "人物画廊", "我们喜欢的模样。"],
  ["wardrobe", "百变衣帽间", "收藏每一种喜欢的风格。"],
  ["vows", "珍贵纪念", "值得收藏的每一个瞬间。"],
  ["home", "开心生活", "平凡日子里的小欢喜。"],
  ["fox", "趣味收藏馆", "有趣的创作与回忆。"],
];
const styles = {
  portrait: ["#c8dacf", "#8eabba"],
  wardrobe: ["#d9d1e3", "#a398b9"],
  vows: ["#e9c9c0", "#faf2db"],
  home: ["#d4dfb7", "#dfcc95"],
  fox: ["#e5cfa5", "#ab8a64"],
};
// @include artwork
const guideText =
  "此 ZIP 是一份独立加密备份。在可信离线整理页选择本包，输入原相册解密密码，可以核对馆藏。在线恢复请到 Cloudflare 相册的管理页选择补回馆藏。离线编辑后需另存新 ZIP，原文件保留。";
const standalone = document.documentElement.dataset.entry === "workshop";
const emptyHeader = { format: "vl-album", version: 1, state: "empty" };
const blank = () => ({
  schema: 1,
  categories: catDefaults.map(([theme, name, note]) => ({
    id: uid(),
    theme,
    name,
    note,
  })),
  photos: [],
  cover: null,
  message: "把喜欢的日子，一页一页收藏。",
});
const supported = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
];
const rounds = 600000;
async function derive(pw, h) {
  const bytes = encoder.encode(pw);
  try {
    const raw = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, [
      "deriveKey",
    ]);
    return await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: un64(h.salt),
        iterations: h.rounds,
        hash: "SHA-256",
      },
      raw,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    bytes.fill(0);
  }
}
function gcm(h, label, iv) {
  return {
    name: "AES-GCM",
    iv,
    tagLength: 128,
    additionalData: encoder.encode("vl-album/1/" + h.id + "/" + label),
  };
}
async function seal(k, h, label, bytes) {
  const iv = random(12);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(gcm(h, label, iv), k, bytes),
  );
  const out = new Uint8Array(12 + encrypted.length);
  out.set(iv);
  out.set(encrypted, 12);
  return out;
}
async function openBytes(k, h, label, chunk) {
  if (chunk.length < 28) throw Error("密文不完整。");
  return new Uint8Array(
    await crypto.subtle.decrypt(
      gcm(h, label, chunk.subarray(0, 12)),
      k,
      chunk.subarray(12),
    ),
  );
}
function checkHeader(h) {
  if (!h || h.format !== "vl-album" || h.version !== 1)
    throw Error("不支持这一版馆藏文件。");
  if (h.state === "empty") return h;
  if (
    h.state !== "sealed" ||
    !validID(h.id) ||
    h.kdf !== "PBKDF2-SHA256" ||
    h.rounds !== rounds ||
    typeof h.salt !== "string" ||
    un64(h.salt).length !== 16 ||
    typeof h.index !== "string" ||
    h.index.length < 40
  )
    throw Error("馆藏封条不完整，请核对 album.json。");
  return h;
}
function checkBook(book) {
  if (
    !book ||
    book.schema !== 1 ||
    !Array.isArray(book.categories) ||
    !Array.isArray(book.photos) ||
    typeof book.message !== "string"
  )
    throw Error("相册内页格式异常。");
  const cats = new Set(),
    pics = new Set(),
    assets = new Set();
  for (const c of book.categories) {
    if (
      !validID(c.id) ||
      cats.has(c.id) ||
      typeof c.name !== "string" ||
      typeof c.note !== "string"
    )
      throw Error("分类资料异常。");
    cats.add(c.id);
  }
  for (const p of book.photos) {
    if (
      !validID(p.id) ||
      pics.has(p.id) ||
      !cats.has(p.cat) ||
      !supported.includes(p.mime) ||
      !validID(p.orig) ||
      !validID(p.thumb) ||
      p.orig === p.thumb ||
      assets.has(p.orig) ||
      assets.has(p.thumb) ||
      ![p.title, p.date, p.story, p.filename].every(
        (v) => typeof v === "string",
      ) ||
      !Number.isSafeInteger(p.w) ||
      !Number.isSafeInteger(p.h) ||
      p.w < 1 ||
      p.h < 1
    )
      throw Error("照片索引异常。");
    pics.add(p.id);
    assets.add(p.orig);
    assets.add(p.thumb);
  }
  if (book.cover !== null && !pics.has(book.cover))
    throw Error("扉页照片索引异常。");
  return book;
}
async function encryptedIndex(k, h, book) {
  const raw = encoder.encode(JSON.stringify(checkBook(book)));
  try {
    return b64(await seal(k, h, "index", raw));
  } finally {
    raw.fill(0);
  }
}
async function decodeIndex(k, h) {
  const bytes = await openBytes(k, h, "index", un64(h.index));
  try {
    return checkBook(JSON.parse(decoder.decode(bytes)));
  } finally {
    bytes.fill(0);
  }
}
async function makeThumb(file) {
  const url = URL.createObjectURL(file);
  let img = new Image();
  try {
    img.src = url;
    await img.decode();
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h) throw Error();
    const ratio = Math.min(1, 740 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * ratio));
    canvas.height = Math.max(1, Math.round(h * ratio));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.83),
    );
    canvas.width = canvas.height = 1;
    if (!blob) throw Error();
    return {
      w,
      h,
      mime: blob.type,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    };
  } catch {
    throw Error(
      "有图片无法生成预览，请选用此浏览器能显示的 JPG、PNG、WebP、GIF 或 AVIF。",
    );
  } finally {
    img.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}
