function openPhoto(id) {
  if (!photoOf(id) || busy) return;
  focusAfter = document.activeElement;
  remember();
  history.pushState(
    { vl: session, route, y: scrollY, photo: id },
    "",
    location.href,
  );
  displayPhoto(id);
}
function stepPhoto(delta) {
  if (!viewer) return;
  const i = viewer.list.indexOf(viewer.id) + delta;
  if (i < 0 || i >= viewer.list.length) return;
  const id = viewer.list[i];
  history.replaceState({ ...history.state, photo: id }, "", location.href);
  displayPhoto(id);
}
function closePhoto() {
  if (viewer) history.back();
}
async function displayPhoto(id) {
  const p = photoOf(id);
  if (!p) return;
  revoke(viewURLs);
  const ticket = ++viewTick;
  const list = photosOf(p.cat).map((p) => p.id),
    n = list.indexOf(id);
  viewer = {
    id,
    list,
    scale: 1,
    x: 0,
    y: 0,
    pointers: new Map(),
    gesture: null,
    multi: false,
    tap: null,
  };
  root.inert = true;
  document.body.classList.add("vbody");
  overlay.innerHTML =
    '<section class="view" role="dialog" aria-modal="true" aria-labelledby="vtitle"><header class="vtoolbar">' +
    icoBtn("close", "left", "返回原页") +
    "<span>" +
    esc(bookOf(p.cat).name) +
    "　·　" +
    (n + 1) +
    " / " +
    list.length +
    "</span>" +
    '<a class="iconbtn download-link" data-a="download" aria-label="下载原图" title="下载原图" aria-disabled="true">' +
    icon("save") +
    "</a>" +
    '</header><div class="stage"><span class="pending">正在展开原图…</span></div><div class="vtext"><header><h2 id="vtitle">' +
    esc(p.title) +
    "</h2><time>" +
    esc(p.date) +
    "</time></header><p>" +
    esc(p.story) +
    '</p></div><div class="vfoot">' +
    icoBtn("prev", "left", "上一张") +
    icoBtn("zoomout", "minus", "缩小") +
    '<small id="ratio">100%</small>' +
    icoBtn("zoomin", "plus", "放大") +
    icoBtn("next", "right", "下一张") +
    "</div></section>";
  overlay.querySelector('[data-a="prev"]').disabled = n === 0;
  overlay.querySelector('[data-a="next"]').disabled = n === list.length - 1;
  overlay.querySelector('[data-a="close"]').focus({ preventScroll: true });
  const stage = $(".stage");
  gestures(stage);
  try {
    const blob = await decryptPhoto(p, false);
    if (ticket !== viewTick || !key) return;
    const url = URL.createObjectURL(blob);
    viewURLs.add(url);
    const img = el("img", { alt: p.title, src: url, draggable: false });
    await img.decode();
    if (ticket !== viewTick) return;
    stage.replaceChildren(img);
    viewer.url = url;
    const link = overlay.querySelector("[data-a=download]");
    link.href = url;
    link.download = p.filename.replace(/[\\/\u0000-\u001f]/g, "_") || "photo";
    link.removeAttribute("aria-disabled");
    drawTransform();
  } catch {
    if (ticket === viewTick) {
      stage.innerHTML =
        '<p class="error">原图无法读取或完整性校验失败。请核对加密文件。</p>';
      overlay.querySelector('[data-a="download"]').disabled = true;
    }
  }
}
function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}
function drawTransform() {
  const st = $(".stage"),
    img = st?.querySelector("img"),
    v = viewer;
  if (!img || !v) return;
  const maxX = Math.max(0, (img.offsetWidth * v.scale - st.clientWidth) / 2),
    maxY = Math.max(0, (img.offsetHeight * v.scale - st.clientHeight) / 2);
  v.x = clamp(v.x, -maxX, maxX);
  v.y = clamp(v.y, -maxY, maxY);
  img.style.transform =
    "translate(" + v.x + "px," + v.y + "px) scale(" + v.scale + ")";
  $("#ratio").textContent = Math.round(v.scale * 100) + "%";
  overlay.querySelector('[data-a="zoomout"]').disabled = v.scale <= 1;
  overlay.querySelector('[data-a="zoomin"]').disabled = v.scale >= 6;
}
function zoomBy(factor, px = 0, py = 0) {
  const v = viewer;
  if (!v) return;
  const s = clamp(v.scale * factor, 1, 6);
  v.x = px - ((px - v.x) * s) / v.scale;
  v.y = py - ((py - v.y) * s) / v.scale;
  v.scale = s;
  drawTransform();
}
function gestures(st) {
  const v = viewer,
    pts = v.pointers;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const dist = (a, b) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const local = (e) => {
    const r = st.getBoundingClientRect();
    return {
      x: e.clientX - r.left - r.width / 2,
      y: e.clientY - r.top - r.height / 2,
    };
  };
  function anchor() {
    const [a, b] = pts.values();
    if (!a) {
      v.gesture = null;
      return;
    }
    v.gesture = { a: { ...a }, x: v.x, y: v.y, s: v.scale };
    if (b) {
      v.gesture.mid = mid(a, b);
      v.gesture.dist = dist(a, b);
      v.multi = true;
      v.tap = null;
    }
  }
  st.onpointerdown = (e) => {
    if (pts.size >= 2) return;
    if (!pts.size) v.multi = false;
    st.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, local(e));
    anchor();
  };
  st.onpointermove = (e) => {
    if (!pts.has(e.pointerId) || !v.gesture) return;
    pts.set(e.pointerId, local(e));
    const [a, b] = pts.values(),
      g = v.gesture;
    if (b && g.mid) {
      const m = mid(a, b),
        s = clamp((g.s * dist(a, b)) / g.dist, 1, 6);
      v.x = m.x - ((g.mid.x - g.x) * s) / g.s;
      v.y = m.y - ((g.mid.y - g.y) * s) / g.s;
      v.scale = s;
    } else if (v.scale > 1) {
      v.x = g.x + a.x - g.a.x;
      v.y = g.y + a.y - g.a.y;
    }
    drawTransform();
  };
  function end(e, cancel) {
    if (!pts.has(e.pointerId)) return;
    const g = v.gesture,
      p = local(e);
    pts.delete(e.pointerId);
    if (!cancel && !pts.size && !v.multi && g) {
      const dx = p.x - g.a.x,
        dy = p.y - g.a.y;
      if (
        v.scale === 1 &&
        Math.abs(dx) > 45 &&
        Math.abs(dx) > Math.abs(dy) * 1.3
      ) {
        stepPhoto(dx < 0 ? 1 : -1);
        return;
      }
      if (Math.hypot(dx, dy) < 12) {
        const now = performance.now();
        if (v.tap && now - v.tap.t < 310 && dist(p, v.tap.p) < 27) {
          zoomBy(v.scale > 1 ? 1 / v.scale : 2.2, p.x, p.y);
          v.tap = null;
        } else v.tap = { p, t: now };
      }
    }
    anchor();
  }
  st.onpointerup = (e) => end(e, false);
  st.onpointercancel = (e) => end(e, true);
  st.onwheel = (e) => {
    e.preventDefault();
    const p = local(e);
    zoomBy(e.deltaY < 0 ? 1.18 : 1 / 1.18, p.x, p.y);
  };
}
function download(url, name) {
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
}
document.addEventListener("keydown", (e) => {
  if (!viewer) return;
  const actions = {
    Escape: closePhoto,
    ArrowLeft: () => stepPhoto(-1),
    ArrowRight: () => stepPhoto(1),
    "+": () => zoomBy(1.4),
    "-": () => zoomBy(1 / 1.4),
  };
  if (actions[e.key]) {
    e.preventDefault();
    actions[e.key]();
  }
  if (e.key === "Tab") {
    const items = [
      ...overlay.querySelectorAll("button:not(:disabled),a[href]"),
    ];
    if (e.shiftKey && document.activeElement === items[0]) {
      e.preventDefault();
      items.at(-1).focus();
    } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
      e.preventDefault();
      items[0].focus();
    }
  }
});

const options = (selected, includeEmpty = false) =>
  (includeEmpty ? '<option value="">按第一张照片</option>' : "") +
  book.categories
    .map(
      (c) =>
        '<option value="' +
        c.id +
        '" ' +
        (c.id === selected ? "selected" : "") +
        ">" +
        esc(c.name) +
        "</option>",
    )
    .join("");
const field = (label, id, value = "", type = "text", max = 180) =>
  '<label class="field" for="' +
  id +
  '">' +
  label +
  '</label><input class="input" id="' +
  id +
  '" type="' +
  type +
  '" value="' +
  esc(value) +
  '" maxlength="' +
  max +
  '">';
const area = (label, id, value = "") =>
  '<label class="field" for="' +
  id +
  '">' +
  label +
  '</label><textarea id="' +
  id +
  '" maxlength="10000">' +
  esc(value) +
  "</textarea>";
const submit = (s) =>
  '<div class="row actions"><button class="primary" type="submit">' +
  s +
  '</button><p class="error" role="status"></p></div>';
