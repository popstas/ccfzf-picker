//! Код второго фактора (RFC 6238) из ключа записи: `bw` без премиума его не
//! отдаёт, а ключ - отдаёт.

use sha1::{Digest, Sha1};

fn hmac_sha1(key: &[u8], message: &[u8]) -> [u8; 20] {
    let mut block = [0u8; 64];
    if key.len() > block.len() {
        block[..20].copy_from_slice(&Sha1::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let inner = Sha1::new().chain_update(block.map(|b| b ^ 0x36)).chain_update(message).finalize();
    Sha1::new().chain_update(block.map(|b| b ^ 0x5c)).chain_update(inner).finalize().into()
}

fn base32(text: &str) -> Option<Vec<u8>> {
    let (mut bytes, mut buffer, mut bits) = (Vec::new(), 0u32, 0);
    for c in text.chars().filter(|c| !c.is_whitespace() && !matches!(c, '-' | '=')) {
        let value = match c.to_ascii_uppercase() {
            c @ 'A'..='Z' => c as u32 - 'A' as u32,
            c @ '2'..='7' => c as u32 - '2' as u32 + 26,
            _ => return None,
        };
        buffer = buffer << 5 | value;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            bytes.push((buffer >> bits) as u8);
        }
    }
    (!bytes.is_empty()).then_some(bytes)
}

/// `secret` - base32 с пробелами или `otpauth://`; `None` - ключ не понят.
pub(crate) fn code(secret: &str, unix: u64) -> Option<String> {
    let secret = secret.trim();
    let (mut key, mut digits, mut period) = (secret.to_string(), 6u32, 30u64);
    if secret.contains("://") {
        let url = tauri::Url::parse(secret).ok()?;
        if url.scheme() != "otpauth" || url.host_str() != Some("totp") {
            return None;
        }
        key.clear();
        for (name, value) in url.query_pairs() {
            match &*name {
                "secret" => key = value.into_owned(),
                "digits" => digits = value.parse().ok()?,
                "period" => period = value.parse().ok()?,
                "algorithm" if !value.eq_ignore_ascii_case("SHA1") => return None,
                _ => {}
            }
        }
    }
    if !(6..=8).contains(&digits) {
        return None;
    }
    let mac = hmac_sha1(&base32(&key)?, &unix.checked_div(period)?.to_be_bytes());
    let at = (mac[19] & 0x0f) as usize;
    let number = u32::from_be_bytes([mac[at] & 0x7f, mac[at + 1], mac[at + 2], mac[at + 3]]);
    Some(format!("{:01$}", number % 10u32.pow(digits), digits as usize))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Ключ из RFC 6238 (`12345678901234567890`) в base32.
    const KEY: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    #[test]
    fn rfc_6238_sha1_vectors() {
        assert_eq!(code(KEY, 59).as_deref(), Some("287082"));
        assert_eq!(code(KEY, 1_111_111_109).as_deref(), Some("081804"));
        assert_eq!(code(KEY, 1_111_111_111).as_deref(), Some("050471"));
        assert_eq!(code(KEY, 1_234_567_890).as_deref(), Some("005924"));
    }

    #[test]
    fn a_key_with_spaces_and_an_otpauth_address_are_understood() {
        assert_eq!(code("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59).as_deref(), Some("287082"));
        let url = format!("otpauth://totp/Demo:demo%40example.com?secret={KEY}&issuer=Demo");
        assert_eq!(code(&url, 59).as_deref(), Some("287082"));
        assert_eq!(code(&format!("{url}&digits=8"), 59).as_deref(), Some("94287082"));
        assert_eq!(code(&format!("{url}&period=60"), 119).as_deref(), Some("287082"));
    }

    #[test]
    fn a_key_that_is_not_understood_gives_nothing() {
        for bad in ["", "   ", "not base32!", "otpauth://totp/x", "otpauth://totp/x?secret=GEZD&algorithm=SHA256", "steam://ABC"] {
            assert_eq!(code(bad, 59), None, "{bad}");
        }
        for bad in ["&digits=0", "&digits=40", "&period=0"] {
            assert_eq!(code(&format!("otpauth://totp/x?secret={KEY}{bad}"), 59), None, "{bad}");
        }
    }
}
