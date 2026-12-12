import unittest

from lanchat.client import ChatClient
from lanchat.protocol import ProtocolError, decode, encode, validate_nick, validate_text
from lanchat.server import ChatServer


def wait(c, kind, timeout=3):
    while True:
        ev = c.events.get(timeout=timeout)
        if ev["type"] == kind:
            return ev


class ProtocolTests(unittest.TestCase):
    def test_roundtrip(self):
        self.assertEqual(decode(encode({"type": "msg", "text": "héllo"})), {"type": "msg", "text": "héllo"})

    def test_bad_input(self):
        for bad in (b"nope", b"[1]", b'{"x":1}', b"\xff"):
            with self.assertRaises(ProtocolError):
                decode(bad)

    def test_validation(self):
        self.assertEqual(validate_nick(" bob "), "bob")
        for n in ("a", "x" * 21, "bad name", None):
            with self.assertRaises(ProtocolError):
                validate_nick(n)
        with self.assertRaises(ProtocolError):
            validate_text("   ")
        with self.assertRaises(ProtocolError):
            validate_text("x" * 1001)


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.srv = ChatServer("127.0.0.1", 0, log=lambda m: None)
        self.srv.start()
        self.clients = []

    def tearDown(self):
        for c in self.clients:
            c.close()
        self.srv.stop()

    def conn(self, nick):
        c = ChatClient()
        c.connect("127.0.0.1", self.srv.port, nick)
        self.clients.append(c)
        return c

    def test_broadcast_and_presence(self):
        a, b = self.conn("alice"), self.conn("bob")
        self.assertEqual(wait(a, "join")["nick"], "alice")
        self.assertEqual(wait(a, "join")["users"], ["alice", "bob"])
        self.assertTrue(b.send("hi all"))
        self.assertEqual(wait(a, "msg")["text"], "hi all")
        self.assertEqual(wait(b, "msg")["nick"], "bob")
        b.close()
        self.assertEqual(wait(a, "leave")["users"], ["alice"])

    def test_duplicate_nick_rejected(self):
        self.conn("alice")
        with self.assertRaises(ConnectionError) as ctx:
            self.conn("ALICE")
        self.assertIn("taken", str(ctx.exception))

    def test_invalid_nick_and_unreachable(self):
        with self.assertRaises(ConnectionError):
            self.conn("x")
        with self.assertRaises(ConnectionError):
            ChatClient().connect("127.0.0.1", 1, "alice", timeout=1)

    def test_empty_message_error(self):
        a = self.conn("alice")
        a.sock.sendall(encode({"type": "msg", "text": " "}))
        self.assertIn("Empty", wait(a, "error")["text"])


if __name__ == "__main__":
    unittest.main()
