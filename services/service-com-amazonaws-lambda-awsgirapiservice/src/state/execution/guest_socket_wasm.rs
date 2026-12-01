// SPDX-License-Identifier: CC0-1.0

//! WASM SPIKE: the browser build opens no data plane and has no socket, so every stream
//! socket a handler opens is refused, as a host with nothing listening refuses it, and a
//! datagram reaches nothing. A NAME still resolves the way `guest_socket.rs` resolves it
//! (`super::guest_resolver`). The public surface matches `guest_socket.rs`, and
//! `STREAM_SOURCE` is copied from it.

use ::std::time::Duration;

use ::serde_json::{json, Value};
use ::service_common::authoritative_dns::AuthoritativeDnsPlane;
use ::tokio::runtime::Handle;

use super::aws_api::DialablePlanes;
use super::vpc_network::VpcAttachment;

/// See `guest_socket.rs`.
const ECONNREFUSED: i32 = 111;
/// See `guest_socket.rs`.
const EAI_NONAME: i32 = -2;

/// See `guest_socket.rs`. The same fields; only `inside` and `served` are read here.
#[derive(Clone, Copy, Default)]
pub struct Reachable<'a> {
    /// See `guest_socket.rs`. Always `None` in the browser build.
    pub dialing: Option<&'a DialablePlanes>,
    /// See `guest_socket.rs`.
    pub served: Option<&'a AuthoritativeDnsPlane>,
    /// See `guest_socket.rs`.
    pub inside: Option<&'a VpcAttachment>,
    /// See `guest_socket.rs`. Never dialled here.
    pub api: Option<&'a super::guest_service_endpoint::ApiEndpoint>,
}

/// See `guest_socket.rs`. Holds nothing here.
#[derive(Debug, Default)]
pub struct Sockets;

impl Sockets {
    /// A name is resolved as `guest_socket.rs` resolves it; every other call is refused, since
    /// there is no connection to make.
    pub fn answered(
        &self,
        reach: Reachable<'_>,
        _runtime: &Handle,
        verb: &str,
        document: &str,
        _within: Duration,
    ) -> String {
        if verb == "resolve" {
            let host = ::serde_json::from_str::<Value>(document)
                .ok()
                .and_then(|asked| asked.get("host").and_then(Value::as_str).map(str::to_string))
                .unwrap_or_default();
            let resolved =
                super::guest_resolver::resolution_of(reach.inside, reach.served, host.trim());
            if resolved.addresses.is_empty() {
                return json!({
                    "error": {
                        "kind": "name",
                        "errno": EAI_NONAME,
                        "message": "Name or service not known",
                    }
                })
                .to_string();
            }
            let answered: Vec<Value> = resolved
                .addresses
                .iter()
                .map(|address| {
                    json!({
                        "address": address.to_string(),
                        "family": if address.is_ipv4() { "inet" } else { "inet6" },
                    })
                })
                .collect();
            return json!({
                "addresses": answered,
                "canonical": resolved.canonical,
                "aliases": resolved.aliases,
            })
            .to_string();
        }
        json!({
            "error": {
                "kind": "refused",
                "errno": ECONNREFUSED,
                "message": "Connection refused",
            }
        })
        .to_string()
    }

    /// Nothing is held, so nothing is released.
    pub fn release(&self) {}

    /// No connection is ever open.
    #[must_use]
    pub fn open(&self) -> usize {
        0
    }
}

/// See `guest_socket.rs`.
pub const STREAM_SOURCE: &str = r#"

# ---------------------------------------------------------------------------
# The STREAM sockets of this runtime, and the connections the host holds for them.
#
# A connection is opened to an address this emulator serves a resource's own data plane at —
# the `host:port` the owning service published for a client to dial — and carries the bytes
# of whatever protocol that plane speaks on it. An address this emulator serves nothing at is
# answered the way a host answers one.

import base64 as _base64
import io as _io

import _lambda_pipes as _pipes

# The numbers a host answers these failures with, which a program reads off `errno`.
_EBADF = 9
_EAGAIN = 11
_EPIPE = 32
_ECONNRESET = 104
_EISCONN = 106
_ENOTCONN = 107
_ETIMEDOUT = 110
_ECONNREFUSED = 111
# `EAI_NONAME`: a name the resolver holds nothing for.
_EAI_NONAME = -2

# The ports a service NAME stands for, for a caller that passes one where a port goes. Only
# the two a client of a data plane names; any other name has no number here.
_SERVICE_PORTS = {"http": 80, "https": 443}


class _TlsFailed(OSError):
    """A TLS handshake or session failure, which the `ssl` module raises as its own error."""


def _stream_asked(verb, document):
    """One call on a connection, with a failure raised as the error a host answers."""
    answered = _json.loads(_host.net(verb, _json.dumps(document)))
    failed = answered.get("error")
    if failed:
        raise _stream_failure(failed)
    return answered


def _stream_failure(failed):
    """The exception one failure of this seam is, as a program catches it."""
    kind = failed.get("kind") or ""
    number = failed.get("errno")
    message = failed.get("message") or ""
    if kind == "name":
        return gaierror(number, message) if number is not None else gaierror(message)
    if kind == "timeout":
        return timeout(message)
    if kind == "refused":
        return ConnectionRefusedError(number, message)
    if kind == "reset":
        return ConnectionResetError(number, message)
    if kind == "wouldblock":
        return BlockingIOError(number or _EAGAIN, message)
    if kind == "tls":
        return _TlsFailed(message)
    if number is not None:
        return error(number, message)
    return error(message)


def _stream_port(port):
    """The port number a caller named, as a number or as a service name."""
    if port is None or port == "":
        return 0
    if isinstance(port, (bytes, bytearray)):
        port = bytes(port).decode("utf-8", "replace")
    if isinstance(port, str):
        if port.isdigit():
            return int(port)
        named = _SERVICE_PORTS.get(port.lower())
        if named is None:
            raise gaierror(_EAI_NONAME, "Servname not supported for ai_socktype")
        return named
    try:
        port = int(port)
    except (TypeError, ValueError):
        raise error("a connection is opened to a port") from None
    if not 0 <= port <= 65535:
        raise OverflowError("port must be 0-65535.")
    return port


def _stream_endpoint(address):
    """The `(host, port)` one address names, as a stream socket is connected to."""
    if not isinstance(address, (tuple, list)) or len(address) < 2:
        raise error("a stream socket is connected to a (host, port) address")
    host = address[0]
    if isinstance(host, (bytes, bytearray)):
        host = bytes(host).decode("utf-8", "replace")
    return str("" if host is None else host), _stream_port(address[1])


def _stream_seconds(value):
    """The timeout one call carries, in seconds, or `None` for a call that names none."""
    if value is None:
        return None
    try:
        seconds = float(value)
    except (TypeError, ValueError):
        return None
    return seconds if seconds > 0 else None


def _stream_handle(sock):
    """The connection one socket holds, or the error a socket holding none answers."""
    if sock._closed:
        raise error(_EBADF, "Bad file descriptor")
    if sock._handle is None:
        raise error(_ENOTCONN, "Transport endpoint is not connected")
    return sock._handle


def _stream_connect(sock, address):
    """Open the connection: the whole of what a stream socket's `connect` is."""
    host, port = _stream_endpoint(address)
    if sock._closed:
        raise error(_EBADF, "Bad file descriptor")
    if sock._handle is not None:
        raise error(_EISCONN, "Transport endpoint is already connected")
    answered = _stream_asked(
        "connect",
        {"host": host, "port": port, "timeout": _stream_seconds(sock._timeout)},
    )
    sock._handle = answered["handle"]
    sock._peer = (answered["peerHost"], answered["peerPort"])
    # The address the connection LEAVES from, as the host's own route lookup answered it: the
    # private address of the interface the function's VPC attachment holds, or this machine's
    # own interface for a plane served in this process. A destination there is no source for
    # leaves the socket bound to nothing.
    source = answered.get("sourceHost")
    if source:
        sock._source = (source, int(answered.get("sourcePort") or 0))
    return None


def _stream_bytes(data):
    if isinstance(data, (bytes, bytearray, memoryview)):
        return bytes(data)
    if isinstance(data, str):
        raise TypeError("a bytes-like object is required, not 'str'")
    return bytes(data)


def _stream_send(sock, data):
    """Write `data` on the connection, whole: the host carries it and reports what it wrote."""
    handle = _stream_handle(sock)
    payload = _stream_bytes(data)
    if not payload:
        return 0
    answered = _stream_asked(
        "send",
        {
            "handle": handle,
            "data": _base64.b64encode(payload).decode("ascii"),
            "timeout": _stream_seconds(sock._timeout),
        },
    )
    return int(answered.get("sent") or 0)


def _stream_blocking(sock):
    """Whether a call on this socket WAITS for its answer.

    A socket a program put in NON-BLOCKING mode (`setblocking(False)`, or a timeout of zero)
    does not wait: a call on it is answered with what the socket has, or with the error a
    non-blocking call that has nothing to answer raises. Every other socket waits — as long as
    its own timeout allows, and the runtime bounds that by what is left of the invocation.
    """
    return sock._timeout != 0.0


def _stream_recv(sock, size):
    """Read what has arrived, up to `size` bytes. An empty answer is the peer's end of file."""
    handle = _stream_handle(sock)
    try:
        size = int(size)
    except (TypeError, ValueError):
        raise error("the number of bytes to read is a number") from None
    if size < 0:
        raise ValueError("negative buffersize in recv")
    if size == 0:
        return b""
    answered = _stream_asked(
        "recv",
        {
            "handle": handle,
            "size": size,
            "timeout": _stream_seconds(sock._timeout),
            "blocking": _stream_blocking(sock),
        },
    )
    return _base64.b64decode(answered.get("data") or "")


def _stream_ready(handles, seconds, waiting):
    """Which of `handles` have something for a read: the bytes their plane wrote standing on
    them, the end of file it closed its end with, or the failure a gone connection raises.

    `waiting` asks the host to WAIT for the first of them, no longer than `seconds`. Such a
    wait can really end: the plane at the other end of these connections is served beside this
    invocation, so it writes while the guest waits.
    """
    answered = _stream_asked(
        "ready",
        {"handles": list(handles), "timeout": seconds, "wait": bool(waiting)},
    )
    return list(answered.get("ready") or ())


class _Descriptor(object):
    """The DESCRIPTOR one socket of this invocation is watched by.

    A program that multiplexes its connections registers each socket with the waiting
    interface, which reads the socket's descriptor off `fileno()` and asks this environment's
    own descriptor table what that descriptor has (`_lambda_pipes`, where the connected pairs
    a run opens in process are held too). So a socket of this runtime holds one of those
    descriptors, and the readings the waiting interface takes off it are these.

    Nothing here invents readiness: a stream socket is readable when the bytes its plane wrote
    are standing on its connection or the plane has closed it, and a datagram socket when a
    reply it has not read yet has arrived.
    """

    def __init__(self, sock):
        self._sock = sock
        self._fd = _pipes.attach(self)

    def fileno(self):
        """The descriptor this socket is watched by, and -1 once it has given it up."""
        return -1 if self._fd is None else self._fd

    def release(self):
        """Give this descriptor back to the table, and answer what it was."""
        held = self.fileno()
        if self._fd is not None:
            _pipes.detach(self._fd)
            self._fd = None
        return held

    def stale(self):
        """Whether the socket this descriptor was handed to is closed, which is what lets the
        table reclaim a descriptor a program never gave back."""
        return bool(self._sock._closed)

    def handle(self):
        """The connection this descriptor's socket holds, which is what a wait names; `None`
        for a socket holding none and for a datagram socket, which holds no connection."""
        sock = self._sock
        if sock._closed or not sock._is_stream():
            return None
        return sock._handle

    def readable(self):
        sock = self._sock
        if sock._closed:
            return False
        if not sock._is_stream():
            return bool(sock._arrived)
        if sock._handle is None:
            return False
        return bool(_stream_ready([sock._handle], 0.0, False))

    def writable(self):
        """Whether a write on this socket would not wait.

        A connection of this runtime is carried by the host as the call is made, and a write on
        a socket holding none is answered where it is made rather than waiting — so an open
        socket takes a write, and one a program closed takes none.
        """
        return not self._sock._closed


def _stream_wait(fds, seconds):
    """Wait until one of the STREAM SOCKETS among `fds` has something for a read.

    This is what the waiting interface calls for the descriptors it is watching
    (`_lambda_pipes.wait`): the sockets among them are waited on together, so a wait ends as
    soon as the first of them has something. `False` where none of them is a socket holding a
    connection, which leaves the wait to whatever else is watching.
    """
    handles = []
    for fd in fds:
        holder = _pipes.held(fd)
        if isinstance(holder, _Descriptor):
            handle = holder.handle()
            if handle is not None and handle not in handles:
                handles.append(handle)
    if not handles:
        return False
    _stream_ready(handles, seconds, True)
    return True


_pipes.register_waiter(_stream_wait)


def _stream_recv_into(sock, buffer, nbytes=None):
    view = memoryview(buffer)
    size = len(view) if not nbytes else min(int(nbytes), len(view))
    data = _stream_recv(sock, size)
    view[: len(data)] = data
    return len(data)


def _stream_close(sock):
    """Close the connection. A socket that holds none closes nothing and raises nothing."""
    handle = sock._handle
    sock._handle = None
    sock._peer = None
    sock._source = None
    if handle is None:
        return None
    try:
        _stream_asked("close", {"handle": handle})
    except OSError:
        return None
    return None


def _stream_shutdown(sock, how):
    _stream_asked("shutdown", {"handle": _stream_handle(sock), "how": int(how)})
    return None


def _stream_tls(sock, server_hostname):
    """Negotiate a TLS session on the connection, and answer what it negotiated."""
    return _stream_asked(
        "tls",
        {
            "handle": _stream_handle(sock),
            "timeout": _stream_seconds(sock._timeout),
        },
    )


def _stream_untls(sock):
    """Close the TLS session and leave the connection in the clear."""
    return _stream_asked("untls", {"handle": _stream_handle(sock)})


class _SocketIO(_io.RawIOBase):
    """The raw reading and writing of one socket, which `makefile`'s buffers are built on."""

    def __init__(self, sock, mode):
        _io.RawIOBase.__init__(self)
        self._socket = sock
        self._stream_mode = mode

    def readinto(self, buffer):
        view = memoryview(buffer)
        data = self._socket.recv(len(view))
        view[: len(data)] = data
        return len(data)

    def write(self, data):
        return self._socket.send(bytes(data))

    def readable(self):
        return "r" in self._stream_mode

    def writable(self):
        return "w" in self._stream_mode

    def seekable(self):
        return False

    def fileno(self):
        return self._socket.fileno()

    @property
    def mode(self):
        return self._stream_mode + "b"


def _stream_makefile(sock, mode="r", buffering=None, encoding=None, errors=None, newline=None):
    """A file over the connection, as the standard library's own `makefile` builds one."""
    _stream_handle(sock)
    if set(mode) - set("rwb"):
        raise ValueError("invalid mode %r (only r, w, b allowed)" % (mode,))
    writing = "w" in mode
    reading = "r" in mode or not writing
    binary = "b" in mode
    raw = _SocketIO(sock, ("r" if reading else "") + ("w" if writing else ""))
    size = _io.DEFAULT_BUFFER_SIZE if buffering is None or buffering < 0 else int(buffering)
    if size == 0:
        if not binary:
            raise ValueError("unbuffered streams must be binary")
        return raw
    if reading and writing:
        buffered = _io.BufferedRWPair(raw, raw, size)
    elif reading:
        buffered = _io.BufferedReader(raw, size)
    else:
        buffered = _io.BufferedWriter(raw, size)
    if binary:
        return buffered
    return _io.TextIOWrapper(buffered, encoding, errors, newline)
"#;
