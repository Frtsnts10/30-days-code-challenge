import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from filedrop.cli import parse_size  # noqa: E402
from filedrop.server import DropServer  # noqa: E402
from filedrop.storage import Storage, StorageError, sanitize  # noqa: E402


class SanitizeTests(unittest.TestCase):
    def test_traversal_and_bad_chars(self):
        self.assertEqual(sanitize("../../etc/passwd"), "passwd")
        self.assertEqual(sanitize("C:\\x\\a?b.txt"), "a_b.txt")
        self.assertEqual(sanitize("..hidden"), "hidden")

    def test_empty_rejected(self):
        for bad in ("", "..", "   ", "/"):
            with self.assertRaises(StorageError):
                sanitize(bad)

    def test_parse_size(self):
        self.assertEqual(parse_size("2g"), 2 * 1024**3)
        self.assertEqual(parse_size("500MB"), 500 * 1024**2)
        with self.assertRaises(Exception):
            parse_size("abc")


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.srv = DropServer(("127.0.0.1", 0), Storage(self.tmp.name, 1000))
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def req(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(method, path, body=body, headers=headers or {})
        r = c.getresponse()
        data = r.read()
        c.close()
        return r, data

    def upload(self, name, data):
        return self.req("POST", "/api/upload", data, {"X-Filename": quote(name)})

    def test_roundtrip(self):
        r, d = self.upload("héllo wörld.txt", b"hi there")
        self.assertEqual((r.status, json.loads(d)["name"]), (201, "héllo wörld.txt"))
        files = json.loads(self.req("GET", "/api/files")[1])["files"]
        self.assertEqual([f["size"] for f in files], [8])
        r, d = self.req("GET", "/files/" + quote("héllo wörld.txt"))
        self.assertEqual((r.status, d), (200, b"hi there"))
        self.assertIn("attachment", r.getheader("Content-Disposition"))
        self.assertEqual(self.req("DELETE", "/api/files/" + quote("héllo wörld.txt"))[0].status, 200)
        self.assertEqual(self.req("GET", "/files/" + quote("héllo wörld.txt"))[0].status, 404)

    def test_duplicate_names_get_suffix(self):
        self.upload("a.txt", b"1")
        r, d = self.upload("a.txt", b"2")
        self.assertEqual(json.loads(d)["name"], "a (2).txt")

    def test_too_large(self):
        r, d = self.upload("big.bin", b"x" * 1001)
        self.assertEqual(r.status, 413)
        self.assertIn("too large", json.loads(d)["error"])

    def test_missing_filename(self):
        r, _ = self.req("POST", "/api/upload", b"x", {})
        self.assertEqual(r.status, 400)

    def test_traversal_download(self):
        for p in ("/files/..%2F..%2Fetc%2Fpasswd", "/files/%2e%2e", "/files/x.part"):
            self.assertEqual(self.req("GET", p)[0].status, 404)

    def test_index_and_404(self):
        r, d = self.req("GET", "/")
        self.assertEqual(r.status, 200)
        self.assertIn(b"File Drop", d)
        self.assertEqual(self.req("GET", "/nope")[0].status, 404)

    def test_interrupted_upload_leaves_no_files(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.putrequest("POST", "/api/upload")
        c.putheader("X-Filename", "cut.bin")
        c.putheader("Content-Length", "500")
        c.endheaders()
        c.send(b"abc")
        c.sock.shutdown(1)
        c.getresponse().read()
        c.close()
        self.assertEqual(os.listdir(self.tmp.name), [])


if __name__ == "__main__":
    unittest.main()
