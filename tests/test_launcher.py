import io
import json
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import launcher
import server


class LauncherTests(unittest.TestCase):
    def test_repeat_preserves_first_password(self):
        original = server.ThreadingHTTPServer.serve_forever
        output = io.StringIO()

        def verify(service):
            thread = threading.Thread(target=original, args=(service,))
            thread.start()
            try:
                with patch.object(server, "PORT", service.server_port):
                    password = server.ADMIN_PASSWORD
                    launcher.main()
                    self.assertEqual(browser.call_count, 2)
                    self.assertEqual(output.getvalue().count("本次管理员密码"), 1)
                    conn = HTTPConnection("127.0.0.1", service.server_port, timeout=3)
                    try:
                        conn.request(
                            "POST", "/api/login", json.dumps({"password": password})
                        )
                        self.assertEqual(conn.getresponse().status, 200)
                    finally:
                        conn.close()
            finally:
                service.shutdown()
                thread.join()

        with tempfile.TemporaryDirectory() as temp, redirect_stdout(output):
            with patch.object(server, "DB", Path(temp) / "trial.sqlite3"), patch.object(
                server, "PORT", 0
            ), patch.object(server, "ADMIN_PASSWORD", ""):
                with patch.object(launcher, "open_browser") as browser, patch.object(
                    server.ThreadingHTTPServer, "serve_forever", verify
                ):
                    launcher.main()
