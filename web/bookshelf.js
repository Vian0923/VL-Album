// Parameters for the existing cloth-and-ribbon book cover.
const coverPresets = [
  ["嫩芽绿", ...styles.portrait],
  ["浅鸢尾紫", ...styles.wardrobe],
  ["蜜桃粉", ...styles.vows],
  ["庭院绿", ...styles.home],
  ["蜂蜜棕", ...styles.fox],
  ["浅雾蓝", "#cbdce4", "#9cb8b0"],
];
const plateNames = {
  portrait: "双框植物",
  wardrobe: "鸢尾衣裙",
  vows: "山茶婚戒",
  home: "庭院小屋",
  fox: "狐狸印章",
};
const colorValue = (value) =>
  typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value);
const smallPNG = (value) =>
  typeof value === "string" &&
  value.length <= 16406 &&
  /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value);

function coverColors(c) {
  const defaults = styles[themeOf(c)];
  return [
    colorValue(c.cloth) ? c.cloth : defaults[0],
    colorValue(c.tape) ? c.tape : defaults[1],
  ];
}
function plate(c) {
  return smallPNG(c.iconPNG) ? c.iconPNG : plateART[themeOf(c)];
}
function theme(c) {
  const [cloth, tape] = coverColors(c);
  return "--cloth:" + cloth + ";--tape:" + tape;
}
function volume(c, preview = false) {
  const tag = preview ? "div" : "button";
  const action = preview ? "" : ' data-a="category" data-id="' + c.id + '"';
  return (
    "<" +
    tag +
    ' class="volume"' +
    action +
    ' style="' +
    theme(c) +
    '">' +
    '<i class="book-line"></i><img alt="" class="plate" src="' +
    plate(c) +
    '">' +
    '<b class="book-name ' +
    (Array.from(c.name).length > 7 ? "long" : "") +
    '">' +
    esc(c.name) +
    "</b>" +
    '<span class="book-sub">' +
    esc(c.note) +
    "</span></" +
    tag +
    ">"
  );
}
function shelf() {
  return (
    '<div class="shelf">' +
    book.categories.map((c) => volume(c)).join("") +
    "</div>"
  );
}

function categoryForm() {
  const first = book.categories[0]?.id || "";
  return (
    '<div class="manage">' +
    back("整理台", "back-manage") +
    title("整理相册分类", "The bookshelf") +
    '<section class="paper"><label class="field" for="shelf-target">选择专题</label>' +
    '<select id="shelf-target">' +
    options(first) +
    '<option value="">＋ 添一本新册</option></select></section>' +
    '<form id="catform" class="paper">' +
    coverFields(first) +
    "</form></div>"
  );
}
function coverFields(id) {
  const c = bookOf(id) || { theme: "portrait", name: "", note: "" };
  const [cloth, tape] = coverColors(c);
  const position = id
    ? book.categories.findIndex((item) => item.id === id)
    : book.categories.length;
  const count = book.categories.length + (id ? 0 : 1);
  return (
    '<div class="cover-preview" aria-label="书籍封面预览">' +
    volume(c, true) +
    "</div>" +
    field("专题名称", "shelf-name", c.name, "text", 60) +
    field("专题简介", "shelf-note", c.note, "text", 100) +
    '<label class="field" for="shelf-icon">封面图标</label><select id="shelf-icon">' +
    Object.entries(plateNames)
      .map(
        ([k, label]) =>
          '<option value="' +
          k +
          '"' +
          (!c.iconPNG && k === themeOf(c) ? " selected" : "") +
          ">" +
          label +
          "</option>",
      )
      .join("") +
    '<option value="png"' +
    (c.iconPNG ? " selected" : "") +
    ">自定义 PNG</option></select>" +
    '<div class="actions">' +
    uploadLabel("shelf-file", "选择透明 PNG", "image/png") +
    "</div>" +
    '<label class="field" for="shelf-preset">格纹配色</label><select id="shelf-preset">' +
    '<option value="">自定义颜色</option>' +
    coverPresets
      .map(
        ([label, a, b], i) =>
          '<option value="' +
          i +
          '"' +
          (a === cloth && b === tape ? " selected" : "") +
          ">" +
          label +
          "</option>",
      )
      .join("") +
    "</select>" +
    '<div class="cover-swatches"><label>格纹底色<input type="color" id="shelf-cloth" value="' +
    cloth +
    '"></label>' +
    '<label>书签颜色<input type="color" id="shelf-tape" value="' +
    tape +
    '"></label></div>' +
    '<label class="field" for="shelf-position">书架位置</label><select id="shelf-position">' +
    Array.from(
      { length: count },
      (_, i) =>
        '<option value="' +
        i +
        '"' +
        (i === position ? " selected" : "") +
        ">第 " +
        (i + 1) +
        " 本</option>",
    ).join("") +
    "</select>" +
    submit(id ? "保存专题" : "添加专题")
  );
}

async function readIcon(file) {
  if (file.size > 8 * 1024 * 1024) throw Error("请选择 8 MiB 以内的 PNG。");
  const bytes = new Uint8Array(await file.slice(0, 24).arrayBuffer());
  if (
    bytes.length < 24 ||
    ![137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every(
      (n, i) => bytes[i] === n,
    )
  )
    throw Error("请选择有效的 PNG 图片。");
  const dims = new DataView(bytes.buffer);
  if (Math.max(dims.getUint32(16), dims.getUint32(20)) > 4096)
    throw Error("请选择边长不超过 4096 像素的图标。");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (const limit of [160, 128, 96, 64, 48]) {
      const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas
        .getContext("2d")
        .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/png");
      if (smallPNG(data)) return data;
    }
    throw Error("图标无法缩放到合适大小。");
  } finally {
    bitmap.close();
  }
}

// Each open form owns its draft. Leaving the page drops it with the form.
const shelfDrafts = new WeakMap();
function shelfDraft(form) {
  if (!shelfDrafts.has(form))
    shelfDrafts.set(form, {
      id: $("#shelf-target").value,
      png: bookOf($("#shelf-target").value)?.iconPNG,
      upload: null,
      dirty: false,
    });
  return shelfDrafts.get(form);
}
function editedCover(form) {
  const draft = shelfDraft(form);
  const c = {
    ...bookOf(draft.id),
    name: $("#shelf-name").value.trim(),
    note: $("#shelf-note").value.trim(),
  };
  const custom = $("#shelf-icon").value === "png";
  c.theme = custom ? themeOf(c) : $("#shelf-icon").value;
  if (custom && draft.png) c.iconPNG = draft.png;
  else delete c.iconPNG;
  const [base, ribbon] = styles[c.theme];
  c.cloth = $("#shelf-cloth").value;
  c.tape = $("#shelf-tape").value;
  if (c.cloth === base) delete c.cloth;
  if (c.tape === ribbon) delete c.tape;
  return c;
}
function saveCategory(form) {
  const draft = shelfDraft(form);
  if (draft.upload) throw Error("请等图标预览完成。");
  const c = editedCover(form);
  if (!c.name) throw Error("请填写专题名称。");
  if ($("#shelf-icon").value === "png" && !c.iconPNG)
    throw Error("请选择自定义 PNG。");
  const next = structuredClone(book);
  if (draft.id)
    next.categories.splice(
      next.categories.findIndex((item) => item.id === draft.id),
      1,
    );
  else c.id = uid();
  next.categories.splice(Number($("#shelf-position").value), 0, c);
  return saveShelf(next);
}
function refreshCover(form) {
  form.querySelector(".cover-preview").innerHTML = volume(
    editedCover(form),
    true,
  );
}
document.addEventListener("input", (e) => {
  const form = e.target.closest("#catform");
  if (!form || e.target.type === "file") return;
  const draft = shelfDraft(form);
  draft.dirty = true;
  if (e.target.id === "shelf-preset" && e.target.value !== "") {
    const [, cloth, tape] = coverPresets[Number(e.target.value)];
    $("#shelf-cloth").value = cloth;
    $("#shelf-tape").value = tape;
  }
  if (["shelf-cloth", "shelf-tape"].includes(e.target.id))
    $("#shelf-preset").value = "";
  if (e.target.id === "shelf-icon") {
    draft.upload = null;
    form.querySelector(".error").textContent = "";
  }
  refreshCover(form);
});
document.addEventListener("change", async (e) => {
  const form = $("#catform");
  if (!form) return;
  if (e.target.id === "shelf-target") {
    const old = shelfDrafts.get(form);
    if (old?.dirty && !confirm("放弃这次尚未保存的封面更改？")) {
      e.target.value = old.id;
      return;
    }
    shelfDrafts.delete(form);
    form.innerHTML = coverFields(e.target.value);
    return;
  }
  if (e.target.id !== "shelf-file" || !e.target.files[0]) return;
  const draft = shelfDraft(form),
    file = e.target.files[0],
    token = {};
  draft.upload = token;
  draft.dirty = true;
  e.target.value = "";
  const active = () =>
    form.isConnected &&
    shelfDrafts.get(form) === draft &&
    draft.upload === token;
  form.querySelector(".error").textContent = "正在读取图标…";
  try {
    const png = await readIcon(file);
    if (!active()) return;
    draft.png = png;
    $("#shelf-icon").value = "png";
    form.querySelector(".error").textContent = "";
    refreshCover(form);
  } catch (err) {
    if (active()) form.querySelector(".error").textContent = lockReason(err);
  } finally {
    if (active()) draft.upload = null;
  }
});
