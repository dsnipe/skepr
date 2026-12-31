//! The spoken-to-written table and the list's own casing, applied to what was recognised (docs/dictation-words.md).
//! Whole words only; a word character is a letter, a digit, "_" or "-".

use std::collections::{HashMap, HashSet};

/// How many phrases the recogniser is given at most (docs/dictation-words.md, "How long it may get").
pub const CAP: usize = 600;

/// Lower case, "ё" as "е", one character for one, so that places in the folded text are places in the text.
fn fold(c: char) -> char {
    match c.to_lowercase().next().unwrap_or(c) {
        'ё' => 'е',
        l => l,
    }
}

fn folded(s: &str) -> String {
    s.chars().map(fold).collect()
}

fn spaced(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The phrases as given, without repeats (in any casing), at most [`CAP`].
pub fn phrases(text: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    text.lines().map(spaced).filter(|l| !l.is_empty() && seen.insert(folded(l))).take(CAP).collect()
}

/// "written = spoken, spoken" lines (lib/dictation-words.txt; "#" starts a comment) as spoken -> written.
pub fn table(text: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for line in text.lines() {
        let line = line.split('#').next().unwrap_or("");
        if let Some((written, spoken)) = line.split_once('=') {
            for s in spoken.split(',') {
                let key = folded(&spaced(s));
                if !key.is_empty() {
                    out.insert(key, written.trim().to_string());
                }
            }
        }
    }
    out
}

/// The written form of every line of the list, with or without spoken forms.
pub fn written(text: &str) -> Vec<String> {
    text.lines()
        .map(|l| spaced(l.split('#').next().unwrap_or("").split('=').next().unwrap_or("")))
        .filter(|w| !w.is_empty())
        .collect()
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '-'
}

/// Replaces each whole-word occurrence of a key of `map` (folded; any space between its words), the longest key first.
/// `put(found, written, before)` says what goes in.
fn replace(text: &str, map: &HashMap<String, String>, put: impl Fn(&str, &str, &str) -> String) -> String {
    if map.is_empty() {
        return text.to_string();
    }
    let chars: Vec<char> = text.chars().collect();
    let low: Vec<char> = chars.iter().map(|&c| fold(c)).collect();
    let mut keys: Vec<(Vec<Vec<char>>, &String)> =
        map.iter().map(|(k, w)| (k.split(' ').map(|p| p.chars().collect()).collect(), w)).collect();
    keys.sort_by_key(|(k, _)| std::cmp::Reverse(k.iter().map(|p| p.len() + 1).sum::<usize>()));
    // where the key ends when it starts at `at`
    let ends = |key: &[Vec<char>], at: usize| {
        let mut i = at;
        for (n, part) in key.iter().enumerate() {
            if n > 0 {
                let from = i;
                while i < low.len() && low[i].is_whitespace() {
                    i += 1;
                }
                if i == from {
                    return None;
                }
            }
            if !low[i..].starts_with(part) {
                return None;
            }
            i += part.len();
        }
        (i == low.len() || !is_word(low[i])).then_some(i)
    };
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let hit = (i == 0 || !is_word(low[i - 1]))
            .then(|| keys.iter().find_map(|(k, w)| ends(k, i).map(|e| (e, *w))))
            .flatten();
        match hit {
            Some((end, written)) => {
                let found: String = chars[i..end].iter().collect();
                let next = put(&found, written, &out);
                out.push_str(&next);
                i = end;
            }
            None => {
                out.push(chars[i]);
                i += 1;
            }
        }
    }
    out
}

fn capitalised(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}

/// Spoken forms replaced by the written ones; a capital at the start stays.
fn rewrite(text: &str, table: &HashMap<String, String>) -> String {
    replace(text, table, |found, written, _| {
        if found.starts_with(char::is_uppercase) { capitalised(written) } else { written.to_string() }
    })
}

/// The list's own casing back: a recogniser told to expect "pull request" also writes "Pull Request" in the middle of a
/// sentence. A capital at the start of a sentence stays.
fn recase(text: &str, written: &[&String]) -> String {
    // the first form of a word wins: the phrases start with the person's own names
    let mut forms: HashMap<String, String> = HashMap::new();
    for w in written {
        forms.entry(folded(w)).or_insert_with(|| (*w).clone());
    }
    replace(text, &forms, |found, word, before| {
        let before = before.trim_end();
        let starts = before.is_empty() || before.ends_with(['.', '!', '?', '…']);
        if starts && found.starts_with(char::is_uppercase) && word.starts_with(char::is_lowercase) {
            capitalised(word)
        } else {
            word.to_string()
        }
    })
}

/// A name written unlike ordinary words: a capital inside one of its words ("macOS", "API"). Only such a name gets its
/// casing back; "Review Round" or "Shop Site" would otherwise capitalise the same words in normal speech.
fn unusual(phrase: &str) -> bool {
    phrase.split([' ', '-']).any(|w| w.chars().skip(1).any(char::is_uppercase))
}

/// What is done to the text of a recognition that had the list: spoken forms, then the casing of the list's words
/// (`listed`) and of the person's own names of several words that are written unlike ordinary ones. Every other word
/// or name of theirs (a task prefix "NOTE", a space "Review Round") only biases the recogniser: its casing would take
/// over the ordinary words.
pub fn finish(text: &str, table: &HashMap<String, String>, listed: &[String], phrases: &[String]) -> String {
    let several = phrases.iter().filter(|p| p.contains([' ', '-']) && unusual(p));
    let forms: Vec<&String> = several.chain(listed).collect();
    recase(&rewrite(text, table), &forms)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list() -> HashMap<String, String> {
        table("# words\nmerge = мёрдж, мерж\npull request = пулл реквест  # two words\nbug = баг\nREADME\n")
    }

    #[test]
    fn whole_words_in_that_form_only() {
        let t = list();
        assert_eq!(rewrite("сделай Мердж и пулл  реквест", &t), "сделай Merge и pull request");
        assert_eq!(rewrite("мерж, баги, баг-репорт, баг.", &t), "merge, баги, баг-репорт, bug.");
        assert_eq!(rewrite("отбаг пуллреквест", &t), "отбаг пуллреквест");
    }

    #[test]
    fn the_lists_casing_but_a_sentence_start_stays() {
        let listed = written("pull request = пулл реквест\nREADME  # a file\n");
        assert_eq!(listed, ["pull request", "README"]);
        let phrases = phrases("macOS app\npull request\nREADME\n");
        assert_eq!(
            finish("Pull Request is here. Open the Pull Request and readme in macos app.", &HashMap::new(), &listed, &phrases),
            "Pull request is here. Open the pull request and README in macOS app."
        );
    }

    #[test]
    fn a_name_of_ordinary_words_never_forces_its_capitals() {
        let own = phrases("Review Round\nShop Site\nProject A\nreview-round\n");
        let said = "After this review round, open the shop site for project a.";
        assert_eq!(finish(said, &HashMap::new(), &[], &own), said);
    }

    #[test]
    fn a_single_word_of_the_persons_never_takes_over_an_ordinary_one() {
        let own = phrases("NOTE\nTEST\nME\nCode\n");
        let said = "Add a note, then tell me about the test code.";
        assert_eq!(finish(said, &HashMap::new(), &[], &own), said);
    }

    #[test]
    fn phrases_are_cleaned_and_capped() {
        assert_eq!(phrases(" Shop  Site \n\nshop site\nmerge\n"), ["Shop Site", "merge"]);
        let many: String = (0..CAP + 50).map(|i| format!("word{i}\n")).collect();
        assert_eq!(phrases(&many).len(), CAP);
    }
}
