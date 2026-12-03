const originalShell = "<!doctype html>\n" + document.documentElement.outerHTML;
function shellAs(kind) {
  return originalShell
    .replace(
      /(<html\b[^>]*data-entry=")(?:site|workshop)(")/,
      "$1" + kind + "$2",
    )
    .replace(
      /(connect-src )(?:'self'|'none')/,
      "$1" + (kind === "site" ? "'self'" : "'none'"),
    );
}
const paths = {
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  key: '<circle cx="8" cy="9" r="4"/><path d="m11 12 8 8 2-2m-5-1 2-2"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  home: '<path d="m2.5 11 9.5-8 9.5 8m-16 0v9h13v-9m-9 9v-7h5v7"/>',
  books: '<path d="M3 5h4v15H3zm6-1h4v16H9zm6 2 4-1 3 14-4 1z"/>',
  time: '<path d="M6 3v18m5-16h9m-9 7h6m-6 7h9"/><circle cx="6" cy="6" r="2"/><circle cx="6" cy="17" r="2"/>',
  manage: '<path d="M4 5h9M4 6v14h15v-8m-9 3 1-4 8-8 3 3-8 8z"/>',
  left: '<path d="m14 5-7 7 7 7"/>',
  right: '<path d="m10 5 7 7-7 7"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  plus: '<path d="M4 12h16m-8-8v16"/>',
  minus: '<path d="M4 12h16"/>',
  save: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m4 17 5-4 3 2 4-5 5 7"/>',
  leaf: '<path d="M3 20q12-1 16-15Q4 3 6 15m-1 4L15 9"/>',
  book: '<path d="M3 4q5-1 9 2 5-3 9-2v15q-5-1-9 2-4-3-9-2zm9 2v15"/>',
};
const icon = (k) =>
  '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24">' +
  paths[k] +
  "</svg>";
const btn = (a, s, cls = "secondary", id = "") =>
  '<button type="button" class="' +
  cls +
  '" data-a="' +
  a +
  '"' +
  (id ? ' data-id="' + esc(id) + '"' : "") +
  ">" +
  s +
  "</button>";
const icoBtn = (a, k, label, id = "") =>
  '<button type="button" class="iconbtn" data-a="' +
  a +
  '" aria-label="' +
  label +
  '" title="' +
  label +
  '" data-id="' +
  esc(id) +
  '">' +
  icon(k) +
  "</button>";
const selectors = [
  ["home", "home", "首页"],
  ["shelf", "books", "相册"],
  ["time", "time", "时光"],
  ["manage", "manage", "管理"],
];
const uploadLabel = (id, label, accept, multi = false) =>
  '<label class="secondary filebtn">' +
  label +
  '<input id="' +
  id +
  '" type="file" accept="' +
  accept +
  '" aria-label="' +
  label +
  '" ' +
  (multi ? "multiple" : "") +
  "></label>";
const bookOf = (id) => book?.categories.find((c) => c.id === id);
const photoOf = (id) => book?.photos.find((p) => p.id === id);
const photosOf = (id) => book.photos.filter((p) => p.cat === id);
const themeOf = (c) => (Object.hasOwn(styles, c?.theme) ? c.theme : "home");
let header = null,
  book = null,
  key = null,
  route = { page: "home" },
  epoch = 0,
  pageTick = 0,
  viewTick = 0,
  session = "",
  dirty = false,
  busy = false;
let files = new Map(),
  sourceZip = null,
  useWeb = false,
  focusAfter = null,
  viewer = null,
  loading = false,
  staged = null,
  fetcher = new AbortController();
const pageURLs = new Set(),
  viewURLs = new Set();
let lazy = null,
  timer;
const root = $("#root"),
  overlay = $("#overlay");
const current = (t) => !!key && epoch === t;
function shout(s) {
  const n = $("#notice");
  n.className = "notice";
  n.textContent = s;
  clearTimeout(timer);
  timer = setTimeout(() => {
    n.textContent = "";
  }, 4600);
}
function revoke(set) {
  for (const url of set) URL.revokeObjectURL(url);
  set.clear();
}
function dropPage() {
  pageTick++;
  lazy?.disconnect();
  lazy = null;
  revoke(pageURLs);
  staged = null;
}
function dropView() {
  viewTick++;
  revoke(viewURLs);
  viewer = null;
  overlay.replaceChildren();
  root.inert = false;
  document.body.classList.remove("vbody");
}
function headerBar(open) {
  return (
    '<header class="top"><div class="brand"><span class="mark" aria-hidden="true">VL</span><span class="word">VL Album</span></div>' +
    (open
      ? btn("lock", icon("lock") + "锁定", "headact")
      : '<span class="hinthead">' +
        icon("lock") +
        (standalone ? "本机整理页" : "私人纪念册") +
        "</span>") +
    "</header>"
  );
}
function locked(message = "") {
  dropPage();
  dropView();
  $("#notice").textContent = "";
  document.title = "VL Album · 只属于我们的相册";
  const initializing = header?.state === "empty";
  const pw = (id, label, ac) =>
    '<label class="field" for="' +
    id +
    '">' +
    label +
    '</label><div class="pw-box"><input required class="input" id="' +
    id +
    '" type="password" autocomplete="' +
    ac +
    '" autocapitalize="none" spellcheck="false" ' +
    (initializing ? 'minlength="10"' : "") +
    ">" +
    icoBtn("eye", "eye", "显示或隐藏密码", id) +
    "</div>";
  const normal = header
    ? '<form id="unlock">' +
      pw(
        "password",
        initializing ? "设置解密密码（至少 10 个字符）" : "相册解密密码",
        initializing ? "new-password" : "current-password",
      ) +
      (initializing ? pw("confirm", "再次输入密码", "new-password") : "") +
      '<p class="error" id="lockerror" aria-live="polite">' +
      esc(message) +
      '</p><button type="submit" class="primary full">' +
      icon(initializing ? "book" : "key") +
      (initializing ? "建立我们的相册" : "打开我们的相册") +
      "</button></form>"
    : '<p class="' +
      (loading ? "note" : "error") +
      '">' +
      esc(message || "正在读取封条…") +
      "</p>";
  const useBackup = standalone || (!header && !loading);
  root.innerHTML =
    headerBar(false) +
    '<main class="lock-wrap"><div class="book-stage"><div class="book-object"><img class="cover-img" alt="嫩芽绿布面相册，金色 VL 徽章。VL ALBUM，只属于我们的相册。Our little world, in pictures." src="' +
    coverART +
    '"><i class="clasp-patch" aria-hidden="true"></i><i class="clasp-tip" aria-hidden="true"></i></div></div><section class="letter"><div class="eyebrow">' +
    (standalone ? "The bookbinder’s desk" : "A private keepsake") +
    "</div><h1>" +
    (initializing
      ? "装订第一本相册"
      : header
        ? "翻开这一页"
        : "只属于我们的相册") +
    "</h1>" +
    normal +
    (header
      ? '<p class="note">' +
        (initializing
          ? "请保存密码与原图备份。密码遗失后，加密馆藏可能无法恢复。"
          : dirty
            ? "本次更改仍在当前页面，解锁后请保存离线备份。"
            : "在此设备上解密，轻轻翻开我们的珍藏。") +
        "</p>"
      : "") +
    (useBackup
      ? '<div class="center recover">' +
        uploadLabel("restore", "打开已有加密 ZIP", ".zip") +
        "</div>"
      : "") +
    "</section></main>";
  $(".book-object").style.setProperty("--cover-skin", "url(" + coverART + ")");
  window.scrollTo(0, 0);
}
function relock() {
  epoch++;
  key = null;
  book = null;
  session = "";
  busy = false;
  fetcher.abort();
  fetcher = new AbortController();
  focusAfter = null;
  history.replaceState(null, "", location.href);
  locked();
}
function lockReason(err) {
  if (err?.name === "OperationError") return "密码不匹配，或馆藏密文已损坏。";
  return err.message || "馆藏读取失败。";
}
async function unlock(form) {
  if (busy) return;
  let pw = $("#password").value;
  const fresh = header.state === "empty";
  if (fresh && pw !== $("#confirm").value) {
    $("#lockerror").textContent = "两次密码不同，请再核对。";
    return;
  }
  busy = true;
  const action = form.querySelector("[type=submit]");
  action.disabled = true;
  action.textContent = fresh ? "正在装订…" : "正在打开…";
  const tick = epoch;
  try {
    if (!crypto.subtle)
      throw Error(
        "此页面无法使用 Web Crypto，请在 HTTPS 页面或支持安全本地文件的浏览器中打开。",
      );
    const h = fresh
      ? {
          ...emptyHeader,
          state: "sealed",
          id: uid(),
          kdf: "PBKDF2-SHA256",
          rounds,
          salt: b64(random(16)),
        }
      : header;
    const k = await derive(pw, h);
    pw = "";
    const b = fresh ? blank() : await decodeIndex(k, h);
    if (fresh) h.index = await encryptedIndex(k, h, b);
    if (tick !== epoch) return;
    form.reset();
    $(".lock-wrap").classList.add("turn");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      await new Promise((r) => setTimeout(r, 475));
    if (tick !== epoch) return;
    header = h;
    key = k;
    book = b;
    dirty = dirty || fresh;
    session = uid();
    route = { page: fresh ? "manage" : "home" };
    history.replaceState({ vl: session, route, y: 0 }, "", location.href);
    render(0);
  } catch (err) {
    if (tick === epoch) {
      $("#lockerror").textContent = lockReason(err);
      $("#password").select();
      action.disabled = false;
      action.innerHTML =
        icon("key") + (fresh ? "建立我们的相册" : "打开我们的相册");
    }
  } finally {
    pw = "";
    if (tick === epoch) busy = false;
  }
}
async function boot() {
  if (standalone) {
    header = emptyHeader;
    locked();
    return;
  }
  if (location.protocol === "file:") {
    header = null;
    locked("请打开同包的 workshop.html 在本机整理，或选择已有加密 ZIP。");
    return;
  }
  loading = true;
  locked();
  try {
    const res = await fetch("./album.json", {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    });
    if (!res.ok) throw Error();
    header = checkHeader(await res.json());
    useWeb = true;
    loading = false;
    locked();
  } catch {
    header = null;
    loading = false;
    locked("无法读取馆藏封条。请检查 album.json 是否完整、是否与首页同目录。");
  }
}
async function restore(file) {
  if (!file || busy) return;
  if (dirty && !confirm("打开另一份馆藏会关闭当前未导出的更改，继续吗？"))
    return;
  busy = true;
  try {
    const zip = await JSZip.loadAsync(new Uint8Array(await file.arrayBuffer()));
    const entry = zip.file("album.json");
    if (!entry) throw Error("这个 ZIP 缺少 album.json。");
    const h = checkHeader(JSON.parse(await entry.async("string")));
    if (h.state !== "sealed") throw Error("请选择已导出的加密馆藏包。");
    header = h;
    sourceZip = zip;
    files = new Map();
    useWeb = false;
    dirty = false;
    relock();
    shout("已读入馆藏，请输入它的解密密码。");
  } catch (err) {
    shout(lockReason(err));
  } finally {
    busy = false;
  }
}
async function getCipher(id) {
  const path = pathFor(id);
  if (files.has(id)) return files.get(id);
  if (sourceZip) {
    const f = sourceZip.file(path);
    if (!f) throw Error("缺少馆藏文件，请核对加密备份。");
    return f.async("uint8array");
  }
  if (!useWeb) throw Error("找不到馆藏资源。");
  const res = await fetch("./" + path, {
    cache: "no-store",
    credentials: "same-origin",
    signal: fetcher.signal,
    redirect: "error",
  });
  if (!res.ok) throw Error("馆藏资源读取失败。");
  return new Uint8Array(await res.arrayBuffer());
}
async function decryptPhoto(p, small) {
  const k = key,
    h = header,
    token = epoch,
    id = small ? p.thumb : p.orig;
  const data = await getCipher(id);
  if (!current(token)) throw Error("已锁定");
  const raw = await openBytes(k, h, id, data);
  try {
    if (!current(token)) throw Error("已锁定");
    return new Blob([raw], {
      type: small ? p.thumbMime || "image/webp" : p.mime,
    });
  } finally {
    raw.fill(0);
  }
}
function observeImages() {
  const tick = pageTick;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          observer.unobserve(e.target);
          load(e.target);
        }
    },
    { rootMargin: "240px" },
  );
  lazy = observer;
  async function load(img) {
    const p = photoOf(img.dataset.thumb);
    if (!p) return;
    try {
      const blob = await decryptPhoto(p, true);
      if (tick !== pageTick || !img.isConnected || !key) return;
      const url = URL.createObjectURL(blob);
      pageURLs.add(url);
      img.src = url;
    } catch {
      if (tick === pageTick && img.isConnected) {
        img.alt = "缩略图读取失败，点开可检查原图";
        img.classList.add("broken");
      }
    }
  }
  for (const img of root.querySelectorAll("img[data-thumb]"))
    observer.observe(img);
}
// @include bookshelf.js
function home() {
  const p = photoOf(book.cover) || book.photos[0];
  return (
    '<p class="subtitle">把喜欢的日子，一页一页收藏。</p><section class="storyband">' +
    (p
      ? '<button class="story-frame" data-a="photo" data-id="' +
        p.id +
        '" aria-label="查看封面照片：' +
        esc(p.title) +
        '"><div class="story-art"><img data-thumb="' +
        p.id +
        '" alt="' +
        esc(p.title) +
        '"></div><small>Our story</small></button>'
      : '<div class="story-frame"><div class="empty-cover">' +
        icon("image") +
        "</div><small>Our story</small></div>") +
    '<div class="storycopy"><div class="eyebrow">The opening page</div><h1>我们的故事</h1><p class="message">' +
    esc(book.message) +
    '</p><p class="english">Our little world, in pictures.</p></div></section><div class="section-title"><h2>相册书架</h2><span>The bookshelf</span></div>' +
    shelf()
  );
}
const title = (zh, en) =>
  '<div class="pagehead"><h1 class="page-title">' +
  zh +
  '</h1><span class="english">' +
  en +
  "</span></div>";
const empty = (body, action = "") =>
  '<div class="empty">' +
  icon("leaf") +
  "<p>" +
  body +
  "</p>" +
  action +
  "</div>";
const back = (label, to) =>
  '<div class="backrow">' + btn(to, icon("left") + label, "") + "</div>";
function polaroid(p) {
  return (
    '<button class="polaroid" data-a="photo" data-id="' +
    p.id +
    '"><img data-thumb="' +
    p.id +
    '" alt="" width="' +
    p.w +
    '" height="' +
    p.h +
    '"><b>' +
    esc(p.title) +
    "</b>" +
    (p.date
      ? "<small>" + esc(p.date.replaceAll("-", " · ")) + "</small>"
      : "") +
    "</button>"
  );
}
function category() {
  const c = bookOf(route.id);
  if (!c) return shelf();
  const list = photosOf(c.id);
  return (
    back("相册书架", "back-shelf") +
    '<header class="category-head" style="' +
    theme(c) +
    '"><img src="' +
    plate(c) +
    '" alt=""><div><h1>' +
    esc(c.name) +
    "</h1><p>" +
    esc(c.note) +
    "</p></div></header>" +
    (list.length
      ? '<div class="gridphotos">' +
        [0, 1]
          .map(
            (col) =>
              '<div class="photo-col">' +
              list
                .filter((_, i) => i % 2 === col)
                .map(polaroid)
                .join("") +
              "</div>",
          )
          .join("") +
        "</div>"
      : empty(
          "这一册还留着空白页。",
          btn("add", "收藏第一张照片", "secondary", c.id),
        ))
  );
}
function timeline() {
  let html = title("时光手账", "Days to remember");
  const dated = book.photos
    .filter((p) => p.date)
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!dated.length) return html + empty("照片有了纪念日期，就会出现在这里。");
  let year = "",
    month = "",
    date = "";
  for (const p of dated) {
    const [y, m, d] = p.date.split("-");
    if (y !== year || m !== month) {
      if (month) html += "</section>";
      if (y !== year) html += '<h2 class="timeyear">' + esc(y) + "</h2>";
      html += '<section class="timegroup"><h3>' + esc(Number(m)) + " 月</h3>";
      year = y;
      month = m;
    }
    if (date !== p.date) {
      html += '<div class="small">' + esc(Number(d)) + " 日</div>";
      date = p.date;
    }
    html +=
      '<button class="timeitem" data-a="photo" data-id="' +
      p.id +
      '"><img alt="" data-thumb="' +
      p.id +
      '"><span><b>' +
      esc(p.title) +
      "</b><small>" +
      esc(p.story) +
      "</small></span></button>";
  }
  return html + "</section>";
}
function nav() {
  const active =
    {
      category: "shelf",
      add: "manage",
      edit: "manage",
      categories: "manage",
      details: "manage",
    }[route.page] || route.page;
  return (
    '<nav aria-label="相册导航" class="bottomnav">' +
    selectors
      .map(
        ([p, k, s]) =>
          '<button data-a="nav" data-id="' +
          p +
          '" class="' +
          (active === p ? "on" : "") +
          '" ' +
          (active === p ? 'aria-current="page"' : "") +
          "><i>" +
          icon(k) +
          "</i>" +
          s +
          "</button>",
      )
      .join("") +
    "</nav>"
  );
}
function render(y = 0) {
  if (!key) return;
  dropPage();
  dropView();
  const pages = {
    home,
    shelf: () => title("相册书架", "The bookshelf") + shelf(),
    time: timeline,
    category,
    manage,
    add: addForm,
    edit: editForm,
    categories: categoryForm,
    details: storyForm,
  };
  root.innerHTML =
    headerBar(true) +
    '<main class="wrap">' +
    (pages[route.page] || home)() +
    "</main>" +
    nav();
  document.title = "VL Album · " + (bookOf(route.id)?.name || "我们的相册");
  observeImages();
  window.scrollTo(0, y);
}
function remember() {
  const s = history.state;
  if (s?.vl === session)
    history.replaceState({ ...s, y: scrollY }, "", location.href);
}
function go(page, id = "") {
  if (busy) return;
  if (route.page === page && route.id === id && !viewer) {
    scrollTo(0, 0);
    return;
  }
  remember();
  route = { page, id };
  history.pushState({ vl: session, route, y: 0 }, "", location.href);
  render(0);
}
function exitTo(p) {
  if (
    history.state?.vl === session &&
    history.state?.route?.page !== p &&
    lastPage === p
  ) {
    history.back();
  } else go(p);
}
let lastPage = "";
window.addEventListener("popstate", (e) => {
  if (!key) return;
  if (busy) {
    history.pushState({ vl: session, route, y: scrollY }, "", location.href);
    return;
  }
  if (!e.state || e.state.vl !== session) {
    relock();
    return;
  }
  const s = e.state;
  if (s.photo && photoOf(s.photo)) {
    if (route.page !== s.route.page || route.id !== s.route.id) {
      route = s.route;
      render(s.y || 0);
    }
    displayPhoto(s.photo);
    return;
  }
  if (viewer && route.page === s.route.page && route.id === s.route.id) {
    dropView();
    window.scrollTo(0, s.y || 0);
    focusAfter?.focus({ preventScroll: true });
    focusAfter = null;
    return;
  }
  route = s.route;
  render(s.y || 0);
});
window.addEventListener("pagehide", () => {
  if (key) relock();
});
window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// @include viewer.js
function manage() {
  return (
    '<div class="manage">' +
    title("相册整理台", "The bookbinder’s desk") +
    (dirty
      ? '<div class="packnote">更改已加密，仍在当前页面。离开前请保存离线备份。</div>'
      : "") +
    '<section class="paper"><h2>收藏一张新照片</h2><p class="small">原图原样留存，另做一张轻巧的翻阅小样。</p><div class="row actions">' +
    btn("add", icon("plus") + "添加照片", "primary") +
    '</div></section><section class="paper"><h2>扉页与书架</h2>' +
    btn("details", "编辑寄语与封面", "quiet") +
    btn("categories", "整理相册分类", "quiet") +
    '</section><section class="paper"><h2>保存这本相册</h2><p class="small">离线更改须另存为加密 ZIP。要写入云端，请在自己的 Cloudflare 相册内迁入或补回馆藏。请保管密码和原图。</p><div class="actions">' +
    btn("export", icon("save") + "保存加密备份", "primary") +
    '</div><p id="progress" class="small" role="status"></p></section>' +
    (book.photos.length
      ? '<section class="paper"><h2>馆藏资料</h2>' +
        book.photos
          .map(
            (p) =>
              '<div class="editline"><span>' +
              esc(p.title) +
              "</span>" +
              btn("edit", "编辑", "quiet", p.id) +
              "</div>",
          )
          .join("") +
        "</section>"
      : "") +
    "</div>"
  );
}
function addForm() {
  return (
    '<div class="manage">' +
    back("整理台", "back-manage") +
    title("填写纪念卡", "A new keepsake") +
    '<form id="addform" class="paper"><label class="field" for="cat">收进哪本相册</label><select id="cat" required>' +
    options(route.id) +
    '</select><div class="actions">' +
    uploadLabel(
      "pick",
      "从手机选择照片",
      "image/jpeg,image/png,image/webp,image/gif,image/avif",
      true,
    ) +
    '</div><div id="batch"><p class="note">可一次选多张。纪念日期可以留空。</p></div>' +
    submit("加密并收藏") +
    "</form></div>"
  );
}
function entryFields(p, i) {
  return (
    '<div class="formcard">' +
    field("照片名称", "name" + i, p.title) +
    field("纪念日期", "date" + i, p.date, "date") +
    area("照片背后的故事", "story" + i, p.story) +
    "</div>"
  );
}
function fillBatch(list) {
  staged = Array.from(list);
  const b = $("#batch");
  b.innerHTML = staged
    .map((f, i) =>
      entryFields(
        {
          title: f.name.replace(/\.[^.]*$/, "").slice(0, 180),
          date: "",
          story: "",
        },
        i,
      ),
    )
    .join("");
  if (!staged.length) b.innerHTML = '<p class="note">尚未选择照片。</p>';
}
function editForm() {
  const p = photoOf(route.id);
  if (!p) return manage();
  const list = photosOf(p.cat),
    i = list.findIndex((x) => x.id === p.id);
  return (
    '<div class="manage">' +
    back("整理台", "back-manage") +
    title("照片纪念卡", "The photo note") +
    '<form id="editform" class="paper"><label class="field" for="cat">所属相册</label><select id="cat">' +
    options(p.cat) +
    "</select>" +
    entryFields(p, 0) +
    submit("保存资料") +
    '</form><div class="row">' +
    (i ? btn("earlier", "在本册前移一张", "secondary", p.id) : "") +
    (i < list.length - 1
      ? btn("later", "在本册后移一张", "secondary", p.id)
      : "") +
    btn("delete", "移除这张照片", "quiet danger", p.id) +
    "</div></div>"
  );
}
function storyForm() {
  return (
    '<div class="manage">' +
    back("整理台", "back-manage") +
    title("我们的扉页", "The opening page") +
    '<form class="paper" id="storyform">' +
    area("私人寄语", "msg", book.message) +
    '<label class="field" for="cover">封面照片</label><select id="cover"><option value="">使用第一张馆藏</option>' +
    book.photos
      .map(
        (p) =>
          '<option value="' +
          p.id +
          '" ' +
          (book.cover === p.id ? "selected" : "") +
          ">" +
          esc(p.title) +
          "</option>",
      )
      .join("") +
    "</select>" +
    submit("保存扉页") +
    "</form></div>"
  );
}
function dataFields(i) {
  const title = $("#name" + i).value.trim(),
    date = $("#date" + i).value,
    story = $("#story" + i).value.trim();
  if (!title) throw Error("请给每张照片填写名称。");
  return { title, date, story };
}
const saveShelf = (next) => commit(next);
async function commit(next, newFiles = new Map()) {
  const k = key,
    h = header,
    t = epoch;
  const index = await encryptedIndex(k, h, next);
  if (!current(t)) throw Error("已锁定");
  header = { ...h, index };
  book = next;
  for (const [id, v] of newFiles) files.set(id, v);
  dirty = true;
}
async function mutation(action, after, form) {
  if (!key || busy) return;
  busy = true;
  const t = epoch;
  let b = form?.querySelector("[type=submit]"),
    label = b?.textContent;
  if (b) {
    b.disabled = true;
    b.textContent = "正在加密…";
  }
  try {
    await action();
    if (current(t)) {
      busy = false;
      after();
    }
  } catch (err) {
    if (current(t)) {
      const target = form?.querySelector(".error");
      if (target) target.textContent = lockReason(err);
      else shout(lockReason(err));
    }
  } finally {
    if (current(t)) {
      busy = false;
      if (b?.isConnected) {
        b.disabled = false;
        b.textContent = label;
      }
    }
  }
}
async function importFiles(form) {
  const input = staged?.slice(),
    cat = $("#cat").value,
    token = epoch,
    k = key,
    h = header;
  if (!input?.length) throw Error("请先选择照片。");
  if (!bookOf(cat)) throw Error("请选择相册。");
  const entries = input.map((f, i) => {
      if (!supported.includes(f.type)) throw Error("此图片格式暂不支持。");
      return { ...dataFields(i), filename: f.name, mime: f.type };
    }),
    next = structuredClone(book),
    encrypted = new Map();
  for (const [i, file] of input.entries()) {
    if (!current(token)) throw Error("已锁定");
    form.querySelector("[type=submit]").textContent =
      "正在收藏 " + (i + 1) + " / " + input.length;
    const th = await makeThumb(file),
      meta = entries[i],
      p = {
        ...meta,
        id: uid(),
        orig: uid(),
        thumb: uid(),
        cat,
        w: th.w,
        h: th.h,
        thumbMime: th.mime,
      };
    const raw = new Uint8Array(await file.arrayBuffer());
    try {
      encrypted.set(p.orig, await seal(k, h, p.orig, raw));
      encrypted.set(p.thumb, await seal(k, h, p.thumb, th.bytes));
    } finally {
      raw.fill(0);
      th.bytes.fill(0);
    }
    next.photos.push(p);
  }
  if (!current(token)) throw Error("已锁定");
  await commit(next, encrypted);
}
async function exportAlbum() {
  if (!key || busy) return;
  busy = true;
  const t = epoch,
    k = key,
    h = header,
    items = book.photos.slice();
  let status = $("#progress");
  const button = $("[data-a=export]");
  if (button) button.disabled = true;
  try {
    const zip = new JSZip();
    zip.file("index.html", shellAs("site"));
    zip.file("workshop.html", shellAs("workshop"));
    zip.file("使用说明.txt", guideText);
    zip.file("album.json", JSON.stringify(h));
    let done = 0;
    for (const p of items) {
      if (!current(t)) return;
      if (status)
        status.textContent = "核对馆藏 " + ++done + " / " + items.length + "…";
      for (const id of [p.orig, p.thumb]) {
        const bytes = await getCipher(id);
        if (!current(t)) return;
        const clear = await openBytes(k, h, id, bytes);
        clear.fill(0);
        zip.file(pathFor(id), bytes);
      }
    }
    if (status) status.textContent = "正在装订 ZIP…";
    const blob = await zip.generateAsync({
      type: "blob",
      compression: "STORE",
      streamFiles: true,
    });
    if (!current(t)) return;
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    const name = "VL-Album-" + stamp + ".zip";
    const url = URL.createObjectURL(blob);
    pageURLs.add(url);
    download(url, name);
    dirty = false;
    if (status) {
      const link = el("a", {
        href: url,
        download: name,
        className: "quiet",
        textContent: "再次保存 ZIP",
      });
      status.replaceChildren(
        document.createTextNode("已生成加密包。确认下载完成后再关闭页面。"),
        link,
      );
    }
    $(".packnote")?.remove();
  } catch (err) {
    if (current(t) && status)
      status.textContent = "导出未完成，请保留页面。" + lockReason(err);
  } finally {
    if (current(t)) {
      busy = false;
      if (button) button.disabled = false;
    }
  }
}
function managerAction(action, id) {
  const done = () => {
    render(scrollY);
    shout("更改已加密，请在整理台保存离线备份。");
  };
  if (action === "export") {
    exportAlbum();
    return;
  }
  if (["earlier", "later", "delete"].includes(action)) {
    const p = photoOf(id);
    if (
      !p ||
      (action === "delete" &&
        !confirm(
          "从这本相册移除「" + p.title + "」？原先保存的 ZIP 仍保留原版本。",
        ))
    )
      return;
    mutation(
      async () => {
        const b = structuredClone(book),
          i = b.photos.findIndex((p) => p.id === id);
        if (action === "delete") {
          b.photos.splice(i, 1);
          if (b.cover === id) b.cover = null;
        } else {
          const group = photosOf(p.cat),
            other =
              group[
                group.findIndex((a) => a.id === id) +
                  (action === "earlier" ? -1 : 1)
              ];
          if (!other) return;
          const j = b.photos.findIndex((a) => a.id === other.id);
          [b.photos[i], b.photos[j]] = [b.photos[j], b.photos[i]];
        }
        await commit(b);
        if (action === "delete") {
          files.delete(p.orig);
          files.delete(p.thumb);
        }
      },
      () => {
        if (action === "delete") go("manage");
        else done();
      },
    );
    return;
  }
}
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.id === "unlock") {
    unlock(f);
    return;
  }
  if (!key) return;
  const saveDone = () => {
    go("manage");
    shout("已加密保存到本次整理。");
  };
  mutation(
    async () => {
      if (f.id === "catform") return saveCategory(f);
      if (f.id === "addform") return importFiles(f);
      const b = structuredClone(book);
      if (f.id === "editform") {
        const p = b.photos.find((p) => p.id === route.id);
        Object.assign(p, dataFields(0), { cat: $("#cat").value });
      } else if (f.id === "storyform") {
        b.message = $("#msg").value.trim();
        b.cover = $("#cover").value || null;
      } else return;
      await commit(b);
    },
    saveDone,
    f,
  );
});
document.addEventListener("change", (e) => {
  if (e.target.id === "pick") fillBatch(e.target.files);
  if (e.target.id === "restore") restore(e.target.files[0]);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-a]");
  if (!b) return;
  const { a, id } = b.dataset;
  if (a === "eye") {
    const input = document.getElementById(id);
    input.type = input.type === "password" ? "text" : "password";
    b.setAttribute("aria-pressed", String(input.type === "text"));
    return;
  }
  if (a === "lock") {
    relock();
    return;
  }
  if (!key || busy) return;
  if (a === "nav") {
    lastPage = route.page;
    go(id);
    return;
  }
  if (["add", "edit", "category", "categories", "details"].includes(a)) {
    lastPage = route.page;
    go(a, id || "");
    return;
  }
  if (a === "back-manage") {
    exitTo("manage");
    return;
  }
  if (a === "back-shelf") {
    if (lastPage === "home" && route.page === "category") history.back();
    else exitTo("shelf");
    return;
  }
  if (a === "photo") {
    openPhoto(id);
    return;
  }
  if (a === "close") {
    closePhoto();
    return;
  }
  if (a === "prev" || a === "next") {
    stepPhoto(a === "prev" ? -1 : 1);
    return;
  }
  if (a === "zoomin" || a === "zoomout") {
    zoomBy(a === "zoomin" ? 1.5 : 1 / 1.5);
    return;
  }

  managerAction(a, id);
});
history.scrollRestoration = "manual";
boot();
