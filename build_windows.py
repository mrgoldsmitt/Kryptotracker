"""Build script to bundle the Vite frontend and Python backend into a standalone Windows .exe."""

import os
import subprocess
import sys


def build() -> None:
    print("=== Building Kryptotracker for Windows ===")

    # 1. Build React/Vite frontend into dist/
    npm_cmd = "npm.cmd" if sys.platform.startswith("win") else "npm"
    print("[*] Building frontend (npm run build)...")
    subprocess.check_call([npm_cmd, "run", "build"])

    # 2. Ensure PyInstaller is available
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("[*] Installing pyinstaller...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "pyinstaller"])

    icon_path = os.path.abspath(os.path.join("assets", "kryptotracker_icon.ico"))
    frontend_path = os.path.abspath("dist")
    assets_path = os.path.abspath("assets")
    license_path = os.path.abspath("LICENSE")
    changelog_path = os.path.abspath("CHANGELOG.md")
    sep = ";" if sys.platform.startswith("win") else ":"

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--name=Kryptotracker",
        "--noconfirm",
        "--onedir",
        "--windowed",
        "--distpath=dist_windows",
        f"--icon={icon_path}",
        f"--add-data={frontend_path}{sep}frontend",
        f"--add-data={assets_path}{sep}assets",
        f"--add-data={license_path}{sep}.",
        f"--add-data={changelog_path}{sep}.",
        "--collect-all=zeroconf",
        "--collect-all=uvicorn",
        "--collect-all=fastapi",
        "--collect-all=webview",
        "--collect-all=httpx",
        "--collect-all=cryptography",
        "--hidden-import=jwt",
        "--hidden-import=jwt.algorithms",
        "--hidden-import=uvicorn.logging",
        "--hidden-import=uvicorn.loops",
        "--hidden-import=uvicorn.loops.auto",
        "--hidden-import=uvicorn.protocols",
        "--hidden-import=uvicorn.protocols.http",
        "--hidden-import=uvicorn.protocols.http.auto",
        "--hidden-import=uvicorn.protocols.websockets",
        "--hidden-import=uvicorn.protocols.websockets.auto",
        "--hidden-import=uvicorn.lifespan",
        "--hidden-import=uvicorn.lifespan.on",
        "--hidden-import=zeroconf._utils.ipaddress",
        "--hidden-import=zeroconf._handlers.answers",
        "main.py",
    ]

    print(f"Executing: {' '.join(cmd)}")
    subprocess.check_call(cmd)
    print("\n[SUCCESS] Standalone Windows app created in dist_windows/Kryptotracker/Kryptotracker.exe")


if __name__ == "__main__":
    build()
