//! skepr-asr: one recording's speech to text on this machine, then it exits (no daemon).
//!
//! 16 kHz mono signed 16-bit little-endian PCM on stdin; one line of JSON on stdout:
//!
//! - `{"text":"...","lang":"en","ms":240}`
//! - `{"nothing":true,"why":"silence"|"no-words","lang":"en"|null,"ms":90}`: nothing recognised, a result of its own
//!   (silence: no speech was heard; no-words: speech was heard and the model wrote nothing, as with a wrong language)
//! - `{"error":"..."}`, exit 2
//!
//! The languages are the person's picks, each with the model file that has it. With one, nothing is detected.

mod words;

use std::io::{Read, Write};
use std::process::ExitCode;
use std::time::Instant;

use tinyasr::{DEFAULT_BEAM, Models, Transcription, Vad, VadState, lid};

const USAGE: &str = "skepr-asr --vad FILE --lang CODE=MODEL [--lang CODE=MODEL ...] [--lid FILE] [--phrases FILE] \
[--table FILE] [--threads N] < pcm
skepr-asr --codes MODEL --vad FILE    the languages of a model
skepr-asr --version";

/// What Silero takes at a time.
const VAD_CHUNK: usize = 512;
/// The silence put around a recording for the second try: 0.3 s.
const PAD: usize = 16_000 * 3 / 10;
/// The most audio taken: ten minutes of 16-bit samples.
const MOST: usize = 16_000 * 2 * 600;

#[derive(Default)]
struct Args {
    vad: String,
    lid: Option<String>,
    langs: Vec<(String, String)>,
    phrases: Option<String>,
    table: Option<String>,
    codes: Option<String>,
    threads: usize,
}

fn args(mut list: impl Iterator<Item = String>) -> Result<Args, String> {
    let mut a = Args { threads: 4, ..Args::default() };
    while let Some(flag) = list.next() {
        let value = list.next().ok_or_else(|| format!("{flag}: no value. {USAGE}"))?;
        match flag.as_str() {
            "--vad" => a.vad = value,
            "--lid" => a.lid = Some(value),
            "--lang" => {
                let (code, model) = value.split_once('=').ok_or("--lang takes CODE=MODEL")?;
                a.langs.push((code.to_string(), model.to_string()));
            }
            "--phrases" => a.phrases = Some(value),
            "--table" => a.table = Some(value),
            "--codes" => a.codes = Some(value),
            "--threads" => a.threads = value.parse().map_err(|_| "--threads takes a number")?,
            _ => return Err(format!("unknown option {flag}. {USAGE}")),
        }
    }
    if a.vad.is_empty() {
        return Err(format!("--vad is needed. {USAGE}"));
    }
    if a.codes.is_none() {
        if a.langs.is_empty() {
            return Err(format!("no language given. {USAGE}"));
        }
        if a.langs.len() > 1 && a.lid.is_none() {
            return Err("several languages need --lid".to_string());
        }
    }
    Ok(a)
}

fn read(path: &str) -> Result<Vec<u8>, String> {
    std::fs::read(path).map_err(|e| format!("{path}: {e}"))
}

fn text(path: Option<&String>) -> Result<String, String> {
    path.map_or(Ok(String::new()), |p| std::fs::read_to_string(p).map_err(|e| format!("{p}: {e}")))
}

/// Little-endian 16-bit samples as floats in [-1, 1]; a last odd byte is dropped.
fn samples(bytes: &[u8]) -> Vec<f32> {
    bytes.chunks_exact(2).map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0).collect()
}

/// Whether the VAD hears speech anywhere (a tenth of a second of it in all).
fn has_speech(vad: &Vad, pcm: &[f32]) -> bool {
    let mut st = VadState::new();
    pcm.chunks_exact(VAD_CHUNK).filter(|c| vad.chunk(&mut st, c) > 0.5).count() * VAD_CHUNK >= 1600
}

enum Out {
    Text(String, String),
    Nothing(&'static str, Option<String>),
}

/// The picked code for what the detector heard: itself, or the one sharing its base ("uz" and "uz-Latn").
fn picked_code<'a>(picked: &[&'a str], found: &str) -> Option<&'a str> {
    let base = |c: &str| c.split(['-', '_']).next().unwrap_or(c).to_lowercase();
    let same = picked.iter().find(|p| p.eq_ignore_ascii_case(found));
    same.or_else(|| picked.iter().find(|p| base(p) == base(found))).copied()
}

fn recognise(a: &Args, pcm: &[f32]) -> Result<Out, String> {
    let vad = read(&a.vad)?;
    let phrases = words::phrases(&text(a.phrases.as_ref())?);
    let table = words::table(&text(a.table.as_ref())?);
    let code = if a.langs.len() == 1 {
        a.langs[0].0.clone()
    } else {
        let path = a.lid.as_deref().unwrap_or_default();
        let mut m = lid::Model::from_bytes(&read(path)?).map_err(|e| format!("{path}: {e}"))?;
        m.set_vad(&vad)?;
        m.set_threads(a.threads);
        let picked: Vec<&str> = a.langs.iter().map(|(c, _)| c.as_str()).collect();
        match m.detect(pcm, &picked) {
            Some((found, _)) => picked_code(&picked, &found).ok_or_else(|| format!("detected {found}, not picked"))?.to_string(),
            None => return Ok(Out::Nothing("silence", None)),
        }
    };
    let (_, model) = a.langs.iter().find(|(c, _)| *c == code).ok_or_else(|| format!("no model for {code}"))?;
    let mut models = Models::load_file(model, &a.vad).map_err(|e| format!("{model}: {e}"))?;
    models.set_threads(a.threads);
    let mut t = Transcription::new(&models, &code, DEFAULT_BEAM)?;
    let hot: Vec<&str> = phrases.iter().map(String::as_str).collect();
    let said = |pcm: &[f32]| -> Result<String, String> {
        let mut t = Transcription::new(&models, &code, DEFAULT_BEAM)?;
        t.set_context_phrases(&hot, 0.0);
        t.push(pcm);
        t.finish();
        let mut said = String::new();
        for word in t.flatten() {
            if !said.is_empty() && !word.join {
                said.push(' ');
            }
            said.push_str(word.text.trim());
        }
        Ok(said)
    };
    // never an empty text, nor one of punctuation alone
    let wrote = |s: &str| s.chars().any(char::is_alphanumeric);
    let mut text = said(pcm)?;
    if !wrote(&text) {
        // a short recording that starts right on its first word often comes out empty; with a little silence around it
        // the same words are recognised. Only as a second try: always adding it changes good results too.
        text = said(&padded(pcm))?;
    }
    if !wrote(&text) {
        let heard = has_speech(&Vad::from_onnx(&vad)?, pcm);
        return Ok(Out::Nothing(if heard { "no-words" } else { "silence" }, Some(code)));
    }
    Ok(Out::Text(words::finish(&text, &table, &phrases), code))
}

/// The recording with 0.3 s of silence before and after it.
fn padded(pcm: &[f32]) -> Vec<f32> {
    let quiet = [0.0; PAD];
    [&quiet[..], pcm, &quiet[..]].concat()
}

fn quoted(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

fn line(out: &Out, ms: u128) -> String {
    match out {
        Out::Text(text, lang) => format!("{{\"text\":{},\"lang\":{},\"ms\":{ms}}}", quoted(text), quoted(lang)),
        Out::Nothing(why, lang) => {
            let lang = lang.as_deref().map_or("null".to_string(), quoted);
            format!("{{\"nothing\":true,\"why\":{},\"lang\":{lang},\"ms\":{ms}}}", quoted(why))
        }
    }
}

fn run() -> Result<String, String> {
    let list: Vec<String> = std::env::args().skip(1).collect();
    if list == ["--version"] {
        return Ok(format!("skepr-asr {} (tinyasr {})", env!("CARGO_PKG_VERSION"), tinyasr::version()));
    }
    let a = args(list.into_iter())?;
    if let Some(model) = &a.codes {
        let m = Models::load_file(model, &a.vad).map_err(|e| format!("{model}: {e}"))?;
        return Ok(m.langs().join(" "));
    }
    let mut bytes = Vec::new();
    std::io::stdin().take(MOST as u64 + 1).read_to_end(&mut bytes).map_err(|e| format!("stdin: {e}"))?;
    if bytes.len() > MOST {
        return Err("the recording is longer than ten minutes".to_string());
    }
    let start = Instant::now();
    let out = recognise(&a, &samples(&bytes))?;
    Ok(line(&out, start.elapsed().as_millis()))
}

fn main() -> ExitCode {
    let (text, code) = match run() {
        Ok(text) => (text, ExitCode::SUCCESS),
        Err(e) => (format!("{{\"error\":{}}}", quoted(&e)), ExitCode::from(2)),
    };
    // the reader may be gone (the recording cancelled): that is not a crash
    let _ = writeln!(std::io::stdout(), "{text}");
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    fn from(list: &[&str]) -> Result<Args, String> {
        args(list.iter().map(|s| s.to_string()))
    }

    #[test]
    fn the_options() {
        assert!(from(&["--vad", "v", "--lang", "en=m"]).is_ok());
        assert!(from(&["--vad", "v"]).is_err());
        assert!(from(&["--vad", "v", "--lang", "en"]).is_err());
        assert!(from(&["--vad", "v", "--lang", "en=m", "--lang", "ru=m"]).is_err(), "two languages need --lid");
        assert!(from(&["--vad", "v", "--lang", "en=m", "--lang", "ru=m", "--lid", "l"]).is_ok());
    }

    #[test]
    fn the_detected_language_is_a_picked_one() {
        assert_eq!(picked_code(&["en", "ru"], "ru"), Some("ru"));
        assert_eq!(picked_code(&["uz-Latn", "en"], "uz"), Some("uz-Latn"));
        assert_eq!(picked_code(&["en", "ru"], "de"), None);
    }

    #[test]
    fn one_line_of_json() {
        let out = line(&Out::Text("say \"hi\"\n".into(), "en".into()), 5);
        assert_eq!(out, r#"{"text":"say \"hi\"\n","lang":"en","ms":5}"#);
        let out = line(&Out::Nothing("silence", None), 1);
        assert_eq!(out, r#"{"nothing":true,"why":"silence","lang":null,"ms":1}"#);
    }

    #[test]
    fn silence_around() {
        let out = padded(&[0.5]);
        assert_eq!((out.len(), out[PAD], out[0], out[out.len() - 1]), (2 * PAD + 1, 0.5, 0.0, 0.0));
    }

    #[test]
    fn pcm() {
        assert_eq!(samples(&[0, 0x80, 0xff, 0x7f, 9]), [-1.0, 32767.0 / 32768.0]);
    }
}
