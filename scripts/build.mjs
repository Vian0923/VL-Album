import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const web = new URL("web/", root);
const read = (file) => readFileSync(new URL(file, web), "utf8");
const base64 = (file) => readFileSync(new URL(file, web)).toString("base64");
const sha = (source, format) =>
  createHash("sha256").update(source).digest(format);
const expand = (source, values) =>
  source.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!Object.hasOwn(values, name))
      throw new Error("Missing UI build input: " + name);
    return values[name];
  });

const plates = Object.fromEntries(
  ["fox", "home", "portrait", "vows", "wardrobe"].map((name) => [
    name,
    "data:image/svg+xml;base64," + base64("assets/" + name + ".svg"),
  ]),
);
const artwork =
  "const plateART=" +
  JSON.stringify(plates) +
  ';\nconst coverART="data:image/webp;base64,' +
  base64("assets/cover.webp") +
  '";';
const core = read("core.js").replace("// @include artwork", () => artwork);
const styles = expand(read("album.css"), {
  font: base64("assets/book-serif.woff"),
});
const vendor = read("vendor/jszip.min.js");
const assets = {};
for (const entry of ["index", "offline"]) {
  const online = entry === "index";
  const app =
    core +
    read(entry + ".js").replace(
      /^\/\/ @include (viewer\.js|bookshelf\.js)\n/gm,
      (_, file) => read(file),
    ) +
    read("vendor/notices.js");
  assets[entry] = expand(read("page.html"), {
    entry: online ? "site" : "workshop",
    connect: online ? "self" : "none",
    referrer: online ? "same-origin" : "no-referrer",
    styles,
    vendor,
    app,
    appHash: sha(app, "base64"),
    vendorHash: sha(vendor, "base64"),
  });
}
const bytes = JSON.stringify(assets);
const dir = new URL("dist/", root);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("album-ui.vlui", dir), bytes);
const digest = sha(bytes, "hex");
writeFileSync(
  new URL("ui-release.js", root),
  "export const UI_HASH = '" + digest + "';\n",
);
console.log(digest, fileURLToPath(new URL("album-ui.vlui", dir)));
if (process.argv.includes("--release")) {
  const { version } = JSON.parse(readFileSync(new URL("package.json", root)));
  const target = new URL("releases/" + version + "/", root);
  mkdirSync(target, { recursive: true });
  writeFileSync(new URL("album-ui.vlui", target), bytes);
}
