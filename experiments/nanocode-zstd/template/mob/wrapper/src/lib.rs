// Mob's Python view of nanocode-zstd. mob_entry.py calls these functions for
// each recorded input; agents may not change this file.
//
// Each function takes a corpus file as bytes plus the part of it to use
// (start..end), so no input is copied before nanocode-zstd sees it. Errors
// come back as the nanocode_zstd::Error variant's name, not its message.
use nanocode_zstd::{BlockHeader, DecoderOptions, Error, StreamingDecoder, parse_frame_header};
use pyo3::prelude::*;
use pyo3::types::PyBytes;

static SESSION: &[u8] = include_bytes!("../../../corpus/session.dict");
static SESSION2: &[u8] = include_bytes!("../../../corpus/session2.dict");

fn kind(error: &Error) -> String {
    let debug = format!("{error:?}");
    debug.split(['(', ' ', '{']).next().unwrap_or_default().to_owned()
}

fn dictionary(name: &str) -> PyResult<Option<&'static [u8]>> {
    match name {
        "" => Ok(None),
        "session" => Ok(Some(SESSION)),
        "session2" => Ok(Some(SESSION2)),
        _ => Err(pyo3::exceptions::PyValueError::new_err(format!("unknown dictionary {name}"))),
    }
}

// The part of `data` an input uses, with its bit flips applied (a copy only
// when there are flips).
fn part<'a>(data: &'a [u8], start: usize, end: usize, flips: &[(usize, u8)]) -> PyResult<std::borrow::Cow<'a, [u8]>> {
    let Some(slice) = data.get(start..end) else {
        return Err(pyo3::exceptions::PyValueError::new_err("range outside the file"));
    };
    if flips.is_empty() {
        return Ok(std::borrow::Cow::Borrowed(slice));
    }
    let mut owned = slice.to_vec();
    for &(at, mask) in flips {
        let Some(byte) = owned.get_mut(at) else {
            return Err(pyo3::exceptions::PyValueError::new_err("flip outside the range"));
        };
        *byte ^= mask;
    }
    Ok(std::borrow::Cow::Owned(owned))
}

// Output is drained the way nanocode's callers do: `drain` < 0 takes it all
// once at the end (archives, SQL pages), 0 calls take_output after every
// push (HTTP), and n > 0 reads it through an n-byte buffer after every push.
fn drain_into(decoder: &mut StreamingDecoder, out: &mut Vec<u8>, buffer: &mut [u8], drain: i64) {
    if drain == 0 {
        let taken = decoder.take_output();
        if out.is_empty() { *out = taken } else { out.extend_from_slice(&taken) }
    } else if drain > 0 {
        loop {
            let count = decoder.read(buffer);
            if count == 0 { break }
            out.extend_from_slice(&buffer[..count]);
        }
    }
}

#[pyfunction]
#[pyo3(signature = (data, start, end, flips, chunk, drain, window, max_output, verify, single, dict))]
fn decode<'py>(
    py: Python<'py>,
    data: &[u8],
    start: usize,
    end: usize,
    flips: Vec<(usize, u8)>,
    chunk: usize,
    drain: i64,
    window: Option<i64>,
    max_output: Option<usize>,
    verify: Option<bool>,
    single: Option<bool>,
    dict: &str,
) -> PyResult<(Option<String>, Option<Bound<'py, PyBytes>>)> {
    let input = part(data, start, end, &flips)?;
    // A field an input leaves out comes from DecoderOptions::default(), so the
    // defaults nanocode's callers get are recorded too (store-sql uses them).
    let defaults = DecoderOptions::default();
    let options = DecoderOptions {
        max_window_size: match window {
            None => defaults.max_window_size,
            Some(-2) => None,
            Some(n) => Some(u64::try_from(n).map_err(|_| pyo3::exceptions::PyValueError::new_err("bad window"))?),
        },
        max_output_size: max_output,
        verify_checksum: verify.unwrap_or(defaults.verify_checksum),
        single_frame: single.unwrap_or(defaults.single_frame),
        ..defaults
    };
    let mut decoder = match dictionary(dict)? {
        Some(bytes) => StreamingDecoder::with_dictionary(options, bytes),
        None => StreamingDecoder::new(options),
    };
    let mut out = Vec::new();
    let mut buffer = vec![0u8; usize::try_from(drain.max(1)).unwrap_or(1)];
    let step = if chunk == 0 { input.len().max(1) } else { chunk };
    let result = (|| -> Result<(), Error> {
        for piece in input.chunks(step) {
            decoder.push(piece)?;
            drain_into(&mut decoder, &mut out, &mut buffer, drain);
        }
        decoder.finish()?;
        drain_into(&mut decoder, &mut out, &mut buffer, drain.max(0));
        let rest = decoder.take_output();
        out.extend_from_slice(&rest);
        Ok(())
    })();
    match result {
        Ok(()) => Ok((None, Some(PyBytes::new(py, &out)))),
        Err(error) => Ok((Some(kind(&error)), None)),
    }
}

#[pyfunction]
fn compress<'py>(py: Python<'py>, data: &[u8], start: usize, end: usize, level: i32, dict: &str) -> PyResult<(Option<String>, Option<Bound<'py, PyBytes>>)> {
    let input = part(data, start, end, &[])?;
    let result = match dictionary(dict)? {
        Some(bytes) => nanocode_zstd::compress_with_dictionary(&input, bytes, level),
        None => nanocode_zstd::compress(&input, level),
    };
    match result {
        Ok(frame) => Ok((None, Some(PyBytes::new(py, &frame)))),
        Err(error) => Ok((Some(kind(&error)), None)),
    }
}

// Frame and block headers, as nanocode's HTTP decoder parses them.
#[pyfunction]
fn header(data: &[u8], start: usize, end: usize, block_at: Option<usize>) -> PyResult<String> {
    let input = part(data, start, end, &[])?;
    let frame = match parse_frame_header(&input) {
        Ok(header) => format!("{header:?}"),
        Err(error) => format!("error {}", kind(&error)),
    };
    let Some(at) = block_at else { return Ok(frame) };
    let block = match input.get(at..).map(BlockHeader::parse) {
        Some(Ok(header)) => format!("{header:?}"),
        Some(Err(error)) => format!("error {}", kind(&error)),
        None => "past the end".to_owned(),
    };
    Ok(format!("{frame} | {block}"))
}

#[pymodule]
fn nzstd(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(decode, m)?)?;
    m.add_function(wrap_pyfunction!(compress, m)?)?;
    m.add_function(wrap_pyfunction!(header, m)?)?;
    Ok(())
}
