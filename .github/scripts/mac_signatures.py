#!/usr/bin/env python3
"""Checks that the Mac programs and Apple Silicon libraries in a package carry a valid code signature.

    mac_signatures.py <rid> <package-name> <dir>

<rid> is osx-arm64 or osx-x64. <package-name> is used only in messages. <dir> holds api/ and cli/ as they will
be archived. Exits 0 when every checked file is signed and its page hashes match, 1 when any file fails (all are
printed), 2 on a usage error.

cli/trom and api/TeensyRom.Api are checked in both packages. In osx-arm64 every other Mach-O file under api/ and
cli/ is checked on its arm64 part as well. osx-x64 libraries are not checked: they ship unsigned upstream and
Intel Macs do not require signatures. A signature must end its file (or universal slice) and cover everything
before it. Ad-hoc and certificate signatures are both accepted; the signer is not verified.
"""
from __future__ import annotations

import hashlib
import os
import struct
import sys

MH_MAGIC_64 = b"\xcf\xfa\xed\xfe"
FAT_MAGIC = b"\xca\xfe\xba\xbe"
FAT_MAGIC_64 = b"\xca\xfe\xba\xbf"
MAX_FAT_ARCHS = 30  # Java class files share the CAFEBABE magic; a real universal binary has few slices.

CPU_TYPES = {"arm64": 0x0100000C, "x86_64": 0x01000007}
PACKAGE_ARCH = {"osx-arm64": "arm64", "osx-x64": "x86_64"}
PROGRAMS = ("cli/trom", "api/TeensyRom.Api")

LC_CODE_SIGNATURE = 0x1D
CSMAGIC_EMBEDDED_SIGNATURE = 0xFADE0CC0
CSMAGIC_CODEDIRECTORY = 0xFADE0C02
HASHES = {1: ("sha1", 20), 2: ("sha256", 32), 3: ("sha256", 20), 4: ("sha384", 48)}

DAMAGED = "the code signature is damaged"
PARSE_ERRORS = (struct.error, IndexError, ValueError)


def _kind(head: bytes) -> str | None:
    """Classifies the first 8 bytes of a file as a thin or universal Mach-O header, or None."""
    magic = head[:4]
    if magic == MH_MAGIC_64:
        return "thin"
    if magic in (FAT_MAGIC, FAT_MAGIC_64) and len(head) >= 8:
        (count,) = struct.unpack(">I", head[4:8])
        if 1 <= count <= MAX_FAT_ARCHS:
            return "fat" if magic == FAT_MAGIC else "fat64"
    return None


def _slices(data: memoryview) -> list[tuple[int, int, int]] | None:
    """Returns (cputype, offset, size) for each slice, or None when the data is not a Mach-O file."""
    kind = _kind(bytes(data[:8]))
    if kind is None:
        return None
    if kind == "thin":
        (cputype,) = struct.unpack_from("<I", data, 4)
        return [(cputype, 0, len(data))]
    (count,) = struct.unpack_from(">I", data, 4)
    result = []
    for index in range(count):
        if kind == "fat":
            cputype, _, offset, size, _ = struct.unpack_from(">IIIII", data, 8 + index * 20)
        else:
            cputype, _, offset, size, _, _ = struct.unpack_from(">IIQQII", data, 8 + index * 32)
        result.append((cputype, offset, size))
    return result


def _verify_slice(data: memoryview, offset: int, size: int) -> str | None:
    """Verifies the code signature of one thin 64-bit slice; every offset inside it is slice-relative."""
    if offset + size > len(data) or size < 32:
        return DAMAGED
    sl = data[offset : offset + size]
    if bytes(sl[:4]) != MH_MAGIC_64:
        return DAMAGED

    ncmds = struct.unpack_from("<I", sl, 16)[0]
    position = 32
    signature = None
    for _ in range(ncmds):
        cmd, cmdsize = struct.unpack_from("<II", sl, position)
        if cmdsize < 8:
            return DAMAGED
        if cmd == LC_CODE_SIGNATURE:
            signature = struct.unpack_from("<II", sl, position + 8)
            break
        position += cmdsize
    if signature is None or signature[1] == 0:
        return "no code signature"

    dataoff, datasize = signature
    if dataoff + datasize > size:
        return DAMAGED
    if dataoff + datasize != size:
        return "the code signature does not match the file (data follows the signature)"
    blob = sl[dataoff : dataoff + datasize]
    magic, _, count = struct.unpack_from(">III", blob, 0)
    if magic != CSMAGIC_EMBEDDED_SIGNATURE:
        return DAMAGED

    directories = []
    for index in range(count):
        _, blob_offset = struct.unpack_from(">II", blob, 12 + index * 8)
        if struct.unpack_from(">I", blob, blob_offset)[0] == CSMAGIC_CODEDIRECTORY:
            directories.append(blob_offset)
    if not directories:
        return DAMAGED

    for directory in directories:
        problem = _verify_directory(blob, directory, sl[:dataoff])
        if problem:
            return problem
    return None


def _verify_directory(blob: memoryview, start: int, code: memoryview) -> str | None:
    """Checks that one CodeDirectory covers all of code (the slice up to its signature) and matches every page."""
    (_, _, _, _, hash_offset, _, _, slots, limit, hash_size, hash_type, _, page_log) = struct.unpack_from(
        ">IIIIIIIIIBBBB", blob, start
    )
    if hash_type not in HASHES:
        return f"unsupported hash type {hash_type}"
    algorithm, digest_size = HASHES[hash_type]
    if not 0 < hash_size <= digest_size:
        return DAMAGED
    if limit != len(code):
        return "the code signature does not match the file (it does not cover everything before it)"

    if page_log == 0:
        page, pages = max(limit, 1), (1 if limit else 0)
    else:
        page = 1 << page_log
        pages = -(-limit // page)
    if slots != pages:
        return DAMAGED

    differing = 0
    for index in range(pages):
        stored_at = start + hash_offset + index * hash_size
        stored = bytes(blob[stored_at : stored_at + hash_size])
        if len(stored) != hash_size:
            return DAMAGED
        digest = hashlib.new(algorithm, code[index * page : (index + 1) * page]).digest()
        if digest[:hash_size] != stored:
            differing += 1
    if differing:
        return f"the code signature does not match the file ({differing} of {pages} pages differ)"
    return None


def _read(path: str) -> memoryview:
    with open(path, "rb") as handle:
        return memoryview(handle.read())


def _slice_for(data: memoryview, arch: str) -> tuple[int, int] | None:
    for cputype, offset, size in _slices(data) or []:
        if cputype == CPU_TYPES[arch]:
            return offset, size
    return None


def check_file(path: str, arch: str) -> str | None:
    """Checks a Mac program on the given architecture ("arm64" or "x86_64"); None means signed and matching."""
    try:
        data = _read(path)
        if _slices(data) is None:
            return "not a Mac program"
        found = _slice_for(data, arch)
        if found is None:
            return f"no {arch} code"
        return _verify_slice(data, *found)
    except PARSE_ERRORS:
        return DAMAGED


def _check_library(path: str) -> tuple[bool, str | None]:
    """Checks the arm64 part of a library. Returns (applies, problem); non-Mach-O files and libraries without
    arm64 code do not apply, because Apple Silicon never loads them."""
    try:
        with open(path, "rb") as handle:
            if _kind(handle.read(8)) is None:
                return False, None
        data = _read(path)
        found = _slice_for(data, "arm64")
        if found is None:
            return False, None
        return True, _verify_slice(data, *found)
    except PARSE_ERRORS:
        return True, DAMAGED


def _relative(path: str, root: str) -> str:
    return os.path.relpath(path, root).replace(os.sep, "/")


def scan_package(rid: str, root: str) -> tuple[list[str], list[tuple[str, str]]]:
    """Returns the relative paths of the files that were checked and signed, and the (path, problem) failures."""
    arch = PACKAGE_ARCH[rid]
    signed: list[str] = []
    problems: list[tuple[str, str]] = []

    def record(rel: str, problem: str | None) -> None:
        if problem:
            problems.append((rel, problem))
        else:
            signed.append(rel)

    for rel in PROGRAMS:
        path = os.path.join(root, *rel.split("/"))
        record(rel, check_file(path, arch) if os.path.isfile(path) else "missing")

    if rid == "osx-arm64":
        for top in ("api", "cli"):
            for folder, _, names in os.walk(os.path.join(root, top), followlinks=False):
                for name in sorted(names):
                    path = os.path.join(folder, name)
                    rel = _relative(path, root)
                    if rel in PROGRAMS or os.path.islink(path):
                        continue
                    applies, problem = _check_library(path)
                    if applies:
                        record(rel, problem)
    return signed, problems


def main(argv: list[str]) -> int:
    if len(argv) != 3 or argv[0] not in PACKAGE_ARCH:
        print("usage: mac_signatures.py <osx-arm64|osx-x64> <package-name> <dir>", file=sys.stderr)
        return 2
    rid, name, root = argv
    signed, problems = scan_package(rid, root)
    for rel in signed:
        print(f"Signed: {rel} ({PACKAGE_ARCH[rid]})")
    if problems:
        for rel, problem in problems:
            print(f"{name}: {rel}: {problem}", file=sys.stderr)
        print(
            f"{name}: Mac packages must be built with the .NET SDK pinned in global.json, which signs them on any OS.",
            file=sys.stderr,
        )
        return 1
    print(f"Checked {len(signed)} Mac files in {name}: all signed.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
