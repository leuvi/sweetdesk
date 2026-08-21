pub fn vk_from_code(code: &str) -> Option<u16> {
    Some(match code {
        "Enter" | "NumpadEnter" => 0x0D,
        "Escape" => 0x1B,
        "Backspace" => 0x08,
        "Tab" => 0x09,
        "Space" => 0x20,
        "ShiftLeft" | "ShiftRight" => 0x10,
        "ControlLeft" | "ControlRight" => 0x11,
        "AltLeft" | "AltRight" => 0x12,
        "MetaLeft" | "OSLeft" => 0x5B,
        "MetaRight" | "OSRight" => 0x5C,
        "ArrowLeft" => 0x25,
        "ArrowUp" => 0x26,
        "ArrowRight" => 0x27,
        "ArrowDown" => 0x28,
        "Delete" => 0x2E,
        "Insert" => 0x2D,
        "Home" => 0x24,
        "End" => 0x23,
        "PageUp" => 0x21,
        "PageDown" => 0x22,
        "CapsLock" => 0x14,
        "NumLock" => 0x90,
        "ScrollLock" => 0x91,
        "PrintScreen" => 0x2C,
        "Pause" => 0x13,
        "ContextMenu" => 0x5D,
        "Minus" => 0xBD,
        "Equal" => 0xBB,
        "BracketLeft" => 0xDB,
        "BracketRight" => 0xDD,
        "Backslash" => 0xDC,
        "Semicolon" => 0xBA,
        "Quote" => 0xDE,
        "Backquote" => 0xC0,
        "Comma" => 0xBC,
        "Period" => 0xBE,
        "Slash" => 0xBF,
        "NumpadAdd" => 0x6B,
        "NumpadSubtract" => 0x6D,
        "NumpadMultiply" => 0x6A,
        "NumpadDivide" => 0x6F,
        "NumpadDecimal" => 0x6E,
        other => {
            if let Some(rest) = other.strip_prefix("Key") {
                if rest.len() == 1 {
                    return Some(rest.as_bytes()[0].to_ascii_uppercase() as u16);
                }
            }
            if let Some(rest) = other.strip_prefix("Digit") {
                if rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit() {
                    return Some(rest.as_bytes()[0] as u16);
                }
            }
            if let Some(rest) = other.strip_prefix("Numpad") {
                if rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit() {
                    return Some(0x60 + (rest.as_bytes()[0] - b'0') as u16);
                }
            }
            if let Some(rest) = other.strip_prefix('F') {
                if let Ok(n) = rest.parse::<u8>() {
                    if (1..=24).contains(&n) {
                        return Some(0x70 + (n as u16 - 1));
                    }
                }
            }
            return None;
        }
    })
}
