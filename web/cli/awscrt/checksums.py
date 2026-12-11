"""CRC checksums in pure Python. Slow, but correct; the real build would use Rust wasm."""
import zlib

from awscrt import _missing


def crc32(data, previous_crc32=0):
    return zlib.crc32(data, previous_crc32) & 0xFFFFFFFF


def _table(poly, bits):
    mask = (1 << bits) - 1
    table = []
    for i in range(256):
        c = i
        for _ in range(8):
            c = (c >> 1) ^ poly if c & 1 else c >> 1
        table.append(c & mask)
    return table


_CRC32C = _table(0x82F63B78, 32)
_CRC64NVME = _table(0x9A6C9329AC4BC9B5, 64)


def crc32c(data, previous_crc32c=0):
    c = previous_crc32c ^ 0xFFFFFFFF
    for b in data:
        c = _CRC32C[(c ^ b) & 0xFF] ^ (c >> 8)
    return c ^ 0xFFFFFFFF


def crc64nvme(data, previous_crc64=0):
    mask = 0xFFFFFFFFFFFFFFFF
    c = previous_crc64 ^ mask
    for b in data:
        c = _CRC64NVME[(c ^ b) & 0xFF] ^ (c >> 8)
    return c ^ mask


__getattr__ = _missing("checksums")
