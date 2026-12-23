import ast
import importlib.util
import os
import re
import unittest

from projects.support import fixtures

PY_FILES = [os.path.join(dp, f) for dp, _d, fs in os.walk(os.path.join(fixtures.MOD, "lib")) for f in fs if f.endswith(".py")]
PY_FILES.append(os.path.join(fixtures.MOD, "bin", "hp"))


def is_stdlib(top):
    """sys.stdlib_module_names needs Python 3.10; this works on 3.9 too."""
    spec = importlib.util.find_spec(top)
    if spec is None or spec.origin in ("built-in", "frozen"):
        return spec is not None
    path = os.path.realpath(spec.origin)
    return path.startswith(os.path.dirname(os.path.realpath(os.__file__))) and "-packages" not in path


class SourceScanTests(unittest.TestCase):
    def test_gen05_only_standard_library_imports(self):
        for path in PY_FILES:
            with open(path, encoding="utf-8") as f:
                tree = ast.parse(f.read())
            for node in ast.walk(tree):
                names = [a.name for a in node.names] if isinstance(node, ast.Import) else (
                    [node.module] if isinstance(node, ast.ImportFrom) and node.level == 0 else [])
                for name in names:
                    top = name.split(".")[0]
                    with self.subTest(path=os.path.basename(path), module=name):
                        # the one sibling that is not stdlib: Shepherdr's herdr_task.directory, imported lazily by the adapter (GEN-5)
                        self.assertTrue(top == "hp" or is_stdlib(top) or (top == "herdr_task" and os.path.basename(path) == "adapter.py"), name)

    def test_ng01_no_task_result_commands_in_the_sources(self):
        pattern = re.compile(r"herdr-task\W+(accept|merge|done|fix|reopen)\b")
        for path in PY_FILES:
            with open(path, encoding="utf-8") as f:
                self.assertIsNone(pattern.search(f.read()), path)

    def test_gen01_our_texts_never_use_the_shepherdr_word_for_our_role(self):
        # Allowed: the label key prefix `herdr.coordinator` and the label value "coordinator" that Shepherdr writes.
        allowed = re.compile(r'herdr\.coordinator|"coordinator"')
        for path in PY_FILES:
            with open(path, encoding="utf-8") as f:
                self.assertNotIn("coordinator", allowed.sub("", f.read()).lower(), path)

    def test_no_cyrillic_anywhere_in_code_and_docs(self):
        cyr = re.compile("[%s-%s]" % (chr(0x400), chr(0x4FF)))
        for root in (os.path.join(fixtures.MOD, "lib"), os.path.join(fixtures.MOD, "bin"), fixtures.TESTS, fixtures.DOCS):
            self.assertTrue(os.path.isdir(root), root)                       # a walk over a missing folder would pass in silence
            for dp, _d, fs in os.walk(root):
                for name in fs:
                    if name.endswith((".py", ".md", ".json", ".txt")) or name == "hp":
                        with open(os.path.join(dp, name), encoding="utf-8") as f:
                            self.assertIsNone(cyr.search(f.read()), os.path.join(dp, name))


if __name__ == "__main__":
    unittest.main()
