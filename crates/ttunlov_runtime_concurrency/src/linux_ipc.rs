//! Linux `AF_UNIX` `socketpair` and `SCM_RIGHTS` descriptor-passing IPC backend via `rustix`.

use std::io::{self, IoSlice, IoSliceMut};
use std::mem::MaybeUninit;
use std::sync::Mutex;
use std::sync::atomic::{AtomicI32, Ordering};

use rustix::fd::{AsRawFd, BorrowedFd, FromRawFd, IntoRawFd, OwnedFd};
use rustix::io::{Errno, FdFlags, fcntl_getfd, fcntl_setfd, read};
use rustix::net::{
    AddressFamily, RecvAncillaryBuffer, RecvAncillaryMessage, RecvFlags, SendAncillaryBuffer,
    SendAncillaryMessage, SendFlags, SocketFlags, SocketType, recvmsg, sendmsg, socketpair,
};
use ttunlov_host_runtime::lock_unpoisoned;

const MAX_CONTROL_FDS: usize = 8;
const HEADER_SIZE_BYTES: usize = 5;

/// Wire frame tag identifying the purpose of a message sent across a `fork()` IPC socket.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u8)]
pub enum IpcFrameKind {
    /// Direct parent-to-child or child-to-parent `postMessage` envelope JSON.
    WorkerMessage = 1,
    /// `BroadcastChannel` frame `{ "name": ..., "envelope": ... }`.
    Broadcast = 2,
    /// Request for the child process to terminate gracefully.
    Terminate = 3,
    /// Proxied `navigator.locks` RPC request from a `fork()` child to the parent coordinator.
    LockRequest = 4,
    /// Proxied `navigator.locks` RPC response from the parent coordinator to a `fork()` child.
    LockResponse = 5,
    /// Cross-process `localStorage` `StorageEvent` notification.
    StorageEvent = 6,
}

impl IpcFrameKind {
    /// Parses a raw wire tag byte into an [`IpcFrameKind`].
    #[must_use]
    pub const fn from_byte(tag: u8) -> Option<Self> {
        match tag {
            1 => Some(Self::WorkerMessage),
            2 => Some(Self::Broadcast),
            3 => Some(Self::Terminate),
            4 => Some(Self::LockRequest),
            5 => Some(Self::LockResponse),
            6 => Some(Self::StorageEvent),
            _ => None,
        }
    }
}

/// Decoded IPC frame together with any OS file descriptors transferred via `SCM_RIGHTS`.
#[derive(Debug)]
pub struct ReceivedIpcFrame {
    /// Logical frame category.
    pub kind: IpcFrameKind,
    /// Raw UTF-8 payload bytes.
    pub payload: Vec<u8>,
    /// File descriptors received alongside this frame (`SCM_RIGHTS` on Unix).
    pub file_descriptors: Vec<i32>,
}

/// Creates a connected Linux `AF_UNIX` `SOCK_STREAM` socketpair `(parent_fd, child_fd)`.
///
/// # Errors
///
/// Returns [`io::Error`] if `socketpair(2)` fails.
pub fn create_unix_socketpair() -> io::Result<(i32, i32)> {
    let (parent_socket, child_socket) = socketpair(
        AddressFamily::UNIX,
        SocketType::STREAM,
        SocketFlags::empty(),
        None,
    )?;
    Ok((parent_socket.into_raw_fd(), child_socket.into_raw_fd()))
}

/// Clears `FD_CLOEXEC` on `file_descriptor` so it survives `exec` into a `fork()` child.
///
/// # Errors
///
/// Returns [`io::Error`] if `fcntl(2)` fails.
pub fn clear_cloexec(file_descriptor: i32) -> io::Result<()> {
    // SAFETY: Caller supplies a valid open file descriptor borrowed only for this call.
    let borrowed = unsafe { BorrowedFd::borrow_raw(file_descriptor) };
    let flags = fcntl_getfd(borrowed)?;
    fcntl_setfd(borrowed, flags & !FdFlags::CLOEXEC)?;
    Ok(())
}

/// Closes a raw Unix file descriptor.
pub fn close_raw_fd(file_descriptor: i32) {
    if file_descriptor >= 0 {
        // SAFETY: Caller transfers ownership of `file_descriptor` to be closed.
        let _ = unsafe { OwnedFd::from_raw_fd(file_descriptor) };
    }
}

/// Linux `AF_UNIX` IPC transport supporting `SCM_RIGHTS` file-descriptor passing.
pub struct LinuxUnixIpcTransport {
    file_descriptor: AtomicI32,
    write_lock: Mutex<()>,
}

impl LinuxUnixIpcTransport {
    /// Wraps an already-open connected `AF_UNIX` socket descriptor.
    #[must_use]
    pub const fn from_raw_fd(file_descriptor: i32) -> Self {
        Self {
            file_descriptor: AtomicI32::new(file_descriptor),
            write_lock: Mutex::new(()),
        }
    }

    /// Sends a length-prefixed frame with optional ancillary OS file descriptors.
    ///
    /// # Errors
    ///
    /// Returns [`io::Error`] if writing to the underlying OS IPC channel fails.
    pub fn send_frame(
        &self,
        kind: IpcFrameKind,
        payload: &[u8],
        file_descriptors: &[i32],
    ) -> io::Result<()> {
        let _guard = lock_unpoisoned(&self.write_lock);
        let socket_fd = self.file_descriptor.load(Ordering::SeqCst);
        if socket_fd < 0 {
            return Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "IPC socket is closed",
            ));
        }
        let payload_len = u32::try_from(payload.len())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "IPC payload exceeds u32"))?;
        let mut frame = Vec::with_capacity(HEADER_SIZE_BYTES + payload.len());
        frame.push(kind as u8);
        frame.extend_from_slice(&payload_len.to_le_bytes());
        frame.extend_from_slice(payload);
        Self::send_all_with_fds(socket_fd, &frame, file_descriptors)
    }

    /// Receives the next length-prefixed frame (blocking until arrival or EOF).
    ///
    /// # Errors
    ///
    /// Returns [`io::Error`] on channel closure or framing error.
    pub fn recv_frame(&self) -> io::Result<ReceivedIpcFrame> {
        let socket_fd = self.file_descriptor.load(Ordering::SeqCst);
        if socket_fd < 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "IPC socket is closed",
            ));
        }
        // SAFETY: `socket_fd` is valid while held open by `self`.
        let socket = unsafe { BorrowedFd::borrow_raw(socket_fd) };
        let mut header = [0u8; HEADER_SIZE_BYTES];
        let mut io_slice = [IoSliceMut::new(&mut header)];
        let mut control_space =
            [MaybeUninit::<u8>::uninit(); rustix::cmsg_space!(ScmRights(MAX_CONTROL_FDS))];
        let mut ancillary = RecvAncillaryBuffer::new(&mut control_space);

        let received_header = recvmsg(socket, &mut io_slice, &mut ancillary, RecvFlags::empty())?;
        if received_header.bytes == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "AF_UNIX IPC peer closed",
            ));
        }
        if received_header.bytes < HEADER_SIZE_BYTES {
            Self::read_exact_bytes(socket_fd, &mut header[received_header.bytes..])?;
        }

        let mut file_descriptors = Vec::new();
        for message in ancillary.drain() {
            if let RecvAncillaryMessage::ScmRights(received_fds) = message {
                file_descriptors.extend(received_fds.map(IntoRawFd::into_raw_fd));
            }
        }

        let kind = IpcFrameKind::from_byte(header[0]).ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, "Invalid IPC frame tag byte")
        })?;
        let payload_len = u32::from_le_bytes([header[1], header[2], header[3], header[4]]) as usize;
        let mut payload = vec![0u8; payload_len];
        Self::read_exact_bytes(socket_fd, &mut payload)?;

        Ok(ReceivedIpcFrame {
            kind,
            payload,
            file_descriptors,
        })
    }

    /// Closes the underlying IPC descriptor idempotently.
    pub fn close(&self) {
        let existing_fd = self.file_descriptor.swap(-1, Ordering::SeqCst);
        if existing_fd >= 0 {
            // SAFETY: `existing_fd` was exclusively swapped out and has not been closed.
            let _ = unsafe { OwnedFd::from_raw_fd(existing_fd) }.as_raw_fd();
        }
    }

    fn send_all_with_fds(
        socket_fd: i32,
        buffer: &[u8],
        file_descriptors: &[i32],
    ) -> io::Result<()> {
        // SAFETY: `socket_fd` is valid for the duration of this synchronized send call.
        let socket = unsafe { BorrowedFd::borrow_raw(socket_fd) };
        let mut written = 0usize;
        let mut pending_fds = file_descriptors;

        while written < buffer.len() {
            let io_slice = [IoSlice::new(&buffer[written..])];
            let mut control_space =
                [MaybeUninit::<u8>::uninit(); rustix::cmsg_space!(ScmRights(MAX_CONTROL_FDS))];
            let mut ancillary = SendAncillaryBuffer::new(&mut control_space);

            let batch_count = pending_fds.len().min(MAX_CONTROL_FDS);
            let mut borrowed_fds = Vec::with_capacity(batch_count);
            for &raw_fd in &pending_fds[..batch_count] {
                // SAFETY: Caller guarantees `raw_fd` remains valid until `send_frame` returns.
                borrowed_fds.push(unsafe { BorrowedFd::borrow_raw(raw_fd) });
            }
            if !borrowed_fds.is_empty() {
                let _ = ancillary.push(SendAncillaryMessage::ScmRights(&borrowed_fds));
            }

            let sent = match sendmsg(socket, &io_slice, &mut ancillary, SendFlags::NOSIGNAL) {
                Ok(count) => count,
                Err(Errno::INTR) => continue,
                Err(error) => return Err(error.into()),
            };
            if sent == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::WriteZero,
                    "AF_UNIX sendmsg wrote 0 bytes",
                ));
            }
            written += sent;
            pending_fds = &pending_fds[batch_count..];
        }
        Ok(())
    }

    fn read_exact_bytes(socket_fd: i32, destination: &mut [u8]) -> io::Result<()> {
        // SAFETY: `socket_fd` is valid while held open by `self`.
        let socket = unsafe { BorrowedFd::borrow_raw(socket_fd) };
        let mut offset = 0usize;
        while offset < destination.len() {
            let bytes_read = match read(socket, &mut destination[offset..]) {
                Ok(count) => count,
                Err(Errno::INTR) => continue,
                Err(error) => return Err(error.into()),
            };
            if bytes_read == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "AF_UNIX IPC peer closed",
                ));
            }
            offset += bytes_read;
        }
        Ok(())
    }
}

impl Drop for LinuxUnixIpcTransport {
    fn drop(&mut self) {
        self.close();
    }
}
