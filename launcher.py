"""Finder launcher for the local workbench."""

import errno
import http.client
import json
import secrets
import subprocess
from contextlib import closing

import server


def running_workbench(port):
    try:
        with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=2)) as conn:
            conn.request("GET", "/api/me")
            response = conn.getresponse()
            if response.status != 200:
                return False
            data = json.loads(response.read(4096))
            return (
                isinstance(data, dict)
                and {"admin", "model", "provider", "ai_ready"} <= data.keys()
            )
    except (OSError, ValueError, http.client.HTTPException):
        return False


def open_browser(port):
    url = f"http://127.0.0.1:{port}/"
    print(f"工作台地址  {url}", flush=True)
    try:
        subprocess.run(["/usr/bin/open", url], check=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        print("无法自动打开浏览器，请复制上方地址到浏览器。", flush=True)


def main():
    try:
        http = server.ThreadingHTTPServer(("127.0.0.1", server.PORT), server.Handler)
    except OSError as error:
        if error.errno != errno.EADDRINUSE:
            raise
        if not running_workbench(server.PORT):
            raise SystemExit(f"端口 {server.PORT} 已被其他程序占用，请先确认该程序。")
        print("工作台已经在运行。请使用首次启动窗口中的密码。")
        open_browser(server.PORT)
        return

    with http:
        server.init()
        if not server.ADMIN_PASSWORD:
            server.ADMIN_PASSWORD = secrets.token_urlsafe(10)
            print("本次管理员密码  " + server.ADMIN_PASSWORD)
        print("使用期间请保留此窗口。结束时按 Control + C。")
        open_browser(http.server_port)
        try:
            http.serve_forever()
        except KeyboardInterrupt:
            print("工作台已停止。")


if __name__ == "__main__":
    main()
