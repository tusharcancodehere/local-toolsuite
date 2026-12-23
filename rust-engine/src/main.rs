use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

const PORT: u16 = 8081;

fn main() {
    let addr = format!("127.0.0.1:{}", PORT);
    let listener = TcpListener::bind(&addr).expect("Failed to bind Rust engine port");
    println!("[rust-engine] Listening on http://{}", addr);

    for stream in listener.incoming() {
        match stream {
            Ok(stream) => {
                thread::spawn(|| handle_client(stream));
            }
            Err(e) => eprintln!("[rust-engine] Connection error: {}", e),
        }
    }
}

fn handle_client(mut stream: TcpStream) {
    let mut buffer = vec![0u8; 65536];
    let mut total = 0usize;

    // Read headers first
    loop {
        match stream.read(&mut buffer[total..]) {
            Ok(0) => return,
            Ok(n) => {
                total += n;
                if let Some(pos) = find_subsequence(&buffer[..total], b"\r\n\r\n") {
                    let header_str = String::from_utf8_lossy(&buffer[..pos]).into_owned();
                    let content_length = header_str
                        .lines()
                        .find_map(|line| {
                            let lower = line.to_ascii_lowercase();
                            if lower.starts_with("content-length:") {
                                line[15..].trim().parse::<usize>().ok()
                            } else {
                                None
                            }
                        })
                        .unwrap_or(0);
                    let body_start = pos + 4;
                    let needed = body_start + content_length;
                    if needed > buffer.len() {
                        buffer.resize(needed.min(10 * 1024 * 1024), 0);
                    }
                    while total < needed && total < buffer.len() {
                        match stream.read(&mut buffer[total..]) {
                            Ok(0) => break,
                            Ok(m) => total += m,
                            Err(_) => break,
                        }
                    }
                    let body = String::from_utf8_lossy(&buffer[body_start..total.min(needed)])
                        .into_owned();
                    let first_line = header_str.lines().next().unwrap_or("");
                    let mut parts = first_line.split_whitespace();
                    let method = parts.next().unwrap_or("GET");
                    let raw_path = parts.next().unwrap_or("/");
                    let (path, query) = match raw_path.split_once('?') {
                        Some((p, q)) => (p, q),
                        None => (raw_path, ""),
                    };

                    let (status, response_json) = route(method, path, query, &body);
                    send_response(&mut stream, status, &response_json);
                    return;
                }
                if total == buffer.len() {
                    if buffer.len() >= 10 * 1024 * 1024 {
                        send_response(&mut stream, "413 Payload Too Large", r#"{"error":"Payload too large"}"#);
                        return;
                    }
                    buffer.resize(buffer.len() * 2, 0);
                }
            }
            Err(_) => return,
        }
    }
}

fn find_subsequence(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn send_response(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn route(method: &str, path: &str, query: &str, body: &str) -> (&'static str, String) {
    if method == "OPTIONS" {
        return ("204 No Content", String::new());
    }

    match (method, path) {
        ("GET", "/health") => (
            "200 OK",
            format!(
                r#"{{"status":"ok","engine":"rust","version":"{}","port":{}}}"#,
                env!("CARGO_PKG_VERSION"),
                PORT
            ),
        ),
        ("GET", "/api/uuid") => {
            let params = parse_query(query);
            let count = params
                .get("count")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(5)
                .clamp(1, 100);
            let uuids: Vec<String> = (0..count).map(|i| format!(r#""{}""#, generate_uuid_v4(i as u64))).collect();
            ("200 OK", format!(r#"{{"uuids":[{}],"count":{}}}"#, uuids.join(","), count))
        }
        ("POST", "/api/hash") => {
            let text = json_get_string(body, "text").unwrap_or_default();
            let sha = sha256_hex(text.as_bytes());
            let fnv = fnv1a_64_hex(text.as_bytes());
            let crc = crc32_hex(text.as_bytes());
            (
                "200 OK",
                format!(
                    r#"{{"sha256":"{}","fnv1a64":"{}","crc32":"{}","bytes":{}}}"#,
                    sha,
                    fnv,
                    crc,
                    text.len()
                ),
            )
        }
        ("POST", "/api/password") => {
            let length = json_get_number(body, "length").unwrap_or(16).clamp(4, 128);
            let upper = json_get_bool(body, "upper").unwrap_or(true);
            let lower = json_get_bool(body, "lower").unwrap_or(true);
            let digits = json_get_bool(body, "digits").unwrap_or(true);
            let symbols = json_get_bool(body, "symbols").unwrap_or(true);
            let count = json_get_number(body, "count").unwrap_or(1).clamp(1, 20);

            let mut charset = String::new();
            if lower {
                charset.push_str("abcdefghijklmnopqrstuvwxyz");
            }
            if upper {
                charset.push_str("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
            }
            if digits {
                charset.push_str("0123456789");
            }
            if symbols {
                charset.push_str("!@#$%^&*()-_=+[]{};:,.?/");
            }
            if charset.is_empty() {
                charset.push_str("abcdefghijklmnopqrstuvwxyz0123456789");
            }
            let chars: Vec<char> = charset.chars().collect();
            let pool = chars.len() as f64;
            let entropy = (length as f64) * pool.log2();
            let strength = if entropy >= 80.0 {
                "Very Strong"
            } else if entropy >= 60.0 {
                "Strong"
            } else if entropy >= 40.0 {
                "Moderate"
            } else {
                "Weak"
            };

            let mut passwords = Vec::with_capacity(count);
            for p_idx in 0..count {
                let mut pw = String::with_capacity(length);
                let mut seed = next_seed(p_idx as u64 + 1);
                for _ in 0..length {
                    seed = splitmix64(seed);
                    let idx = (seed as usize) % chars.len();
                    pw.push(chars[idx]);
                }
                passwords.push(format!(r#""{}""#, json_escape(&pw)));
            }
            (
                "200 OK",
                format!(
                    r#"{{"passwords":[{}],"entropy":{:.1},"strength":"{}"}}"#,
                    passwords.join(","),
                    entropy,
                    strength
                ),
            )
        }
        ("POST", "/api/text/stats") => {
            let text = json_get_string(body, "text").unwrap_or_default();
            let chars = text.chars().count();
            let chars_no_spaces = text.chars().filter(|c| !c.is_whitespace()).count();
            let words_vec: Vec<&str> = text.split_whitespace().collect();
            let words = words_vec.len();
            let lines = if text.is_empty() { 0 } else { text.lines().count() };
            let sentences = text
                .chars()
                .filter(|c| matches!(c, '.' | '!' | '?'))
                .count()
                .max(if words > 0 { 1 } else { 0 });
            let reading_minutes = (words as f64 / 200.0).max(0.0);

            let mut freq: HashMap<String, usize> = HashMap::new();
            for w in &words_vec {
                let clean: String = w
                    .chars()
                    .filter(|c| c.is_alphanumeric())
                    .map(|c| c.to_ascii_lowercase())
                    .collect();
                if clean.len() >= 2 {
                    *freq.entry(clean).or_insert(0) += 1;
                }
            }
            let mut top: Vec<(String, usize)> = freq.into_iter().collect();
            top.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            let top_json: Vec<String> = top
                .into_iter()
                .take(8)
                .map(|(w, c)| format!(r#"{{"word":"{}","count":{}}}"#, json_escape(&w), c))
                .collect();

            (
                "200 OK",
                format!(
                    r#"{{"chars":{},"charsNoSpaces":{},"words":{},"lines":{},"sentences":{},"readingMinutes":{:.2},"bytes":{},"topWords":[{}]}}"#,
                    chars,
                    chars_no_spaces,
                    words,
                    lines,
                    sentences,
                    reading_minutes,
                    text.len(),
                    top_json.join(",")
                ),
            )
        }
        ("POST", "/api/base64") => {
            let mode = json_get_string(body, "mode").unwrap_or_else(|| "encode".to_string());
            let text = json_get_string(body, "text").unwrap_or_default();
            if mode == "decode" {
                match base64_decode(&text) {
                    Ok(bytes) => {
                        let out = String::from_utf8_lossy(&bytes);
                        ("200 OK", format!(r#"{{"result":"{}"}}"#, json_escape(&out)))
                    }
                    Err(e) => ("400 Bad Request", format!(r#"{{"error":"{}"}}"#, json_escape(e))),
                }
            } else {
                let out = base64_encode(text.as_bytes());
                ("200 OK", format!(r#"{{"result":"{}"}}"#, json_escape(&out)))
            }
        }
        _ => ("404 Not Found", r#"{"error":"Route not found"}"#.to_string()),
    }
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(k.to_string(), v.to_string());
        }
    }
    map
}

// --- Minimal JSON helpers (no external crates required) ---

fn json_get_raw<'a>(json: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("\"{}\"", key);
    let idx = json.find(&needle)?;
    let rest = json[idx + needle.len()..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    Some(rest)
}

fn json_get_string(json: &str, key: &str) -> Option<String> {
    let rest = json_get_raw(json, key)?;
    if !rest.starts_with('"') {
        return None;
    }
    let mut chars = rest[1..].chars();
    let mut out = String::new();
    while let Some(c) = chars.next() {
        match c {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'b' => out.push('\u{0008}'),
                'f' => out.push('\u{000C}'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'u' => {
                    let mut hex = String::new();
                    for _ in 0..4 {
                        hex.push(chars.next()?);
                    }
                    if let Ok(code) = u32::from_str_radix(&hex, 16) {
                        if let Some(ch) = char::from_u32(code) {
                            out.push(ch);
                        }
                    }
                }
                other => out.push(other),
            },
            other => out.push(other),
        }
    }
    None
}

fn json_get_number(json: &str, key: &str) -> Option<usize> {
    let rest = json_get_raw(json, key)?;
    let num: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    num.parse::<usize>().ok()
}

fn json_get_bool(json: &str, key: &str) -> Option<bool> {
    let rest = json_get_raw(json, key)?;
    if rest.starts_with("true") {
        Some(true)
    } else if rest.starts_with("false") {
        Some(false)
    } else {
        None
    }
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

// --- Entropy & UUID v4 ---

fn next_seed(salt: u64) -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as u64;
    let stack_addr = &salt as *const u64 as u64;
    splitmix64(now ^ stack_addr.rotate_left(17) ^ salt.wrapping_mul(0x9E3779B97F4A7C15))
}

fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E3779B97F4A7C15);
    let mut z = x;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    z ^ (z >> 31)
}

fn generate_uuid_v4(salt: u64) -> String {
    let a = next_seed(salt);
    let b = splitmix64(a ^ 0xA5A5A5A5A5A5A5A5);
    let mut bytes = [0u8; 16];
    bytes[..8].copy_from_slice(&a.to_le_bytes());
    bytes[8..].copy_from_slice(&b.to_le_bytes());
    bytes[6] = (bytes[6] & 0x0F) | 0x40;
    bytes[8] = (bytes[8] & 0x3F) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5],
        bytes[6], bytes[7],
        bytes[8], bytes[9],
        bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
    )
}

// --- Pure Rust SHA-256, FNV-1a, CRC32 ---

fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64) * 8;
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    h.iter().map(|v| format!("{:08x}", v)).collect()
}

fn fnv1a_64_hex(data: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in data {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

fn crc32_hex(data: &[u8]) -> String {
    let mut crc: u32 = 0xFFFFFFFF;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB88320;
            } else {
                crc >>= 1;
            }
        }
    }
    format!("{:08x}", !crc)
}

// --- Pure Rust Base64 ---

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn base64_decode(input: &str) -> Result<Vec<u8>, &'static str> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.len() % 4 != 0 {
        return Err("Invalid Base64 length");
    }
    let val = |b: u8| -> Result<u32, &'static str> {
        match b {
            b'A'..=b'Z' => Ok((b - b'A') as u32),
            b'a'..=b'z' => Ok((b - b'a' + 26) as u32),
            b'0'..=b'9' => Ok((b - b'0' + 52) as u32),
            b'+' => Ok(62),
            b'/' => Ok(63),
            b'=' => Ok(0),
            _ => Err("Invalid Base64 character"),
        }
    };
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for chunk in clean.chunks(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = val(chunk[2])?;
        let d = val(chunk[3])?;
        let triple = (a << 18) | (b << 12) | (c << 6) | d;
        out.push(((triple >> 16) & 0xFF) as u8);
        if chunk[2] != b'=' {
            out.push(((triple >> 8) & 0xFF) as u8);
        }
        if chunk[3] != b'=' {
            out.push((triple & 0xFF) as u8);
        }
    }
    Ok(out)
}
