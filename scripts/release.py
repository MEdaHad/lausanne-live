"""Make a portable source bundle without secrets, dependencies or raw archives."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
files = [
    ".dockerignore",
    ".gitignore",
    ".env.example",
    "compose.yaml",
    "Dockerfile",
    "index.html",
    "package.json",
    "package-lock.json",
    "pyproject.toml",
    "uv.lock",
    "tsconfig.json",
    "vite.config.ts",
    "README.md",
    "data/gtfs.sqlite",
    "deploy/Caddyfile",
]
for folder, extensions in {
    "src": {".ts", ".css", ".tsx", ".mjs", ".mts"},
    "docs": {".md", ".json", ".jpg", ".html"},
    "scripts": {".py", ".lock", ".mjs"},
    "server": {".py", ".json"},
    "tests": {".py", ".ts", ".mjs"},
    "public": {".glb", ".html", ".json", ".svg"},
}.items():
    for path in sorted((root / folder).rglob("*")):
        relative = path.relative_to(root)
        if (
            path.is_file()
            and path.suffix in extensions
            and "cesium" not in relative.parts
            and path.name != "solaris.jpg"
            and not path.is_symlink()
        ):
            files.append(relative.as_posix())
archive = root / "LausanneLive-v3.2.zip"
with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=6) as package:
    for name in files:
        package.write(root / name, "LausanneLive/" + name)
with ZipFile(archive) as package:
    assert not package.testzip()
    assert len(package.namelist()) == len(files)
print(len(files), "files,", archive.stat().st_size, "bytes")
