// Run against disposable workerd/D1 instances. No production URL or credentials.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";

import { tmpdir } from "node:os";
import path from "node:path";

import { Miniflare } from "miniflare";
import { chromium, webkit } from "playwright-core";
import { UI_HASH } from "../ui-release.js";
import { verifyVisitorSessions } from "./visitor-sessions.mjs";

const digest = (data) => createHash("sha256").update(data).digest("hex");
const upgrade = await readFile(
  new URL("../dist/album-ui.vlui", import.meta.url),
);
assert.equal(digest(upgrade), UI_HASH);
assert.deepEqual(
  upgrade,
  await readFile(new URL("../releases/0.4.0/album-ui.vlui", import.meta.url)),
);
const originalHash =
  "9b9eaa9583bd815d0c9eef87e3e9b3b09d363ad98d7e36229af9b5d0690af4e2";
// A clean checkout ships no private legacy UI. The optional original package
// exercises the unmodified 0.3.0 Worker and the exact production hash checks.
const supplied = process.env.VL_LEGACY_UI;
const genericFixture = JSON.parse(upgrade);
for (const entry of ["index", "offline"])
  genericFixture[entry] += "<!-- historical fixture -->";
const legacy = supplied
  ? await readFile(supplied)
  : Buffer.from(JSON.stringify(genericFixture));
const legacyHash = digest(legacy);
if (supplied) assert.equal(legacyHash, originalHash);
console.log(
  supplied ? "Original 0.3.0 package" : "Generic migration fixture",
  legacyHash,
);
const oldWorker = (
  await readFile(new URL("./fixtures/demo-0.3.0.js", import.meta.url), "utf8")
).replace(originalHash, legacyHash);
const newWorker = (
  await readFile(new URL("../worker.js", import.meta.url), "utf8")
).replace(originalHash, legacyHash);
const release = await readFile(
  new URL("../ui-release.js", import.meta.url),
  "utf8",
);
const bindings = {
  OWNER_PASSWORD: randomBytes(24).toString("hex"),
  VISITOR_PASSWORD: randomBytes(24).toString("hex"),
};
const password = randomBytes(16).toString("hex");
const temp = await mkdtemp(path.join(tmpdir(), "vl-album-test-"));
const services = [];
let secondEngine;
const options = (code, dir, variables = bindings) => ({
  host: "127.0.0.1",
  port: 0,
  https: true,
  cf: false,
  logRequests: false,
  resourcePersistencePath: path.join(temp, dir),
  workers: [
    {
      config: {
        name: "album",
        compatibilityDate: "2025-10-01",
        env: {
          DB: { type: "d1", id: "isolated-test" },
          ...Object.fromEntries(
            Object.entries(variables).map(([k, value]) => [
              k,
              { type: "text", value },
            ]),
          ),
        },
        manifest: {
          mainModule: "worker.js",
          modules: {
            "worker.js": { type: "esm", contents: code },
            "ui-release.js": { type: "esm", contents: release },
            "releases/0.4.0/album-ui.vlui": {
              type: "text",
              contents: upgrade.toString(),
            },
          },
        },
      },
    },
  ],
});
async function service(code, dir, variables = bindings) {
  const mf = new Miniflare(options(code, dir, variables));
  services.push(mf);
  const url = (await mf.ready).origin;
  return { mf, url, dir };
}
const browser =
  process.env.VL_BROWSER === "webkit"
    ? await webkit.launch()
    : await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH,
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });
console.log("Browser", browser.browserType().name(), browser.version());
async function context(engine = browser) {
  const ctx = await engine.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const page = await ctx.newPage();
  page.on("dialog", (dialog) => dialog.accept());
  page.on("pageerror", (error) =>
    console.error("Browser error:", error.message),
  );
  page.setDefaultTimeout(12000);
  return page;
}
async function login(page, url, owner = true) {
  await page.goto(url + "/login");
  await page
    .locator("[name=password]")
    .fill(owner ? bindings.OWNER_PASSWORD : bindings.VISITOR_PASSWORD);
  await page.locator('form[action="/session"] button').click();
}
async function unlock(page, fresh = false) {
  await page.locator("#password").fill(password);
  if (fresh) await page.locator("#confirm").fill(password);
  await page.locator("#unlock [type=submit]").click();
  await page.locator(".bottomnav").waitFor();
}
const action = (page, name, id) =>
  page
    .locator('[data-a="' + name + '"]' + (id ? '[data-id="' + id + '"]' : ""))
    .click();
async function recoverState(page) {
  return page.evaluate(() => ({
    book: structuredClone(book),
    id: header.id,
    salt: header.salt,
    rounds: header.rounds,
    rev: revision,
  }));
}
async function sqlState(mf) {
  const db = await mf.getD1Database("DB");
  const rows = async (sql) => (await db.prepare(sql).all()).results;
  return {
    head: await db.prepare("SELECT * FROM vl_head").first(),
    media: await rows("SELECT * FROM vl_media ORDER BY id"),
    parts: await rows(
      "SELECT id,part,hash,hex(bytes) AS ciphertext FROM vl_parts ORDER BY id,part",
    ),
  };
}
async function createLegacy(page, server) {
  await login(page, server.url);
  await page.locator("#f").setInputFiles({
    name: "album-ui.vlui",
    mimeType: "application/octet-stream",
    buffer: legacy,
  });
  await page.locator("#b").click();
  await page.locator("#confirm").waitFor();
}
async function activate(page, url, target) {
  await page.goto(url + "/ui");
  const button = page
    .locator("form")
    .filter({
      has: page.locator('input[name=version][value="' + target + '"]'),
    })
    .locator("button");
  await button.click();
  await page.locator("#f").waitFor();
}
async function stageUI(page, url) {
  await page.goto(url + "/ui");
  await page.locator("#f").setInputFiles({
    name: "album-ui.vlui",
    mimeType: "application/octet-stream",
    buffer: upgrade,
  });
  await page.locator("#b").click();
  await page
    .locator('input[name=version][value="' + UI_HASH + '"]')
    .waitFor({ state: "attached" });
}
async function exportZip(page, name) {
  await action(page, "nav", "manage");
  const downloaded = page.waitForEvent("download");
  await action(page, "export");
  await (await downloaded).saveAs(path.join(temp, name));
  return path.join(temp, name);
}
async function openEditor(page) {
  await action(page, "nav", "manage");
  await action(page, "categories");
  await page.locator("#shelf-target").waitFor();
}
async function save(page) {
  await page.locator("#catform [type=submit]").click();
  await page.locator("[data-a=categories]").waitFor();
}
const request = (page, url, route, body) =>
  page.request.post(url + route, {
    headers: { Origin: url },
    data: body,
    maxRedirects: 0,
  });
async function inspectZip(page, zip) {
  const bytes = (await readFile(zip)).toString("base64");
  return page.evaluate(
    async ({ bytes, password }) => {
      const z = await JSZip.loadAsync(bytes, { base64: true });
      const h = JSON.parse(await z.file("album.json").async("string"));
      const b = await decodeIndex(await derive(password, h), h);
      return {
        book: b,
        media: Object.keys(z.files)
          .filter((k) => k.endsWith(".bin"))
          .sort(),
      };
    },
    { bytes, password },
  );
}
async function installBundled(page, url) {
  await login(page, url);
  await page.getByRole("link", { name: "安装相册网页" }).click();
  await page.getByRole("button", { name: "暂存随附网页" }).click();
  await activate(page, url, UI_HASH);
  await page.goto(url);
}
try {
  await verifyVisitorSessions({ service, options, oldWorker, newWorker, bindings });
  const ownerOnly = { OWNER_PASSWORD: bindings.OWNER_PASSWORD };
  const fresh = await service(newWorker, "empty", ownerOnly);
  const ownerPage = await context();
  const firstGuest = await context();
  await firstGuest.goto(fresh.url);
  await firstGuest.getByRole("button", { name: "主人入口", exact: true }).waitFor();
  await firstGuest.getByRole("button", { name: "访客入口", exact: true }).click();
  assert.equal((await firstGuest.request.get(fresh.url + "/")).status(), 503);
  assert.equal((await firstGuest.request.get(fresh.url + "/ui")).status(), 403);
  await installBundled(ownerPage, fresh.url);
  await unlock(ownerPage, true);
  const freshState = await recoverState(ownerPage);
  assert.deepEqual(
    freshState.book.categories.map((c) => [c.name, c.note]),
    [
      ["人物画廊", "我们喜欢的模样。"],
      ["百变衣帽间", "收藏每一种喜欢的风格。"],
      ["珍贵纪念", "值得收藏的每一个瞬间。"],
      ["开心生活", "平凡日子里的小欢喜。"],
      ["趣味收藏馆", "有趣的创作与回忆。"],
    ],
  );
  assert.equal(freshState.book.photos.length, 0);
  assert.equal(
    (await (await firstGuest.request.get(fresh.url + "/api/session")).json()).role,
    "reader",
  );
  assert.equal((await request(firstGuest, fresh.url, "/api/commit", {})).status(), 403);
  await firstGuest.goto(fresh.url);
  await firstGuest.locator("#password").fill("wrong-" + password);
  await firstGuest.locator("#unlock [type=submit]").click();
  await firstGuest.locator("#lockerror").filter({ hasText: "密码" }).waitFor();
  await unlock(firstGuest);
  assert.deepEqual((await recoverState(firstGuest)).book, freshState.book);
  assert.equal((await firstGuest.request.post(fresh.url + "/logout", {
    headers: { Origin: fresh.url }, maxRedirects: 0,
  })).status(), 303);
  assert.equal((await firstGuest.request.get(fresh.url + "/api/session")).status(), 401);
  await firstGuest.context().close();
  await ownerPage.context().close();
  // A visitor password disables the button and the direct route without another setting.
  await fresh.mf.setOptions({
    ...options(newWorker, "empty", bindings),
    port: Number(new URL(fresh.url).port),
  });
  const passwordGuest = await context();
  await passwordGuest.goto(fresh.url + "/login");
  assert.equal(await passwordGuest.getByRole("button", { name: "访客入口", exact: true }).count(), 0);
  const deniedDirect = await request(passwordGuest, fresh.url, "/visitor", {});
  assert.equal(deniedDirect.status(), 401);
  assert.equal(deniedDirect.headers()["set-cookie"], undefined);
  await login(passwordGuest, fresh.url, false);
  assert.equal((await (await passwordGuest.request.get(fresh.url + "/api/session")).json()).role, "reader");
  assert.equal((await request(passwordGuest, fresh.url, "/visitor", {})).status(), 403);
  await unlock(passwordGuest);
  assert.deepEqual((await recoverState(passwordGuest)).book, freshState.book);
  await passwordGuest.context().close();
  // The old explicit button setting remains compatible.
  await fresh.mf.setOptions({
    ...options(newWorker, "empty", { ...ownerOnly, VISITOR_PASSWORD: "", VISITOR_ENTRY: "button" }),
    port: Number(new URL(fresh.url).port),
  });
  const buttonGuest = await context();
  await buttonGuest.goto(fresh.url);
  await buttonGuest.getByRole("button", { name: "访客入口" }).click();
  assert.equal(
    (await (await buttonGuest.request.get(fresh.url + "/api/session")).json())
      .role,
    "reader",
  );
  await unlock(buttonGuest);
  assert.deepEqual((await recoverState(buttonGuest)).book, freshState.book);
  await buttonGuest.context().close();
  console.log(
    "PASS empty D1 to usable album, built-in UI, five editable defaults and independent visitor",
  );
  const server = await service(oldWorker, "main");
  const page = await context(),
    url = server.url;
  await createLegacy(page, server);
  await unlock(page, true);
  await action(page, "add");
  const sample = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 56;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#819c88";
    ctx.fillRect(8, 8, 48, 28);
    ctx.fillStyle = "#c3a779";
    ctx.fillRect(30, 24, 32, 24);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const iconFile = {
    name: "sample.png",
    mimeType: "image/png",
    buffer: Buffer.from(sample, "base64"),
  };
  await page.locator("#pick").setInputFiles(iconFile);
  await page.locator("#date0").fill("2026-11-30");
  await page.locator("#story0").fill("升级前的测试说明");
  await page.locator("#addform [type=submit]").click();
  await page.locator("[data-a=categories]").waitFor();
  const original = await recoverState(page),
    media = await sqlState(server.mf);
  assert.equal(original.book.photos.length, 1);
  const oldZIP = await exportZip(page, "old.zip");
  await action(page, "nav", "shelf");
  const shelfLayout = () => page.locator(".shelf").evaluate((root) => {
    const shelf = root.getBoundingClientRect();
    return Array.from(root.querySelectorAll(".volume"), (volume) => {
      const bounds = volume.getBoundingClientRect();
      return {
        id: volume.dataset.id,
        x: bounds.left - shelf.left,
        y: bounds.top - shelf.top,
        width: bounds.width,
        height: bounds.height,
      };
    });
  });
  const oldLayout = await shelfLayout();
  const oldDesign = await page.locator(".shelf").screenshot();
  console.log(
    "PASS legacy Worker: five original covers, encrypted photo + thumbnail, v0.3 ZIP",
  );

  // Keep the URL (signed sessions bind to its origin) and the same persisted D1.
  await server.mf.setOptions({
    ...options(newWorker, "main"),
    port: Number(new URL(url).port),
  });
  assert.equal(
    await (await page.request.get(url + "/")).text(),
    JSON.parse(legacy).index,
  );
  const invalid = await request(
    page,
    url,
    "/install",
    upgrade.subarray(0, 10000),
  );
  assert.equal(invalid.status(), 400);
  const db = await server.mf.getD1Database("DB");
  await db
    .prepare(
      "CREATE TRIGGER simulate_interruption BEFORE INSERT ON vl_ui WHEN NEW.version='" +
        UI_HASH +
        "' AND NEW.path='offline' BEGIN SELECT RAISE(ABORT,'simulated test failure'); END",
    )
    .run();
  assert.equal((await request(page, url, "/install", upgrade)).status(), 503);
  assert.equal(
    await db
      .prepare("SELECT COUNT(*) AS n FROM vl_ui WHERE version=?")
      .bind(UI_HASH)
      .first("n"),
    0,
  );
  assert.equal(
    await (await page.request.get(url + "/")).text(),
    JSON.parse(legacy).index,
  );
  await db.prepare("DROP TRIGGER simulate_interruption").run();
  await stageUI(page, url);
  assert.equal(
    await (await page.request.get(url + "/")).text(),
    JSON.parse(legacy).index,
  );
  await db
    .prepare("DELETE FROM vl_ui WHERE version=? AND path='offline' AND part=1")
    .bind(UI_HASH)
    .run();
  const incomplete = await page.request.post(url + "/ui/activate", {
    headers: { Origin: url },
    form: { active: legacyHash, version: UI_HASH },
  });
  assert.equal(incomplete.status(), 409);
  assert.equal(
    await (await page.request.get(url + "/")).text(),
    JSON.parse(legacy).index,
  );
  assert.equal((await request(page, url, "/install", upgrade)).status(), 200);
  await activate(page, url, UI_HASH);
  assert.equal(
    await (await page.request.get(url + "/")).text(),
    JSON.parse(upgrade).index,
  );
  assert.deepEqual(await sqlState(server.mf), media);
  console.log(
    "PASS invalid, truncated, interrupted, staged and corrupt UI; atomic switch leaves gallery byte-identical",
  );

  await page.goto(url);
  await unlock(page);
  await action(page, "nav", "shelf");
  assert.deepEqual(await shelfLayout(), oldLayout);
  const newDesign = await page.locator(".shelf").screenshot();
  // The historical UI fixture has its own artwork. The public synthetic fixture
  // uses the current artwork, so that upgrade still supports pixel comparison.
  if (supplied) assert.notDeepEqual(newDesign, oldDesign);
  else assert.deepEqual(newDesign, oldDesign);
  const first = await recoverState(page);
  assert.deepEqual(first, original);
  const stale = await context();
  await login(stale, url);
  await unlock(stale);
  await openEditor(stale);
  await openEditor(page);
  await page.locator("#shelf-target").selectOption("");
  await page.locator("#shelf-name").fill("植物观察册");
  await page.locator("#shelf-note").fill("记下第一枚新叶。");
  await page.locator("#shelf-preset").selectOption({ label: "浅雾蓝" });
  await page.locator("#shelf-file").setInputFiles(iconFile);
  await page.waitForFunction(
    () => document.querySelector("#shelf-icon")?.value === "png",
  );
  const preview = await page.locator(".cover-preview img").getAttribute("src");
  await save(page);
  const created = await recoverState(page),
    sixth = created.book.categories[5];
  assert.deepEqual(
    created.book.categories.slice(0, 5),
    original.book.categories,
  );
  assert.equal(sixth.name, "植物观察册");
  assert.equal(sixth.iconPNG, preview);
  assert.equal(sixth.cloth, "#cbdce4");
  assert.deepEqual(created.book.photos, original.book.photos);
  await stale.locator("#shelf-name").fill("过期编辑");
  await stale.locator("#catform [type=submit]").click();
  await stale.waitForFunction(() =>
    document.querySelector("#catform .error")?.textContent.includes("更新"),
  );
  await stale.context().close();

  await openEditor(page);
  const oldId = original.book.categories[0].id;
  await page.locator("#shelf-target").selectOption(oldId);
  await page.locator("#shelf-name").fill("测试改名");
  await page.locator("#shelf-note").fill("保留原照片归属");
  await page.locator("#shelf-icon").selectOption("fox");
  await page.locator("#shelf-file").setInputFiles({
    name: "wrong.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid fixture"),
  });
  await page.waitForFunction(() =>
    document
      .querySelector("#catform .error")
      .textContent.includes("有效的 PNG"),
  );
  await page.locator("#shelf-cloth").fill("#b2ccd3");
  await page.locator("#shelf-tape").fill("#a49fc1");
  await page.locator("#shelf-position").selectOption("2");
  await save(page);
  const final = await recoverState(page),
    changed = final.book.categories[2];
  assert.deepEqual(
    [changed.id, changed.name, changed.theme, changed.cloth, changed.tape],
    [oldId, "测试改名", "fox", "#b2ccd3", "#a49fc1"],
  );
  assert.deepEqual(final.book.photos, original.book.photos);
  assert.deepEqual(
    [final.id, final.salt, final.rounds],
    [original.id, original.salt, original.rounds],
  );
  const after = await sqlState(server.mf);
  assert.deepEqual(after.media, media.media);
  assert.deepEqual(after.parts, media.parts);
  const nextHead = JSON.parse(after.head.header);
  assert.equal(
    (
      await request(page, url, "/api/catalog", {
        op: randomBytes(16).toString("hex"),
        base: final.rev,
        header: nextHead,
        keep: [],
      })
    ).status(),
    400,
  );
  assert.deepEqual(await sqlState(server.mf), after);
  console.log(
    "PASS mobile shelf layout and artwork transition, preview/create/edit/reorder, stale write rejected, original ciphertext/IDs/salt preserved",
  );

  if (process.env.VL_CROSS_ENGINE) secondEngine = await webkit.launch();
  const visitor = await context(secondEngine || browser);
  await login(visitor, url, false);
  await unlock(visitor);
  assert.deepEqual((await recoverState(visitor)).book, final.book);
  await action(visitor, "nav", "time");
  await action(visitor, "photo", final.book.photos[0].id);
  await visitor.locator(".stage img").waitFor();
  assert.equal(await visitor.locator(".vtext time").innerText(), "2026-11-30");
  assert.equal(
    await visitor.locator(".vtext p").innerText(),
    "升级前的测试说明",
  );
  await action(visitor, "zoomin");
  assert.notEqual(await visitor.locator("#ratio").innerText(), "100%");
  const originalFile = visitor.waitForEvent("download");
  await action(visitor, "download");
  const originalPath = path.join(temp, "visitor-original.png");
  await (await originalFile).saveAs(originalPath);
  assert.deepEqual(await readFile(originalPath), iconFile.buffer);
  await action(visitor, "close");
  await action(visitor, "nav", "manage");
  assert.equal(
    await visitor.locator('[data-a=categories],a[href="/ui"]').count(),
    0,
  );
  for (const endpoint of [
    "/api/catalog",
    "/api/commit",
    "/api/stage/" + "a".repeat(32) + "/" + "b".repeat(32) + "/0?size=32",
    "/ui/stage",
    "/install",
    "/ui/activate",
  ])
    assert.equal((await request(visitor, url, endpoint, {})).status(), 403);
  assert.equal((await visitor.request.get(url + "/ui")).status(), 403);
  const newZIP = await exportZip(visitor, "new.zip");
  assert.deepEqual((await inspectZip(page, oldZIP)).book, original.book);
  const exported = await inspectZip(page, newZIP);
  assert.deepEqual(exported.book, final.book);
  assert.equal(exported.media.length, 2);
  console.log(
    "PASS new browser + guest unlock, authenticated read-only routes and old/new ZIP encrypted contents",
  );

  // Standalone reader embedded in the actual new ZIP.
  const offlineHTML = await page.evaluate(
    async (data) =>
      (await JSZip.loadAsync(data, { base64: true }))
        .file("workshop.html")
        .async("string"),
    (await readFile(newZIP)).toString("base64"),
  );
  assert.equal(offlineHTML, JSON.parse(upgrade).offline);
  const offlineFile = path.join(temp, "workshop.html");
  await writeFile(offlineFile, offlineHTML);
  const off = await context();
  await off.goto("file://" + offlineFile);
  await off.locator("#restore").setInputFiles(newZIP);
  await off.waitForFunction(() => header?.state === "sealed");
  await unlock(off);
  await action(off, "nav", "shelf");
  assert.equal(await off.locator(".volume").count(), 6);
  assert.equal(
    await off.locator('[data-id="' + sixth.id + '"] img').getAttribute("src"),
    preview,
  );
  await action(off, "nav", "manage");
  await action(off, "details");
  await off.locator("#msg").fill("离线整理的扉页");
  await off.locator("#storyform [type=submit]").click();
  await off.locator("[data-a=details]").waitFor();
  const editedZIP = await exportZip(off, "offline-edited.zip");
  const edited = await inspectZip(page, editedZIP);
  assert.equal(edited.book.message, "离线整理的扉页");
  assert.deepEqual(edited.book.photos, final.book.photos);
  assert.deepEqual(await sqlState(server.mf), after);
  await off.context().close();

  for (const [label, zip, expected] of [
    ["old", oldZIP, original],
    ["new", newZIP, final],
    ["edited", editedZIP, { ...final, book: edited.book }],
  ]) {
    const fresh = await service(newWorker, label),
      p = await context();
    await installBundled(p, fresh.url);
    await p.goto(fresh.url);
    await p.locator("#restore").setInputFiles(zip);
    await p.waitForFunction(() => header?.state === "sealed");
    await unlock(p);
    const restored = await recoverState(p);
    assert.deepEqual(restored.book, expected.book);
    assert.equal(restored.id, expected.id);
    assert.equal(restored.salt, expected.salt);
    assert.deepEqual((await sqlState(fresh.mf)).parts, media.parts);
    await p.context().close();
  }
  console.log(
    "PASS actual offline workshop and web restore of both generations into separate empty test collections",
  );

  await activate(page, url, legacyHash);
  assert.equal(
    await (await page.request.get(url + "/")).text(),
    JSON.parse(legacy).index,
  );
  assert.deepEqual(await sqlState(server.mf), after);
  await page.goto(url);
  await unlock(page);
  assert.equal((await recoverState(page)).book.categories.length, 6);
  await activate(page, url, UI_HASH);
  await page.goto(url);
  await unlock(page);
  await action(page, "nav", "manage");
  await page.locator("details.paper summary").click();
  await page.locator("#oldfile").setInputFiles(oldZIP);
  await page.locator("#oldpw").fill(password);
  await page.locator("#mergeform [type=submit]").click();
  await page.locator("#notice").filter({ hasText: "已全部在云端" }).waitFor();
  assert.deepEqual(await sqlState(server.mf), after);
  const other = await context();
  await login(other, url);
  await unlock(other);
  assert.deepEqual((await recoverState(other)).book, final.book);
  await server.mf.setOptions({
    ...options(oldWorker, "main"),
    port: Number(new URL(url).port),
  });
  assert.equal(
    digest(await (await other.request.get(url + "/")).text()),
    digest(JSON.parse(legacy).index),
  );
  await other.goto(url);
  await unlock(other);
  assert.deepEqual((await recoverState(other)).book, final.book);
  assert.deepEqual(await sqlState(server.mf), after);
  await server.mf.setOptions({
    ...options(newWorker, "main"),
    port: Number(new URL(url).port),
  });
  assert.equal(
    digest(await (await other.request.get(url + "/")).text()),
    digest(JSON.parse(upgrade).index),
  );
  for (const kind of ["foreign", "partial", "other-edition"]) {
    const wrong = await service(newWorker, kind);
    let db = await wrong.mf.getD1Database("DB");
    if (kind === "other-edition") {
      const init = await context();
      await installBundled(init, wrong.url);
      await init.context().close();
      await db
        .prepare("UPDATE vl_identity SET edition=?")
        .bind("foreign-edition")
        .run();
      await wrong.mf.setOptions({
        ...options(newWorker, kind),
        port: Number(new URL(wrong.url).port),
      });
      db = await wrong.mf.getD1Database("DB");
      await db.prepare("DROP TABLE vl_ui_releases").run();
    } else {
      await db
        .prepare(
          "CREATE TABLE " +
            (kind === "foreign" ? "elsewhere" : "vl_identity") +
            "(id INTEGER)",
        )
        .run();
    }
    const inventory = () =>
      db
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE name NOT GLOB '_cf_*' ORDER BY name",
        )
        .all();
    const before = (await inventory()).results;
    const wp = await context();
    const result = await wp.request.post(wrong.url + "/session", {
      headers: { Origin: wrong.url },
      form: { password: bindings.OWNER_PASSWORD },
    });
    assert.equal(result.status(), 503);
    assert.deepEqual((await inventory()).results, before);
    await wp.context().close();
  }
  console.log(
    "PASS page and Worker rollback, persistence, foreign/partial/other-edition databases untouched",
  );
} finally {
  await secondEngine?.close();
  await browser.close();
  await Promise.all(services.map((s) => s.dispose()));
  await rm(temp, { recursive: true, force: true });
}
