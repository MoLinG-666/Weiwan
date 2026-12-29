"""Fetch pinned native resources under an external build directory.

The APK and EXE never run this script. Keep signing material outside this directory.
"""
import argparse
import hashlib
from pathlib import Path
import subprocess
import tarfile
from tempfile import TemporaryDirectory

args = argparse.ArgumentParser(description=__doc__)
args.add_argument("work", type=Path)
args.add_argument("target", nargs="?", choices=["all", "android", "windows"], default="all")
args.add_argument("--offline", action="store_true", help="Verify an existing download cache only")
config = args.parse_args()
sources = config.work.resolve() / "sources"
sources.mkdir(exist_ok=True, parents=True)


def sha256(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def acquire(filename, url, expected):
    file = sources / filename
    if file.exists():
        if sha256(file) != expected:
            raise ValueError(f"Unexpected digest for {file}. Inspect the cached file before retrying.")
    else:
        if config.offline:
            raise FileNotFoundError(file)
        with TemporaryDirectory(dir=sources) as temp:
            download = Path(temp) / filename
            subprocess.run([
                "curl", "--fail", "--location", "--retry", "3", "--show-error", "--silent",
                "--proto", "=https", "--connect-timeout", "30", "--max-time", "900",
                "--output", download, url,
            ], check=True)
            if sha256(download) != expected:
                raise ValueError(f"Unexpected digest for {filename}")
            download.replace(file)
    print("SHA-256 OK", filename, flush=True)
    return file


def extract(archive, root, names=None):
    # The Android build only needs libnode.so and its notices, not the headers.
    with tarfile.open(archive, "r:gz") as tar:
        if names is None:
            members = [m for m in tar.getmembers() if m.isfile() and m.name.startswith(root + "/")]
        else:
            members = [tar.getmember(root + "/" + name) for name in names]
        if not members or any(not m.isfile() for m in members):
            raise ValueError(f"Missing native resources in {archive.name}")
        tar.extractall(sources, members=members, filter="data")


if config.target in ("android", "all"):
    release = "https://github.com/lakutata/libnode/releases/download/v24.20.0/"
    for arch, digest in (
        ("arm64", "c11b570621a67cadc718bc42376d9482a09336159b3dc5bcb43cc9634a12a97f"),
        ("arm", "6849c963ad3d40b86aeb120045fa7b7c6a2f4ff6a8e032106247be6c2a8e67cc"),
        ("x64", "779b42587fed0820c4589e57356e3916d778304d216f9caedae9bf89b521fcc6"),
    ):
        name = "libnode_android_" + arch
        file = name + ".tar.gz"
        extract(acquire(file, release + file, digest), name, ["lib/libnode.so", "LICENSE", "libnode.json"])
    acquire("laku-license", "https://raw.githubusercontent.com/lakutata/libnode/v24.20.0/LICENSE",
            "efe81277cf42cdb895ed0f8c228d13dbc5fed6024c70fdcd0ceaaf72fb001ea3")

if config.target in ("windows", "all"):
    acquire("node.exe", "https://nodejs.org/dist/v24.24.0/win-x64/node.exe",
            "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e")
    acquire("node24.24.LICENSE", "https://raw.githubusercontent.com/nodejs/node/v24.24.0/LICENSE",
            "0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b")
    acquire("webview.nupkg", "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/"
            "1.0.4443.33/microsoft.web.webview2.1.0.4443.33.nupkg",
            "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b")
    extract(acquire("zlib.tar.gz", "https://zlib.net/fossils/zlib-1.3.1.tar.gz",
                    "9a93b2b7dfdac77ceba5a558a580e74667dd6fede4585b91eefb60f03b72df23"), "zlib-1.3.1")
