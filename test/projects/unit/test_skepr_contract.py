"""What hp relies on in Skepr's herdr_task, read from the same tree.

DOC-ASSISTANTS and DOC-TAG were live doctor checks that guarded against an upstream change of herdr_task while hp lived in another
repository (RISK-1, RISK-3, INS-26, T-INS-18). Now the code is in one tree: a change that breaks one of them fails here, in the fork's own
checks, and the doctor no longer needs to ask at the person's machine.
"""
import os
import re
import sys
import unittest

from projects.support import fixtures

TASKS_BIN = os.path.join(fixtures.CHECKOUT, "mods", "tasks", "bin")
MACHINES = os.path.join(TASKS_BIN, "herdr_task", "machines.py")
ASSISTANT_FIELDS = ("target", "machine", "address", "space", "space_name", "folder")          # what hp reads of an Assistants row (hp/adapter.py)
TAG_ATTRIBUTES = ("from", "machine", "space", "can-reply")                                      # what the receive filter reads of the tag (hp/receive.py)


def source(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


class Assistants(unittest.TestCase):
    """DOC-ASSISTANTS: `herdr-task assistants --json` rows (herdr_task.directory.rows) carry the fields hp uses."""

    def test_doc_assistants_a_row_carries_every_field_hp_reads(self):                                # T-INS-18
        sys.path.insert(0, TASKS_BIN)
        self.addCleanup(sys.path.remove, TASKS_BIN)
        from herdr_task import directory
        graph = {"core": {"id": "c1", "name": "here"}, "links": [],
                 "assistants": [{"address": "t3", "space": "sp1", "space_name": "Site", "folder": "/work/site", "template": "assistant", "name": "a"}]}
        rows = directory.rows(graph)
        self.assertEqual(len(rows), 1)
        self.assertEqual([f for f in ASSISTANT_FIELDS if f not in rows[0]], [])
        self.assertEqual((rows[0]["target"], rows[0]["machine"], rows[0]["address"]), ("t3", "here", "t3"))

    def test_doc_assistants_the_probe_writes_the_fields_the_rows_are_built_from(self):
        text = source(MACHINES)
        found = re.search(r'me\["assistants"\]\.append\(\{(.*?)\}\)', text, re.S)
        self.assertTrue(found, "machines.py no longer builds me['assistants'] rows the way hp expects")
        keys = set(re.findall(r'"(\w+)":', found.group(1)))
        self.assertEqual([k for k in ("address", "space", "space_name", "folder") if k not in keys], [])


class Tag(unittest.TestCase):
    """DOC-TAG: the <herdr-assistant> tag has the attributes the receive filter reads."""

    def test_doc_tag_its_four_attributes_are_what_both_senders_write(self):                       # T-INS-18
        for text in (source(MACHINES), source(os.path.join(TASKS_BIN, "herdr_task", "tell.py"))):
            self.assertEqual([a for a in TAG_ATTRIBUTES if not re.search(r"[\"']%s[\"']" % re.escape(a), text)], [])

    def test_doc_tag_hp_parses_a_tag_as_it_is_written(self):
        """tell.tag() writes them all, tell-assistant's too; what it says besides is no trouble."""
        sys.path.insert(0, TASKS_BIN)
        self.addCleanup(sys.path.remove, TASKS_BIN)
        from herdr_task import tell
        from hp import receive
        tag = receive.parse_tag(tell.tag({"from": "vm-demo/t3", "machine": "vm-demo", "space": "Site", "can-reply": "yes", "who": 'the "A" <b>',
                                          "pass-on": "herdr-task tell --pass 1"}, "hello"))
        self.assertTrue(tag.complete)
        self.assertFalse(tag.repeated)
        self.assertEqual({k: tag.attrs[k] for k in TAG_ATTRIBUTES}, {"from": "vm-demo/t3", "machine": "vm-demo", "space": "Site", "can-reply": "yes"})


if __name__ == "__main__":
    unittest.main()
