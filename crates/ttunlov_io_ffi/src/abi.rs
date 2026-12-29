//! Dynamic C-ABI call dispatcher and W^X-safe static callback trampoline pool.
//!
//! Supports all scalar, pointer, buffer, and C-string types on x86-64 System V
//! (Linux and macOS) without requiring external `libffi` linkage or RWX memory.

use std::ffi::{CStr, CString};
use std::sync::{LazyLock, Mutex};

use serde_json::{Value, json};
use ttunlov_host_runtime::lock_unpoisoned;
use ttunlov_interop::{InteropError, invoke_sync_callback};

/// Maximum number of concurrent active JS-to-C callback trampolines.
pub const MAX_CALLBACK_SLOTS: usize = 64;

const CALLBACK_DISPATCHER_NAME: &str = "__dispatch_io_ffi_callback";

/// Supported FFI scalar, pointer, buffer, and C-string types.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FfiType {
    /// No return value (`void`).
    Void,
    /// C `bool` (`_Bool`, 1 byte).
    Bool,
    /// Signed 8-bit integer (`int8_t`).
    I8,
    /// Unsigned 8-bit integer (`uint8_t`).
    U8,
    /// Signed 16-bit integer (`int16_t`).
    I16,
    /// Unsigned 16-bit integer (`uint16_t`).
    U16,
    /// Signed 32-bit integer (`int32_t`).
    I32,
    /// Unsigned 32-bit integer (`uint32_t`).
    U32,
    /// Signed 64-bit integer (`int64_t`).
    I64,
    /// Unsigned 64-bit integer (`uint64_t`).
    U64,
    /// Pointer-sized signed integer (`intptr_t` / `ssize_t`).
    Isize,
    /// Pointer-sized unsigned integer (`uintptr_t` / `size_t`).
    Usize,
    /// 32-bit IEEE 754 floating-point number (`float`).
    F32,
    /// 64-bit IEEE 754 floating-point number (`double`).
    F64,
    /// Raw opaque memory pointer (`void*`).
    Pointer,
    /// Mutable byte buffer passed as `uint8_t*` and synchronized back after the call.
    Buffer,
    /// NUL-terminated UTF-8 string (`const char*`).
    CString,
}

impl FfiType {
    /// Parses an `FFI_TYPE` string token from JavaScript.
    pub fn parse(token: &str) -> Result<Self, InteropError> {
        match token {
            "void" => Ok(Self::Void),
            "bool" => Ok(Self::Bool),
            "i8" => Ok(Self::I8),
            "u8" => Ok(Self::U8),
            "i16" => Ok(Self::I16),
            "u16" => Ok(Self::U16),
            "i32" => Ok(Self::I32),
            "u32" => Ok(Self::U32),
            "i64" => Ok(Self::I64),
            "u64" => Ok(Self::U64),
            "isize" => Ok(Self::Isize),
            "usize" => Ok(Self::Usize),
            "f32" => Ok(Self::F32),
            "f64" => Ok(Self::F64),
            "pointer" => Ok(Self::Pointer),
            "buffer" => Ok(Self::Buffer),
            "cstring" => Ok(Self::CString),
            other => Err(InteropError::range_error(format!(
                "Unsupported FFI type: {other}"
            ))),
        }
    }

    /// Returns `true` when this type is passed in floating-point registers (`xmm`).
    #[must_use]
    pub const fn is_float(self) -> bool {
        matches!(self, Self::F32 | Self::F64)
    }
}

/// Owned argument ready to be passed across the C ABI boundary.
#[derive(Debug)]
pub enum PreparedArg {
    /// Integer or pointer argument encoded into a 64-bit general-purpose slot.
    Integer(u64),
    /// Floating-point argument (`f32` in low 32 bits or `f64` in all 64 bits).
    Float(u64),
    /// Owned NUL-terminated C string (or `None` for NULL).
    CString(Option<CString>),
}

/// Parses a pointer string (`"140737..."`) or `null` from JSON into a raw `usize` address.
pub fn parse_pointer_json(value: &Value) -> Result<usize, InteropError> {
    match value {
        Value::Null => Ok(0),
        Value::String(text) => text
            .parse::<usize>()
            .map_err(|_| InteropError::type_error(format!("Invalid FFI pointer value: {text}"))),
        Value::Number(number) => number
            .as_u64()
            .and_then(|raw| usize::try_from(raw).ok())
            .ok_or_else(|| InteropError::type_error("FFI pointer must be a non-negative integer")),
        _ => Err(InteropError::type_error(
            "FFI pointer must be a pointer handle or null",
        )),
    }
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "FFI ABI intentionally narrows JSON f64 to i64"
)]
fn f64_to_i64(value: f64) -> i64 {
    value as i64
}

#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "FFI ABI intentionally narrows JSON f64 to u64"
)]
fn f64_to_u64(value: f64) -> u64 {
    value as u64
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "FFI ABI intentionally narrows JSON f64 to f32"
)]
fn f64_to_f32(value: f64) -> f32 {
    value as f32
}

fn parse_i64_json(value: &Value) -> Result<i64, InteropError> {
    match value {
        Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_f64().map(f64_to_i64))
            .ok_or_else(|| InteropError::type_error("Expected signed integer argument")),
        Value::String(text) => text.parse::<i64>().map_err(|_| {
            InteropError::type_error(format!("Invalid signed 64-bit integer: {text}"))
        }),
        Value::Bool(flag) => Ok(i64::from(*flag)),
        _ => Err(InteropError::type_error("Expected signed integer argument")),
    }
}

fn parse_u64_json(value: &Value) -> Result<u64, InteropError> {
    match value {
        Value::Number(number) => number
            .as_u64()
            .or_else(|| number.as_i64().map(i64::cast_unsigned))
            .or_else(|| number.as_f64().map(f64_to_u64))
            .ok_or_else(|| InteropError::type_error("Expected unsigned integer argument")),
        Value::String(text) => text.parse::<u64>().map_err(|_| {
            InteropError::type_error(format!("Invalid unsigned 64-bit integer: {text}"))
        }),
        Value::Bool(flag) => Ok(u64::from(*flag)),
        _ => Err(InteropError::type_error(
            "Expected unsigned integer argument",
        )),
    }
}

fn parse_f64_json(value: &Value) -> Result<f64, InteropError> {
    match value {
        Value::Number(number) => number
            .as_f64()
            .ok_or_else(|| InteropError::type_error("Expected floating-point argument")),
        Value::String(text) => match text.as_str() {
            "NaN" => Ok(f64::NAN),
            "Infinity" => Ok(f64::INFINITY),
            "-Infinity" => Ok(f64::NEG_INFINITY),
            _ => text
                .parse::<f64>()
                .map_err(|_| InteropError::type_error(format!("Invalid float argument: {text}"))),
        },
        _ => Err(InteropError::type_error("Expected floating-point argument")),
    }
}

fn float_to_json(value: f64) -> Value {
    serde_json::Number::from_f64(value).map_or_else(
        || {
            if value.is_nan() {
                Value::String("NaN".to_owned())
            } else if value.is_sign_positive() {
                Value::String("Infinity".to_owned())
            } else {
                Value::String("-Infinity".to_owned())
            }
        },
        Value::Number,
    )
}

/// Encodes a JSON value into a single 64-bit general-purpose or XMM register word.
fn parse_arg_word(ffi_type: FfiType, value: &Value) -> Result<u64, InteropError> {
    match ffi_type {
        FfiType::Void => Ok(0),
        FfiType::Bool => {
            let flag = value
                .as_bool()
                .unwrap_or_else(|| value.as_i64().is_some_and(|number| number != 0));
            Ok(u64::from(flag))
        }
        FfiType::I8 => {
            let byte = i8::from_le_bytes([parse_i64_json(value)?.to_le_bytes()[0]]);
            Ok(i64::from(byte).cast_unsigned())
        }
        FfiType::U8 => Ok(u64::from(parse_u64_json(value)?.to_le_bytes()[0])),
        FfiType::I16 => {
            let bytes = parse_i64_json(value)?.to_le_bytes();
            let short = i16::from_le_bytes([bytes[0], bytes[1]]);
            Ok(i64::from(short).cast_unsigned())
        }
        FfiType::U16 => {
            let bytes = parse_u64_json(value)?.to_le_bytes();
            Ok(u64::from(u16::from_le_bytes([bytes[0], bytes[1]])))
        }
        FfiType::I32 => {
            let bytes = parse_i64_json(value)?.to_le_bytes();
            let word = i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
            Ok(i64::from(word).cast_unsigned())
        }
        FfiType::U32 => {
            let bytes = parse_u64_json(value)?.to_le_bytes();
            Ok(u64::from(u32::from_le_bytes([
                bytes[0], bytes[1], bytes[2], bytes[3],
            ])))
        }
        FfiType::I64 => Ok(parse_i64_json(value)?.cast_unsigned()),
        FfiType::U64 => parse_u64_json(value),
        FfiType::Isize => {
            let signed = parse_i64_json(value)?;
            let _ = isize::try_from(signed)
                .map_err(|_| InteropError::type_error("isize argument out of range"))?;
            Ok(signed.cast_unsigned())
        }
        FfiType::Usize => {
            let unsigned = parse_u64_json(value)?;
            let narrow = usize::try_from(unsigned)
                .map_err(|_| InteropError::type_error("usize argument out of range"))?;
            u64::try_from(narrow)
                .map_err(|_| InteropError::type_error("usize argument out of range"))
        }
        FfiType::F32 => Ok(u64::from(f64_to_f32(parse_f64_json(value)?).to_bits())),
        FfiType::F64 => Ok(parse_f64_json(value)?.to_bits()),
        FfiType::Pointer | FfiType::Buffer | FfiType::CString => {
            u64::try_from(parse_pointer_json(value)?)
                .map_err(|_| InteropError::type_error("Pointer address exceeds 64 bits"))
        }
    }
}

/// Decodes a raw 64-bit register word into its JSON wire representation.
///
/// # Safety
///
/// When `ffi_type` is [`FfiType::CString`], a non-zero `raw_word` must point to a valid
/// NUL-terminated C string.
unsafe fn decode_register_to_json(ffi_type: FfiType, raw_word: u64) -> Value {
    let bytes = raw_word.to_le_bytes();
    match ffi_type {
        FfiType::Void => Value::Null,
        FfiType::Bool => Value::Bool((raw_word & 0xff) != 0),
        FfiType::I8 => json!(i8::from_le_bytes([bytes[0]])),
        FfiType::U8 => json!(bytes[0]),
        FfiType::I16 => json!(i16::from_le_bytes([bytes[0], bytes[1]])),
        FfiType::U16 => json!(u16::from_le_bytes([bytes[0], bytes[1]])),
        FfiType::I32 => json!(i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])),
        FfiType::U32 => json!(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])),
        FfiType::I64 => Value::String(raw_word.cast_signed().to_string()),
        FfiType::U64 => Value::String(raw_word.to_string()),
        FfiType::Isize => Value::String(
            isize::try_from(raw_word.cast_signed())
                .unwrap_or(0)
                .to_string(),
        ),
        FfiType::Usize => Value::String(usize::try_from(raw_word).unwrap_or(0).to_string()),
        FfiType::F32 => float_to_json(f64::from(f32::from_bits(u32::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ])))),
        FfiType::F64 => float_to_json(f64::from_bits(raw_word)),
        FfiType::Pointer | FfiType::Buffer => {
            if raw_word == 0 {
                Value::Null
            } else {
                Value::String(usize::try_from(raw_word).unwrap_or(0).to_string())
            }
        }
        FfiType::CString => {
            if raw_word == 0 {
                Value::Null
            } else {
                let address = usize::try_from(raw_word).unwrap_or(0);
                // SAFETY: Caller guarantees non-null `cstring` points to a NUL-terminated string.
                let c_str = unsafe { CStr::from_ptr(address as *const std::ffi::c_char) };
                Value::String(c_str.to_string_lossy().into_owned())
            }
        }
    }
}

/// Converts JSON-encoded arguments from JavaScript into `PreparedArg` values ready for C-ABI invocation.
pub fn prepare_arguments(
    parameter_types: &[FfiType],
    raw_args: &[Value],
) -> Result<Vec<PreparedArg>, InteropError> {
    if parameter_types.len() != raw_args.len() {
        return Err(InteropError::type_error(format!(
            "FFI argument count mismatch: expected {}, received {}",
            parameter_types.len(),
            raw_args.len()
        )));
    }

    let mut prepared = Vec::with_capacity(parameter_types.len());
    for (&param_type, raw_value) in parameter_types.iter().zip(raw_args.iter()) {
        let entry = match param_type {
            FfiType::Void => {
                return Err(InteropError::type_error(
                    "FFI parameter cannot have type 'void'",
                ));
            }
            FfiType::CString => {
                if raw_value.is_null() {
                    PreparedArg::CString(None)
                } else {
                    let text = raw_value.as_str().ok_or_else(|| {
                        InteropError::type_error("FFI cstring argument must be a string or null")
                    })?;
                    let c_string = CString::new(text).map_err(|_| {
                        InteropError::range_error(
                            "FFI cstring argument cannot contain interior NUL bytes",
                        )
                    })?;
                    PreparedArg::CString(Some(c_string))
                }
            }
            other if other.is_float() => PreparedArg::Float(parse_arg_word(other, raw_value)?),
            other => PreparedArg::Integer(parse_arg_word(other, raw_value)?),
        };
        prepared.push(entry);
    }
    Ok(prepared)
}

/// Invokes a raw C function pointer with dynamically prepared arguments and returns the JSON value.
///
/// # Safety
/// `fn_ptr` must be a valid C function pointer matching `parameter_types` and `result_type`.
pub unsafe fn invoke_c_function(
    fn_ptr: usize,
    parameter_types: &[FfiType],
    result_type: FfiType,
    prepared_args: &mut [PreparedArg],
) -> Result<Value, InteropError> {
    if fn_ptr == 0 {
        return Err(InteropError::new(
            "FFIError",
            "Cannot invoke a null function pointer",
        ));
    }

    #[cfg(all(target_arch = "x86_64", unix))]
    {
        let mut gprs = [0u64; 6];
        let mut xmms = [0u64; 8];
        let mut gpr_count = 0usize;
        let mut xmm_count = 0usize;
        let mut stack_args: Vec<u64> = Vec::new();

        for (param_type, arg) in parameter_types.iter().zip(prepared_args.iter_mut()) {
            let (is_float, raw_word) = match arg {
                PreparedArg::Integer(word) => (false, *word),
                PreparedArg::Float(bits) => (true, *bits),
                PreparedArg::CString(maybe_cstr) => {
                    let ptr = maybe_cstr
                        .as_ref()
                        .map_or(0usize, |cstr| cstr.as_ptr() as usize);
                    (false, ptr as u64)
                }
            };
            debug_assert_eq!(is_float, param_type.is_float());

            if is_float {
                if xmm_count < 8 {
                    xmms[xmm_count] = raw_word;
                    xmm_count += 1;
                } else {
                    stack_args.push(raw_word);
                }
            } else if gpr_count < 6 {
                gprs[gpr_count] = raw_word;
                gpr_count += 1;
            } else {
                stack_args.push(raw_word);
            }
        }

        // System V AMD64: `%al` holds the number of XMM registers used for variadic calls (<= 8).
        let mut io_registers = [xmm_count as u64, 0u64];
        unsafe {
            sysv_x86_64_call(
                fn_ptr,
                gprs.as_ptr(),
                xmms.as_ptr(),
                stack_args.as_ptr(),
                stack_args.len(),
                io_registers.as_mut_ptr(),
            );
        }
        let raw_word = if result_type.is_float() {
            io_registers[1]
        } else {
            io_registers[0]
        };
        Ok(unsafe { decode_register_to_json(result_type, raw_word) })
    }

    #[cfg(not(all(target_arch = "x86_64", unix)))]
    {
        let _ = (fn_ptr, parameter_types, result_type, prepared_args);
        Err(InteropError::new(
            "UnsupportedPlatformError",
            "ttunlov:io/ffi dynamic invocation is currently supported on x86-64 Linux and macOS",
        ))
    }
}

#[cfg(all(target_arch = "x86_64", unix))]
#[unsafe(naked)]
unsafe extern "C" fn sysv_x86_64_call(
    _fn_ptr: usize,
    _gprs_ptr: *const u64,
    _xmms_ptr: *const u64,
    _stack_args_ptr: *const u64,
    _stack_args_count: usize,
    _io_registers: *mut u64,
) {
    // Entry: rsp % 16 == 8.
    // 5 pushes (rbp, r12, r13, r14, r15) -> rsp % 16 == 0.
    // Arguments: rdi=fn_ptr, rsi=gprs_ptr, rdx=xmms_ptr, rcx=stack_args_ptr,
    //            r8=stack_args_count, r9=io_registers ([in: xmm_count, out: raw_rax, raw_xmm0]).
    core::arch::naked_asm!(
        "push rbp",
        "mov rbp, rsp",
        "push r12",
        "push r13",
        "push r14",
        "push r15",
        "mov r12, rdi",
        "mov r13, rsi",
        "mov r14, rdx",
        "mov r15, r9",
        "test r8, 1",
        "jz 2f",
        "sub rsp, 8",
        "2:",
        "test r8, r8",
        "jz 4f",
        "mov rax, r8",
        "3:",
        "dec rax",
        "push qword ptr [rcx + rax * 8]",
        "test rax, rax",
        "jnz 3b",
        "4:",
        "movsd xmm0, qword ptr [r14 + 0]",
        "movsd xmm1, qword ptr [r14 + 8]",
        "movsd xmm2, qword ptr [r14 + 16]",
        "movsd xmm3, qword ptr [r14 + 24]",
        "movsd xmm4, qword ptr [r14 + 32]",
        "movsd xmm5, qword ptr [r14 + 40]",
        "movsd xmm6, qword ptr [r14 + 48]",
        "movsd xmm7, qword ptr [r14 + 56]",
        "mov rdi, qword ptr [r13 + 0]",
        "mov rsi, qword ptr [r13 + 8]",
        "mov rdx, qword ptr [r13 + 16]",
        "mov rcx, qword ptr [r13 + 24]",
        "mov r8,  qword ptr [r13 + 32]",
        "mov r9,  qword ptr [r13 + 40]",
        "mov rax, qword ptr [r15 + 0]",
        "call r12",
        "mov qword ptr [r15 + 0], rax",
        "movsd qword ptr [r15 + 8], xmm0",
        "lea rsp, [rbp - 32]",
        "pop r15",
        "pop r14",
        "pop r13",
        "pop r12",
        "pop rbp",
        "ret",
    );
}

/// Registered metadata for an active JS-to-C callback slot.
#[derive(Clone, Debug)]
struct CallbackSlotEntry {
    callback_id: u64,
    parameters: Vec<FfiType>,
    result: FfiType,
}

static CALLBACK_SLOTS: LazyLock<Mutex<[Option<CallbackSlotEntry>; MAX_CALLBACK_SLOTS]>> =
    LazyLock::new(|| Mutex::new([const { None }; MAX_CALLBACK_SLOTS]));

/// Allocates a static W^X-safe C callback trampoline slot and returns its raw function pointer.
pub fn allocate_callback_slot(
    callback_id: u64,
    parameters: Vec<FfiType>,
    result: FfiType,
) -> Result<(usize, usize), InteropError> {
    #[cfg(all(target_arch = "x86_64", unix))]
    {
        let mut slots = lock_unpoisoned(&CALLBACK_SLOTS);
        for (slot_index, slot) in slots.iter_mut().enumerate() {
            if slot.is_none() {
                *slot = Some(CallbackSlotEntry {
                    callback_id,
                    parameters,
                    result,
                });
                let fn_ptr = TRAMPOLINE_TABLE[slot_index] as usize;
                return Ok((slot_index, fn_ptr));
            }
        }
        Err(InteropError::new(
            "FFIError",
            format!("Maximum concurrent FFI callbacks ({MAX_CALLBACK_SLOTS}) exceeded"),
        ))
    }

    #[cfg(not(all(target_arch = "x86_64", unix)))]
    {
        let _ = (callback_id, parameters, result);
        Err(InteropError::new(
            "UnsupportedPlatformError",
            "ttunlov:io/ffi callbacks are currently supported on x86-64 Linux and macOS",
        ))
    }
}

/// Releases a previously allocated callback trampoline slot.
pub fn release_callback_slot(slot_index: usize) {
    if slot_index >= MAX_CALLBACK_SLOTS {
        return;
    }
    let mut slots = lock_unpoisoned(&CALLBACK_SLOTS);
    slots[slot_index] = None;
}

#[cfg(all(target_arch = "x86_64", unix))]
extern "C" fn dispatch_callback_slot(
    slot_index: usize,
    gprs_ptr: *const u64,
    xmms_ptr: *const u64,
    out_xmm0: *mut u64,
) -> u64 {
    let entry = {
        let slots = lock_unpoisoned(&CALLBACK_SLOTS);
        slots.get(slot_index).and_then(Clone::clone)
    };
    let Some(entry) = entry else {
        return 0;
    };

    // SAFETY: `common_callback_trampoline` allocates `[u64; 6]` and `[u64; 8]` on the stack.
    let gprs = unsafe { core::slice::from_raw_parts(gprs_ptr, 6) };
    let xmms = unsafe { core::slice::from_raw_parts(xmms_ptr, 8) };

    let mut gpr_idx = 0usize;
    let mut xmm_idx = 0usize;
    let mut js_args = Vec::with_capacity(entry.parameters.len());
    for &param_type in &entry.parameters {
        let raw_word = if param_type.is_float() {
            let word = xmms.get(xmm_idx).copied().unwrap_or(0);
            xmm_idx += 1;
            word
        } else {
            let word = gprs.get(gpr_idx).copied().unwrap_or(0);
            gpr_idx += 1;
            word
        };
        // SAFETY: C caller upholds the declared parameter signature for this callback slot.
        js_args.push(unsafe { decode_register_to_json(param_type, raw_word) });
    }

    let Ok(return_value) = invoke_sync_callback::<Value>(
        CALLBACK_DISPATCHER_NAME,
        &json!({
            "callbackId": entry.callback_id,
            "args": js_args,
        }),
    ) else {
        return 0;
    };

    let word = parse_arg_word(entry.result, &return_value).unwrap_or(0);
    let (raw_rax, raw_xmm0) = if entry.result.is_float() {
        (0, word)
    } else {
        (word, 0)
    };
    // SAFETY: `out_xmm0` points to a stack `u64` slot owned by `common_callback_trampoline`.
    unsafe {
        *out_xmm0 = raw_xmm0;
    }
    raw_rax
}

#[cfg(all(target_arch = "x86_64", unix))]
#[unsafe(naked)]
unsafe extern "C" fn common_callback_trampoline() {
    // Stack layout on entry from trampoline_N: return address is at [rsp], so rsp % 16 == 8.
    // Subtract 120 bytes (15 * 8) -> rsp % 16 == 0 (16-byte aligned for `call dispatch_callback_slot`):
    //   [rsp +  0 ..  48]: gprs[0..6]
    //   [rsp + 48 .. 112]: xmms[0..8]
    //   [rsp + 112 .. 120]: out_xmm0
    core::arch::naked_asm!(
        "sub rsp, 120",
        "mov qword ptr [rsp + 0],  rdi",
        "mov qword ptr [rsp + 8],  rsi",
        "mov qword ptr [rsp + 16], rdx",
        "mov qword ptr [rsp + 24], rcx",
        "mov qword ptr [rsp + 32], r8",
        "mov qword ptr [rsp + 40], r9",
        "movsd qword ptr [rsp + 48],  xmm0",
        "movsd qword ptr [rsp + 56],  xmm1",
        "movsd qword ptr [rsp + 64],  xmm2",
        "movsd qword ptr [rsp + 72],  xmm3",
        "movsd qword ptr [rsp + 80],  xmm4",
        "movsd qword ptr [rsp + 88],  xmm5",
        "movsd qword ptr [rsp + 96],  xmm6",
        "movsd qword ptr [rsp + 104], xmm7",
        "mov qword ptr [rsp + 112], 0",
        "mov rdi, r10",            // slot_index
        "lea rsi, [rsp + 0]",      // gprs_ptr
        "lea rdx, [rsp + 48]",     // xmms_ptr
        "lea rcx, [rsp + 112]",    // out_xmm0
        "call {dispatch}",
        "movsd xmm0, qword ptr [rsp + 112]",
        "add rsp, 120",
        "ret",
        dispatch = sym dispatch_callback_slot,
    );
}

#[cfg(all(target_arch = "x86_64", unix))]
macro_rules! define_trampolines {
    ($($index:literal => $name:ident),* $(,)?) => {
        $(
            #[unsafe(naked)]
            unsafe extern "C" fn $name() {
                core::arch::naked_asm!(
                    concat!("mov r10, ", stringify!($index)),
                    "jmp {common}",
                    common = sym common_callback_trampoline,
                );
            }
        )*

        const TRAMPOLINE_TABLE: [unsafe extern "C" fn(); MAX_CALLBACK_SLOTS] = [
            $($name),*
        ];
    };
}

#[cfg(all(target_arch = "x86_64", unix))]
define_trampolines!(
    0 => trampoline_0, 1 => trampoline_1, 2 => trampoline_2, 3 => trampoline_3,
    4 => trampoline_4, 5 => trampoline_5, 6 => trampoline_6, 7 => trampoline_7,
    8 => trampoline_8, 9 => trampoline_9, 10 => trampoline_10, 11 => trampoline_11,
    12 => trampoline_12, 13 => trampoline_13, 14 => trampoline_14, 15 => trampoline_15,
    16 => trampoline_16, 17 => trampoline_17, 18 => trampoline_18, 19 => trampoline_19,
    20 => trampoline_20, 21 => trampoline_21, 22 => trampoline_22, 23 => trampoline_23,
    24 => trampoline_24, 25 => trampoline_25, 26 => trampoline_26, 27 => trampoline_27,
    28 => trampoline_28, 29 => trampoline_29, 30 => trampoline_30, 31 => trampoline_31,
    32 => trampoline_32, 33 => trampoline_33, 34 => trampoline_34, 35 => trampoline_35,
    36 => trampoline_36, 37 => trampoline_37, 38 => trampoline_38, 39 => trampoline_39,
    40 => trampoline_40, 41 => trampoline_41, 42 => trampoline_42, 43 => trampoline_43,
    44 => trampoline_44, 45 => trampoline_45, 46 => trampoline_46, 47 => trampoline_47,
    48 => trampoline_48, 49 => trampoline_49, 50 => trampoline_50, 51 => trampoline_51,
    52 => trampoline_52, 53 => trampoline_53, 54 => trampoline_54, 55 => trampoline_55,
    56 => trampoline_56, 57 => trampoline_57, 58 => trampoline_58, 59 => trampoline_59,
    60 => trampoline_60, 61 => trampoline_61, 62 => trampoline_62, 63 => trampoline_63,
);
