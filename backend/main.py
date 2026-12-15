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


def print_banner(lan_ip: str, port: int, headless: bool = False) -> None:
    banner = f"""
========================================================================
   Kryptotracker v{APP_VERSION} - Lokaler Steuer-, Kurs- & Sparplan-Server
========================================================================
 [*] Desktop Interface:   http://127.0.0.1:{port}
 [*] Lokaler Hostname:    http://localhost:{port}
 [*] Lokales Netz (LAN):  http://{lan_ip}:{port}
 [*] mDNS Hostname:       http://kryptotracker.local:{port}
 [*] Betriebsmodus:       {"Headless / LAN Web Server" if headless else "Natives Windows-Fenster (WebView2)"}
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


def start_headless_tray(app_url: str, icon_path: str | None, server_holder: dict) -> None:
    try:
        import clr

        clr.AddReference("System.Windows.Forms")
        clr.AddReference("System.Drawing")
        from System.Drawing import Font, FontStyle, Icon, SystemIcons
        from System.Windows.Forms import (
            Application,
            ContextMenuStrip,
            MouseButtons,
            NotifyIcon,
            ToolStripMenuItem,
            ToolStripSeparator,
            ToolTipIcon,
        )

        tray = NotifyIcon()
        try:
            tray.Icon = Icon(icon_path) if (icon_path and os.path.exists(icon_path)) else SystemIcons.Application
        except Exception:
            tray.Icon = SystemIcons.Application

        tray.Text = f"Kryptotracker v{APP_VERSION} (LAN-Server aktiv)"

        menu = ContextMenuStrip()
        item_open = ToolStripMenuItem("Kryptotracker im Browser öffnen")
        item_open.Font = Font(item_open.Font, FontStyle.Bold)
        item_open.Click += lambda s, e: webbrowser.open(app_url)

        sep1 = ToolStripSeparator()
        item_status = ToolStripMenuItem("LAN-Server & Kurstracker: Aktiv")
        item_status.Enabled = False
        sep2 = ToolStripSeparator()

        def on_exit(s, e):
            try:
                tray.Visible = False
                tray.Dispose()
            except Exception:
                pass
            if server_holder.get("server"):
                server_holder["server"].should_exit = True
            try:
                Application.Exit()
            except Exception:
                pass
            os._exit(0)

        item_exit = ToolStripMenuItem("Beenden")
        item_exit.Click += on_exit

        menu.Items.Add(item_open)
        menu.Items.Add(sep1)
        menu.Items.Add(item_status)
        menu.Items.Add(sep2)
        menu.Items.Add(item_exit)

        tray.ContextMenuStrip = menu
        tray.DoubleClick += lambda s, e: webbrowser.open(app_url)
        tray.MouseClick += lambda s, e: webbrowser.open(app_url) if e.Button == MouseButtons.Left else None
        tray.Visible = True

        try:
            tray.ShowBalloonTip(
                3000,
                "Kryptotracker Hintergrunddienst",
                "Kryptotracker läuft im System-Tray (LAN-Server & Sparplan-Scheduler aktiv).",
                ToolTipIcon.Info,
            )
        except Exception:
            pass

        Application.Run()
    except Exception as ex:
        logger.warning(f"Headless System-Tray nicht verfügbar ({ex}). Läuft ohne Tray.")
        try:
            while True:
                time.sleep(1)
        except (KeyboardInterrupt, SystemExit):
            if server_holder.get("server"):
                server_holder["server"].should_exit = True
            sys.exit(0)


def main() -> None:
    multiprocessing.freeze_support()
    parser = argparse.ArgumentParser(description=f"Kryptotracker v{APP_VERSION} - Windows App & LAN Server")
    parser.add_argument("--host", default="0.0.0.0", help="Binding host (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=21430, help="Port (default: 21430)")
    parser.add_argument("--headless", action="store_true", help="Run as tray background LAN server")
    parser.add_argument("--browser", action="store_true", help="Open default browser instead of native window")
    args = parser.parse_args()

    if sys.platform.startswith("win"):
        try:
            import ctypes

            kernel32 = ctypes.windll.kernel32
            kernel32.CreateMutexW(None, False, "Global\\Kryptotracker_SingleInstance_Mutex")
            if kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
                if not args.headless:
                    try:
                        import urllib.request

                        urllib.request.urlopen(f"http://127.0.0.1:{args.port}/api/restore-window", timeout=2)
                    except Exception:
                        webbrowser.open(f"http://127.0.0.1:{args.port}")
                sys.exit(0)
        except Exception:
            pass

    port = find_available_port(args.port, args.host)
    set_active_port(port)
    lan_ip = get_lan_ip()
    print_banner(lan_ip, port, headless=args.headless)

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

    if args.headless:
        if sys.platform.startswith("win"):
            start_headless_tray(app_url, icon_path, server_holder)
        else:
            while True:
                time.sleep(1)

    if not args.browser:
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

            tray_holder: dict = {"tray": None}

            def setup_tray():
                if not sys.platform.startswith("win"):
                    return
                try:
                    window.events.shown.wait(5)
                    form = window.native
                    if not form:
                        return
                    import clr

                    clr.AddReference("System.Windows.Forms")
                    clr.AddReference("System.Drawing")
                    from System import Action
                    from System.Drawing import Font, FontStyle, Icon, SystemIcons
                    from System.Reflection import BindingFlags
                    from System.Windows.Forms import (
                        ContextMenuStrip,
                        Cursor,
                        FormWindowState,
                        MouseButtons,
                        NotifyIcon,
                        ToolStripMenuItem,
                        ToolStripSeparator,
                        ToolTipIcon,
                    )

                    state = {"is_exiting": False}

                    def init_tray():
                        tray = NotifyIcon()
                        tray_holder["tray"] = tray
                        try:
                            if form.Icon:
                                tray.Icon = form.Icon
                        except Exception:
                            pass
                        if not tray.Icon and icon_path and os.path.exists(icon_path):
                            try:
                                tray.Icon = Icon(icon_path)
                            except Exception:
                                pass
                        if not tray.Icon:
                            tray.Icon = SystemIcons.Application

                        tray.Text = f"Kryptotracker v{APP_VERSION} (Aktiv)"
                        menu = ContextMenuStrip()
                        item_open = ToolStripMenuItem("Kryptotracker öffnen")
                        item_open.Font = Font(item_open.Font, FontStyle.Bold)
                        item_browser = ToolStripMenuItem("Im Web-Browser öffnen")
                        sep1 = ToolStripSeparator()
                        item_status = ToolStripMenuItem(f"LAN: http://{lan_ip}:{port}")
                        item_status.Enabled = False
                        sep2 = ToolStripSeparator()
                        item_exit = ToolStripMenuItem("Beenden")

                        show_ctx = clr.GetClrType(NotifyIcon).GetMethod(
                            "ShowContextMenu", BindingFlags.Instance | BindingFlags.NonPublic
                        )

                        def do_restore(sender=None, e=None):
                            try:
                                form.WindowState = FormWindowState.Normal
                                form.ShowInTaskbar = True
                                form.Show()
                                form.BringToFront()
                                form.Activate()
                            except Exception:
                                pass

                        def on_exit(sender=None, e=None):
                            state["is_exiting"] = True
                            try:
                                tray.Visible = False
                                tray.Dispose()
                            except Exception:
                                pass
                            if server_holder.get("server"):
                                server_holder["server"].should_exit = True
                            try:
                                form.Close()
                            except Exception:
                                pass
                            os._exit(0)

                        def on_click(sender, e):
                            if e.Button == MouseButtons.Left:
                                if form.Visible and form.WindowState != FormWindowState.Minimized:
                                    form.WindowState = FormWindowState.Minimized
                                    form.ShowInTaskbar = False
                                    form.Hide()
                                else:
                                    do_restore()
                            elif e.Button == MouseButtons.Right:
                                try:
                                    if show_ctx:
                                        show_ctx.Invoke(tray, None)
                                    else:
                                        menu.Show(Cursor.Position)
                                except Exception:
                                    pass

                        item_open.Click += do_restore
                        item_browser.Click += lambda s, e: webbrowser.open(app_url)
                        item_exit.Click += on_exit
                        tray.MouseClick += on_click
                        tray.DoubleClick += do_restore
                        tray.BalloonTipClicked += do_restore

                        menu.Items.Add(item_open)
                        menu.Items.Add(item_browser)
                        menu.Items.Add(sep1)
                        menu.Items.Add(item_status)
                        menu.Items.Add(sep2)
                        menu.Items.Add(item_exit)
                        tray.ContextMenuStrip = menu
                        tray.Visible = True

                        def on_closing(sender, e):
                            if not state["is_exiting"]:
                                e.Cancel = True
                                form.WindowState = FormWindowState.Minimized
                                form.ShowInTaskbar = False
                                form.Hide()
                                if tray.Visible:
                                    tray.ShowBalloonTip(
                                        2500,
                                        "Kryptotracker im Infobereich",
                                        "LAN-Server & Live-Kurse laufen im Hintergrund weiter.",
                                        ToolTipIcon.Info,
                                    )

                        form.FormClosing += on_closing
                        set_restore_window_callback(lambda: form.Invoke(Action(do_restore)))

                    form.Invoke(Action(init_tray))
                except Exception as ex:
                    logger.warning(f"System-Tray nicht aktiviert: {ex}")

            webview.start(setup_tray, icon=icon_path)
            if server_holder.get("server"):
                server_holder["server"].should_exit = True
            sys.exit(0)
        except Exception as e:
            logger.warning(f"Natives Fenster nicht gestartet ({e}). Öffne Browser...")

    webbrowser.open(app_url)
    try:
        while True:
            time.sleep(1)
    except (KeyboardInterrupt, SystemExit):
        if server_holder.get("server"):
            server_holder["server"].should_exit = True
        sys.exit(0)


if __name__ == "__main__":
    main()
