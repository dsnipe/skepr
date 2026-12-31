"""lib/dictation-words.txt: the developer words a recogniser is told to expect (docs/dictation-words.md)."""
import home_guard  # noqa: F401  (first: a throwaway HOME, never the person's)
import os
import re
import unittest

PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib", "dictation-words.txt")


def entries():
    out = []
    with open(PATH, encoding="utf-8") as f:
        for number, line in enumerate(f, 1):
            line = line.split("#", 1)[0].strip()
            if line:
                written, sep, spoken = line.partition("=")
                out.append((number, written.strip(), [s.strip() for s in spoken.split(",")] if sep else []))
    return out


def fold(word):
    return word.casefold().replace("ё", "е")


class DictationWords(unittest.TestCase):
    def test_size(self):
        # under 150 the list is not worth having; docs/dictation-words.md says how long it may get with names added
        self.assertGreaterEqual(len(entries()), 150)
        self.assertLessEqual(len(entries()), 300)

    def test_written_words(self):
        seen = {}
        for number, written, _ in entries():
            self.assertRegex(written, r"^[A-Za-z0-9][A-Za-z0-9 -]*$", "line %d" % number)
            self.assertNotIn(written.casefold(), seen, "line %d repeats line %s" % (number, seen.get(written.casefold())))
            seen[written.casefold()] = number

    def test_spoken_forms(self):
        seen = {}
        for number, written, spoken in entries():
            for form in spoken:
                self.assertTrue(re.fullmatch(r"[а-яё]+( [а-яё]+)*", form), "line %d: %r" % (number, form))
                self.assertIn(seen.setdefault(fold(form), written), (written,), "line %d: %r is taken" % (number, form))

    def test_no_everyday_russian_word_is_replaced(self):
        # the spoken forms are swapped for English in the finished text, so these would rewrite ordinary speech
        everyday = {
            "агент", "андроид", "ветка", "дан", "интеграционный тест", "клиент", "клауд", "контейнер", "краш", "крон",
            "логирование", "мастер", "модель", "порт", "релиз", "сервер", "сервис", "сквош", "тест", "техдолг", "тост",
            "флаг", "чек",
        }
        for number, _, spoken in entries():
            self.assertFalse(everyday & {fold(f) for f in spoken}, "line %d" % number)


if __name__ == "__main__":
    unittest.main()
