import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("progress_build", Path(__file__).with_name("build.py"))
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class EvidenceWarningsTest(unittest.TestCase):
    def test_reports_each_missing_check_even_with_a_present_result(self) -> None:
        for result in ("ok", "FAIL"):
            with self.subTest(result=result), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                stories = root / "user-stories"
                here = stories / "voortgang"
                here.mkdir(parents=True)
                (stories / "001-example.md").write_text("# 001: Example\n### AC-1: Contract\n")
                (here / "register.json").write_text(json.dumps({
                    "stories": {"001": {"acs": {"AC-1": {
                        "status": "ja", "bewijs": "test:present; missing-one; missing-two",
                    }}}}, "prd": {}, "labels": {},
                }))
                (here / "template.html").write_text("__DATA__")
                log = root / "e2e.log"
                log.write_text(f"{result}  present\n")
                output = root / "output.html"
                stdout = io.StringIO()
                with patch.object(build, "ROOT", str(root)), patch.object(build, "HERE", str(here)), \
                        patch.object(build, "load_board", return_value=[]), \
                        patch.object(build, "load_prd", return_value=[]), \
                        patch.object(build, "sh", return_value="fixture"), \
                        patch("sys.argv", ["build.py", "--e2e-log", str(log), "--out", str(output)]), \
                        contextlib.redirect_stdout(stdout):
                    build.main()
                warnings = [line for line in stdout.getvalue().splitlines() if line.startswith("warning:")]
                self.assertEqual(len(warnings), 2)
                self.assertIn("001 AC-1", warnings[0])
                self.assertIn("missing-one", warnings[0])
                self.assertIn("missing-two", warnings[1])
                if result == "FAIL":
                    criterion = json.loads(output.read_text())["items"][0]["acs"][0]
                    self.assertEqual(criterion["werkt"], "nee")


if __name__ == "__main__":
    unittest.main()
