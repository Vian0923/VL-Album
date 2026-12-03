"""Build the flat Android upload kit from the checked-in release (standard library only)."""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
package = json.loads((root / "package.json").read_text())
release = Path("releases") / package["version"]
ui_path = release / "album-ui.vlui"
ui = (root / ui_path).read_bytes()
digest = hashlib.sha256(ui).hexdigest()
hash_module = (root / "ui-release.js").read_bytes()
if hash_module != f"export const UI_HASH = '{digest}';\n".encode():
    raise ValueError("Rebuild the UI before packaging.")

# Only the import path changes when a phone uploads the six files at repository root.
worker = (root / "worker.js").read_text()
module_path = f"'./{ui_path.as_posix()}'"
if worker.count(module_path) != 1:
    raise ValueError("Bundled UI import does not match the release.")
package.pop("scripts", None)
license_text = (root / "LICENSE").read_text()
if "*/" in license_text:
    raise ValueError("The license text cannot be embedded in a source comment.")
mobile_worker = (
    worker.replace(module_path, "'./album-ui.vlui'")
    + "\n/* VL Album project license\n"
    + license_text
    + "*/\n"
)
files = {
    "worker.js": mobile_worker.encode(),
    "album-ui.vlui": ui,
    "ui-release.js": hash_module,
    "wrangler.jsonc": (root / "wrangler.jsonc").read_bytes(),
    "package.json": (json.dumps(package, indent=2, ensure_ascii=False) + "\n").encode(),
    "package-lock.json": (root / "package-lock.json").read_bytes(),
}
dest = root / release / "VL-Album-Android.zip"
with ZipFile(dest, "w") as archive:
    for name, data in files.items():
        info = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        archive.writestr(info, data)
print(dest)
