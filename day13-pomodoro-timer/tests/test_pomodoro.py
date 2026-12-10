import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pomodoro import cli, core  # noqa: E402


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def now(self):
        return self.t

    def sleep(self, s):
        self.t += s


class ScheduleTests(unittest.TestCase):
    def test_default_schedule(self):
        ph = core.build_schedule(25, 5, 15, 4, 4)
        self.assertEqual([p.kind for p in ph], ["work", "short", "work", "short", "work", "short", "work"])
        self.assertEqual(ph[0].seconds, 1500)

    def test_long_break_and_no_trailing_break(self):
        ph = core.build_schedule(1, 1, 2, 3, 2)
        self.assertEqual([p.kind for p in ph], ["work", "short", "work", "long", "work"])
        self.assertEqual(ph[3].seconds, 120)

    def test_invalid(self):
        with self.assertRaises(ValueError):
            core.build_schedule(0, 5, 15, 4, 4)
        with self.assertRaises(ValueError):
            core.build_schedule(25, 5, 15, 0, 4)

    def test_format(self):
        self.assertEqual(core.fmt_clock(65), "01:05")
        self.assertEqual(core.fmt_clock(0.2), "00:01")
        self.assertEqual(core.fmt_clock(3661), "1:01:01")
        self.assertEqual(core.fmt_duration(3900), "1h 05m")
        self.assertEqual(core.progress_bar(0.5, 10), ("█" * 5, "░" * 5))
        self.assertEqual(core.progress_bar(9, 4), ("████", ""))


class CountdownTests(unittest.TestCase):
    def test_piped_countdown_finishes(self):
        clk, out = FakeClock(), io.StringIO()
        args = cli.build_parser().parse_args([])
        r = cli.countdown(core.Phase("work", 65, 1), 4, args, cli.Style(False), out, clk.now, clk.sleep)
        self.assertEqual(r, "done")
        self.assertIn("finished", out.getvalue())
        self.assertGreaterEqual(clk.t, 65)


class CliTests(unittest.TestCase):
    def test_arg_validation(self):
        with self.assertRaises(SystemExit):
            cli.build_parser().parse_args(["-w", "-3"])
        with self.assertRaises(SystemExit):
            cli.build_parser().parse_args(["-n", "1.5"])
        with self.assertRaises(SystemExit):
            cli.build_parser().parse_args(["-w", "abc"])


if __name__ == "__main__":
    unittest.main()
