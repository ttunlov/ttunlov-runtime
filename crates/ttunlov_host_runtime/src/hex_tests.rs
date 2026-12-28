use super::*;

#[test]
fn round_trips_lowercase_and_uppercase_hex() {
    let sample = [0x00, 0x0f, 0x10, 0xab, 0xcd, 0xef, 0xff];
    let encoded = encode_hexadecimal(&sample);
    assert_eq!(encoded, "000f10abcdefff");
    assert_eq!(decode_hexadecimal(&encoded).expect("decode lower"), sample);
    assert_eq!(
        decode_hexadecimal("000F10ABCDEFFF").expect("decode upper"),
        sample
    );
}

#[test]
fn rejects_odd_length_and_invalid_bytes() {
    assert_eq!(
        decode_hexadecimal("abc"),
        Err(HexDecodeError::OddLength { length: 3 })
    );
    assert_eq!(
        decode_hexadecimal("0g"),
        Err(HexDecodeError::InvalidByte {
            index: 1,
            byte: b'g'
        })
    );
}
