"""Application entrypoint for Kryptotracker: Launches native Windows GUI or headless LAN server."""

from __future__ import annotations

import argparse
import logging
import multiprocessing
import os
import socket
import sys
import threading
import time
import webbrowser


class SafeStream:
    def __init__(self, target_file=None):
        self.target_file = target_file

    def write(self, s):
        if self.target_file:
            try:
                self.target_file.write(s)
                self.target_file.flush()
            except Exception:
                pass

    def flush(self):
        if self.target_file:
            try:
                self.target_file.flush()
            except Exception:
                pass

    def isatty(self):
        return False


if getattr(sys, "frozen", False):
    APP_DIR = os.path.dirname(sys.executable)
    INTERNAL_DIR = getattr(sys, "_MEIPASS", APP_DIR)
    if INTERNAL_DIR not in sys.path:
        sys.path.insert(0, INTERNAL_DIR)
    PROJECT_ROOT = APP_DIR
else:
    PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    INTERNAL_DIR = PROJECT_ROOT

try:
    os.chdir(PROJECT_ROOT)
except Exception:
    pass

if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

log_dir = os.path.join(PROJECT_ROOT, "logs")
try:
    os.makedirs(log_dir, exist_ok=True)
    _log_path = os.path.join(log_dir, "kryptotracker.log")
    _log_fp = open(_log_path, "a", encoding="utf-8")
except Exception:
    _log_path = None
    _log_fp = None

if sys.stdout is None or not hasattr(sys.stdout, "write"):
    sys.stdout = SafeStream(_log_fp)
if sys.stderr is None or not hasattr(sys.stderr, "write"):
    sys.stderr = SafeStream(_log_fp)

log_handlers: list[logging.Handler] = [logging.StreamHandler(sys.stdout)]
if _log_path:
    try:
        log_handlers.append(logging.FileHandler(_log_path, encoding="utf-8"))
    except Exception:
        pass

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
    handlers=log_handlers,
)
logger = logging.getLogger("Kryptotracker")

import uvicorn  # noqa: E402
from backend import APP_VERSION  # noqa: E402
from backend.server import get_lan_ip, set_active_port, set_restore_window_callback  # noqa: E402


def find_available_port(preferred_port: int = 21430, host: str = "0.0.0.0") -> int:
    test_host = "127.0.0.1" if host == "0.0.0.0" else host
    for p in range(preferred_port, preferred_port + 50):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind((test_host, p))
                return p
        except OSError:
            logger.warning(f"Port {p} belegt, prüfe nächsten Port...")
            continue
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((test_host, 0))
        return s.getsockname()[1]


def print_banner(lan_ip: str, port: int, mode_label: str = "System-Tray & Browser") -> None:
    banner = f"""
========================================================================
   Kryptotracker v{APP_VERSION} - Lokaler Steuer-, Kurs- & Sparplan-Server
========================================================================
 [*] Desktop Interface:   http://127.0.0.1:{port}
 [*] Lokaler Hostname:    http://localhost:{port}
 [*] Lokales Netz (LAN):  http://{lan_ip}:{port}
 [*] mDNS Hostname:       http://kryptotracker.local:{port}
 [*] Betriebsmodus:       {mode_label}
========================================================================
"""
    logger.info(banner)


def run_web_server(host: str, port: int, server_holder: dict) -> None:
    try:
        from backend.server import app

        config = uvicorn.Config(
            app,
            host=host,
            port=port,
            log_config=None,
            access_log=False,
            timeout_keep_alive=30,
        )
        server = uvicorn.Server(config)
        server_holder["server"] = server
        logger.info(f"Starte Uvicorn LAN-Webserver auf {host}:{port}...")
        server.run()
    except Exception as e:
        logger.error(f"Fehler beim Starten des Webservers: {e}", exc_info=True)


def _find_icon_path() -> str | None:
    for base in (PROJECT_ROOT, INTERNAL_DIR):
        p = os.path.abspath(os.path.join(base, "assets", "kryptotracker_icon.ico"))
        if os.path.exists(p):
            return p
    return None


def _read_saved_port(fallback: int = 21430) -> int:
    port_file = os.path.join(PROJECT_ROOT, "data", "server_port.txt")
    if os.path.exists(port_file):
        try:
            with open(port_file, "r", encoding="utf-8") as f:
                val = int(f.read().strip())
                if 1 <= val <= 65535:
                    return val
        except Exception:
            pass
    return fallback


def _save_port(port: int) -> None:
    try:
        data_dir = os.path.join(PROJECT_ROOT, "data")
        os.makedirs(data_dir, exist_ok=True)
        with open(os.path.join(data_dir, "server_port.txt"), "w", encoding="utf-8") as f:
            f.write(str(port))
    except Exception:
        pass


def _is_kryptotracker_alive(port: int, timeout: float = 1.2) -> bool:
    if port <= 0:
        return False
    try:
        import json
        import urllib.request

        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=timeout) as resp:
            if getattr(resp, "status", 200) != 200:
                return False
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
            return isinstance(data, dict) and data.get("status") == "ok"
    except Exception:
        return False


def _run_win32_tray(
    local_url: str,
    get_lan_url_fn,
    icon_path: str | None,
    on_refresh_prices,
    on_shutdown,
) -> bool:
    """Create a 64-bit-safe native Windows System-Tray icon using ctypes (Feedbackhub-style).

    Returns True ONLY when the user explicitly chose Exit from the tray menu.
    Returns False if tray initialization or the message loop fails, so the HTTP
    server can continue running headless without shutting down.
    """
    if not sys.platform.startswith("win"):
        return False

    import ctypes
    import subprocess
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    shell32 = ctypes.WinDLL("shell32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    LRESULT = ctypes.c_ssize_t
    WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, ctypes.c_uint64, ctypes.c_uint64)

    WM_DESTROY = 0x0002
    WM_COMMAND = 0x0111
    WM_USER = 0x0400
    WM_TRAYICON = WM_USER + 20
    WM_LBUTTONUP = 0x0202
    WM_LBUTTONDBLCLK = 0x0203
    WM_RBUTTONUP = 0x0205

    NIM_ADD = 0x00000000
    NIM_DELETE = 0x00000002
    NIF_MESSAGE = 0x00000001
    NIF_ICON = 0x00000002
    NIF_TIP = 0x00000004
    MF_STRING = 0x00000000
    MF_SEPARATOR = 0x00000800
    TPM_RIGHTBUTTON = 0x0002
    TPM_BOTTOMALIGN = 0x0020
    IDI_APPLICATION = 32512
    IMAGE_ICON = 1
    LR_LOADFROMFILE = 0x00000010
    LR_DEFAULTSIZE = 0x00000040

    CMD_OPEN = 1001
    CMD_COPY_LAN = 1002
    CMD_REFRESH = 1003
    CMD_EXIT = 1004

    class WNDCLASSW(ctypes.Structure):
        _fields_ = [
            ("style", wintypes.UINT),
            ("lpfnWndProc", WNDPROC),
            ("cbClsExtra", ctypes.c_int),
            ("cbWndExtra", ctypes.c_int),
            ("hInstance", wintypes.HINSTANCE),
            ("hIcon", wintypes.HICON),
            ("hCursor", wintypes.HANDLE),
            ("hbrBackground", wintypes.HBRUSH),
            ("lpszMenuName", wintypes.LPCWSTR),
            ("lpszClassName", wintypes.LPCWSTR),
        ]

    class NOTIFYICONDATAW(ctypes.Structure):
        # V1 layout (szTip is 64 WCHARs) so cbSize matches NOTIFYICONDATAW_V1_SIZE cleanly.
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("hWnd", wintypes.HWND),
            ("uID", wintypes.UINT),
            ("uFlags", wintypes.UINT),
            ("uCallbackMessage", wintypes.UINT),
            ("hIcon", wintypes.HICON),
            ("szTip", wintypes.WCHAR * 64),
        ]

    kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
    kernel32.GetModuleHandleW.restype = wintypes.HMODULE

    user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_uint64, ctypes.c_uint64]
    user32.DefWindowProcW.restype = LRESULT
    user32.LoadIconW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR]
    user32.LoadIconW.restype = wintypes.HICON
    user32.LoadImageW.argtypes = [
        wintypes.HINSTANCE,
        wintypes.LPCWSTR,
        wintypes.UINT,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    user32.LoadImageW.restype = wintypes.HICON
    user32.RegisterClassW.argtypes = [ctypes.POINTER(WNDCLASSW)]
    user32.RegisterClassW.restype = wintypes.ATOM
    user32.RegisterWindowMessageW.argtypes = [wintypes.LPCWSTR]
    user32.RegisterWindowMessageW.restype = wintypes.UINT
    user32.CreateWindowExW.argtypes = [
        wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
    ]
    user32.CreateWindowExW.restype = wintypes.HWND
    user32.CreatePopupMenu.argtypes = []
    user32.CreatePopupMenu.restype = wintypes.HMENU
    user32.AppendMenuW.argtypes = [wintypes.HMENU, wintypes.UINT, wintypes.WPARAM, wintypes.LPCWSTR]
    user32.AppendMenuW.restype = wintypes.BOOL
    user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
    user32.GetCursorPos.restype = wintypes.BOOL
    user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    user32.SetForegroundWindow.restype = wintypes.BOOL
    user32.TrackPopupMenu.argtypes = [
        wintypes.HMENU, wintypes.UINT, ctypes.c_int, ctypes.c_int,
        ctypes.c_int, wintypes.HWND, ctypes.c_void_p,
    ]
    user32.TrackPopupMenu.restype = wintypes.BOOL
    user32.DestroyMenu.argtypes = [wintypes.HMENU]
    user32.DestroyMenu.restype = wintypes.BOOL
    user32.DestroyWindow.argtypes = [wintypes.HWND]
    user32.DestroyWindow.restype = wintypes.BOOL
    user32.PostQuitMessage.argtypes = [ctypes.c_int]
    user32.PostQuitMessage.restype = None
    user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
    user32.GetMessageW.restype = wintypes.BOOL
    user32.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
    user32.TranslateMessage.restype = wintypes.BOOL
    user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
    user32.DispatchMessageW.restype = LRESULT

    shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, ctypes.POINTER(NOTIFYICONDATAW)]
    shell32.Shell_NotifyIconW.restype = wintypes.BOOL

    h_inst = kernel32.GetModuleHandleW(None)
    class_name = "KryptotrackerTrayWnd"
    wm_taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")
    user_requested_exit = False
    tray_added = False
    nid = NOTIFYICONDATAW()

    def copy_to_clipboard(text: str) -> None:
        try:
            subprocess.run(["clip.exe"], input=text.encode("utf-16-le"), check=False)
        except Exception:
            pass

    def _add_tray_icon() -> bool:
        tip_text = f"Kryptotracker v{APP_VERSION} ({get_lan_url_fn()})"
        nid.szTip = tip_text[:63]
        return bool(shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid)))

    def wnd_proc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
        nonlocal user_requested_exit, tray_added
        if wm_taskbar_created and msg == wm_taskbar_created and nid.hWnd:
            if _add_tray_icon():
                tray_added = True
                logger.info("Windows System-Tray-Icon nach Explorer-Neustart wiederhergestellt.")
            return 0

        if msg == WM_TRAYICON:
            if lparam in (WM_LBUTTONUP, WM_LBUTTONDBLCLK):
                webbrowser.open(local_url)
            elif lparam == WM_RBUTTONUP:
                menu = user32.CreatePopupMenu()
                if menu:
                    cur_lan_url = get_lan_url_fn()
                    user32.AppendMenuW(menu, MF_STRING, CMD_OPEN, "Kryptotracker im Browser öffnen")
                    user32.AppendMenuW(menu, MF_STRING, CMD_COPY_LAN, f"LAN-URL kopieren ({cur_lan_url})")
                    user32.AppendMenuW(menu, MF_STRING, CMD_REFRESH, "Kurse jetzt aktualisieren")
                    user32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
                    user32.AppendMenuW(menu, MF_STRING, CMD_EXIT, "Kryptotracker beenden")
                    pt = wintypes.POINT()
                    user32.GetCursorPos(ctypes.byref(pt))
                    user32.SetForegroundWindow(hwnd)
                    user32.TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, pt.x, pt.y, 0, hwnd, None)
                    user32.DestroyMenu(menu)
            return 0

        if msg == WM_COMMAND:
            cmd = wparam & 0xFFFF
            if cmd == CMD_OPEN:
                webbrowser.open(local_url)
            elif cmd == CMD_COPY_LAN:
                copy_to_clipboard(get_lan_url_fn())
            elif cmd == CMD_REFRESH:
                threading.Thread(target=on_refresh_prices, daemon=True).start()
            elif cmd == CMD_EXIT:
                user_requested_exit = True
                user32.DestroyWindow(hwnd)
            return 0

        if msg == WM_DESTROY:
            user32.PostQuitMessage(0)
            return 0

        return int(user32.DefWindowProcW(hwnd, msg, wparam, lparam))

    hwnd = None
    try:
        wnd_proc_ref = WNDPROC(wnd_proc)
        wc = WNDCLASSW()
        wc.lpfnWndProc = wnd_proc_ref
        wc.hInstance = h_inst
        wc.lpszClassName = class_name
        loaded_icon = None
        if icon_path and os.path.exists(icon_path):
            loaded_icon = user32.LoadImageW(None, icon_path, IMAGE_ICON, 0, 0, LR_LOADFROMFILE | LR_DEFAULTSIZE)
        wc.hIcon = loaded_icon or user32.LoadIconW(None, ctypes.cast(IDI_APPLICATION, wintypes.LPCWSTR))

        atom = user32.RegisterClassW(ctypes.byref(wc))
        if not atom:
            err = ctypes.get_last_error()
            logger.warning("RegisterClassW für Tray fehlgeschlagen (Win32=%s); Server läuft headless weiter.", err)
            return False

        hwnd = user32.CreateWindowExW(
            0, class_name, f"Kryptotracker v{APP_VERSION}", 0,
            0, 0, 0, 0, None, None, h_inst, None,
        )
        if not hwnd:
            err = ctypes.get_last_error()
            logger.warning("CreateWindowExW für Tray fehlgeschlagen (Win32=%s); Server läuft headless weiter.", err)
            return False

        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd = hwnd
        nid.uID = 1
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
        nid.uCallbackMessage = WM_TRAYICON
        nid.hIcon = wc.hIcon

        if not _add_tray_icon():
            err = ctypes.get_last_error()
            logger.warning("Shell_NotifyIconW(NIM_ADD) fehlgeschlagen (Win32=%s); Server läuft headless weiter.", err)
            user32.DestroyWindow(hwnd)
            hwnd = None
            return False

        tray_added = True
        logger.info("Windows System-Tray-Icon aktiv.")
        msg_struct = wintypes.MSG()
        while True:
            ret = user32.GetMessageW(ctypes.byref(msg_struct), None, 0, 0)
            if ret == 0:
                break
            if ret == -1:
                err = ctypes.get_last_error()
                logger.warning("GetMessageW-Fehler (Win32=%s); Tray beendet, HTTP-Server läuft weiter.", err)
                break
            user32.TranslateMessage(ctypes.byref(msg_struct))
            user32.DispatchMessageW(ctypes.byref(msg_struct))
    except Exception as exc:
        logger.warning("Windows Tray-Fehler (%s); HTTP-Server läuft headless weiter.", exc)
    finally:
        if tray_added:
            try:
                shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(nid))
            except Exception:
                pass
        if hwnd and not user_requested_exit:
            try:
                user32.DestroyWindow(hwnd)
            except Exception:
                pass

    if user_requested_exit:
        on_shutdown()
        return True
    return False


def main() -> None:
    multiprocessing.freeze_support()
    parser = argparse.ArgumentParser(description=f"Kryptotracker v{APP_VERSION} - System-Tray & LAN Server")
    parser.add_argument("--host", default="0.0.0.0", help="Binding host (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=21430, help="Port (default: 21430)")
    parser.add_argument("--headless", action="store_true", help="Im System-Tray starten ohne Browser zu öffnen")
    parser.add_argument("--browser", action="store_true", help="Standard: Im System-Tray starten & Browser öffnen")
    parser.add_argument("--window", action="store_true", help="Optional als natives Desktop-Fenster (WebView2) starten")
    args = parser.parse_args()

    def _notify_already_running(active_port: int) -> None:
        target_url = f"http://127.0.0.1:{active_port}"
        logger.info("Kryptotracker läuft bereits im Hintergrund auf Port %s.", active_port)
        if not args.headless:
            if args.window:
                try:
                    import urllib.request

                    urllib.request.urlopen(f"{target_url}/api/restore-window", timeout=2)
                    return
                except Exception:
                    pass
            webbrowser.open(target_url)

    saved_port = _read_saved_port(fallback=args.port)
    for cand_port in dict.fromkeys([saved_port, args.port]):
        if _is_kryptotracker_alive(cand_port):
            _notify_already_running(cand_port)
            sys.exit(0)

    single_mutex = None
    kernel32 = None
    if sys.platform.startswith("win"):
        try:
            import ctypes

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            single_mutex = kernel32.CreateMutexW(None, False, "Global\\Kryptotracker_SingleInstance_Mutex")
            if kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
                time.sleep(0.4)
                for cand_port in dict.fromkeys([_read_saved_port(fallback=args.port), args.port]):
                    if _is_kryptotracker_alive(cand_port):
                        _notify_already_running(cand_port)
                        sys.exit(0)
                logger.warning("SingleInstance-Mutex existierte ohne aktiven Server; starte neu.")
        except Exception:
            pass

    port = find_available_port(args.port, args.host)
    set_active_port(port)
    _save_port(port)
    lan_ip = get_lan_ip()
    mode_label = (
        "Headless System-Tray & LAN Server"
        if args.headless
        else "Natives Desktop-Fenster (WebView2)"
        if args.window
        else "System-Tray & Browser (Always-On)"
    )
    print_banner(lan_ip, port, mode_label=mode_label)

    server_holder: dict = {}
    server_thread = threading.Thread(
        target=run_web_server, args=(args.host, port, server_holder), daemon=True
    )
    server_thread.start()

    for _ in range(40):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                break
        except OSError:
            time.sleep(0.2)

    app_url = f"http://127.0.0.1:{port}"
    icon_path = _find_icon_path()

    def _shutdown() -> None:
        nonlocal single_mutex
        if server_holder.get("server"):
            server_holder["server"].should_exit = True
        if single_mutex and kernel32 is not None:
            handle = single_mutex
            single_mutex = None
            try:
                kernel32.CloseHandle(handle)
            except Exception:
                pass

    def _refresh_prices() -> None:
        try:
            import urllib.request

            req = urllib.request.Request(
                f"{app_url}/api/prices/refresh",
                data=b"{}",
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            urllib.request.urlopen(req, timeout=15)
            logger.info("Kursaktualisierung über System-Tray abgeschlossen.")
        except Exception as exc:
            logger.warning("Kursaktualisierung über System-Tray fehlgeschlagen: %s", exc)

    # Optional: natives Desktop-Fenster nur bei explizitem --window
    if args.window and not args.headless and not args.browser:
        try:
            import webview

            window = webview.create_window(
                title=f"Kryptotracker v{APP_VERSION} - Krypto, Kurse & Steuer",
                url=app_url,
                width=1360,
                height=880,
                min_size=(380, 620),
                background_color="#f8fafc",
                text_select=True,
            )

            def _restore_webview():
                try:
                    form = window.native
                    if form:
                        import clr  # type: ignore

                        clr.AddReference("System.Windows.Forms")
                        from System import Action  # type: ignore
                        from System.Windows.Forms import FormWindowState  # type: ignore

                        def _do():
                            form.WindowState = FormWindowState.Normal
                            form.ShowInTaskbar = True
                            form.Show()
                            form.BringToFront()
                            form.Activate()

                        form.Invoke(Action(_do))
                except Exception:
                    pass

            set_restore_window_callback(_restore_webview)
            webview.start(icon=icon_path)
            _shutdown()
            sys.exit(0)
        except Exception as e:
            logger.warning(f"Natives Fenster nicht gestartet ({e}). Wechsle zu System-Tray & Browser...")

    # Standard (wie Feedbackhub): Im Windows System-Tray laufen & Browser öffnen (sofern nicht --headless)
    if not args.headless:
        webbrowser.open(app_url)

    try:
        if sys.platform.startswith("win"):
            tray_exited = _run_win32_tray(
                local_url=app_url,
                get_lan_url_fn=lambda: f"http://{get_lan_ip()}:{port}",
                icon_path=icon_path,
                on_refresh_prices=_refresh_prices,
                on_shutdown=_shutdown,
            )
            if not tray_exited:
                while server_thread.is_alive():
                    time.sleep(1.0)
        else:
            while server_thread.is_alive():
                time.sleep(1.0)
    except KeyboardInterrupt:
        logger.info("Beende Kryptotracker...")
    finally:
        _shutdown()

    sys.exit(0)


if __name__ == "__main__":
    main()
