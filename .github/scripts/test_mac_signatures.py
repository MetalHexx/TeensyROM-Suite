"""Tests for mac_signatures.py. Mach-O samples are built in memory and written to a temp folder."""
import contextlib
import hashlib
import io
import os
import struct
import tempfile
import unittest

import mac_signatures as sut

ARM64 = sut.CPU_TYPES["arm64"]
X86_64 = sut.CPU_TYPES["x86_64"]
HASH_FUNCTIONS = {1: ("sha1", 20), 2: ("sha256", 32), 3: ("sha256", 20), 4: ("sha384", 48)}


def code_directory(code: bytes, hash_type: int, page_log: int, wrong: bool) -> bytes:
    name, hash_size = HASH_FUNCTIONS[hash_type]
    page = 1 << page_log
    hashes = [
        hashlib.new(name, code[start : start + page]).digest()[:hash_size] for start in range(0, len(code), page)
    ]
    if wrong:
        hashes[0] = bytes([hashes[0][0] ^ 0xFF]) + hashes[0][1:]
    ident = b"test\0"
    hash_offset = 40 + len(ident)
    header = struct.pack(
        ">IIIIIIIIIBBBB",
        sut.CSMAGIC_CODEDIRECTORY,
        hash_offset + hash_size * len(hashes),
        0x20400,
        0x2,
        hash_offset,
        44,
        0,
        len(hashes),
        len(code),
        hash_size,
        hash_type,
        0,
        page_log,
    )
    return header + ident + b"".join(hashes)


def super_blob(code: bytes, specs) -> bytes:
    directories = [code_directory(code, hash_type, page_log, wrong) for hash_type, page_log, wrong in specs]
    slots = [0] + [0x1000 + index for index in range(len(directories) - 1)]
    offset = 12 + 8 * len(directories)
    index = b""
    for slot, directory in zip(slots, directories):
        index += struct.pack(">II", slot, offset)
        offset += len(directory)
    return struct.pack(">III", sut.CSMAGIC_EMBEDDED_SIGNATURE, offset, len(directories)) + index + b"".join(directories)


def make_macho(
    cputype, code_size, *, signed=True, hash_type=2, page_log=12, extra_cds=(), wrong=False, code_limit=None
) -> bytes:
    """A thin 64-bit Mach-O: header, __LINKEDIT segment, optional LC_CODE_SIGNATURE, filler, then the signature.
    code_limit makes the signature hash only that many leading bytes."""
    specs = [(hash_type, page_log, wrong)] + [(kind, page_log, bad) for kind, bad in extra_cds]
    covered = code_size if code_limit is None else code_limit
    signature_size = len(super_blob(b"\0" * covered, specs)) if signed else 0
    commands = struct.pack("<II16s", 0x19, 72, b"__LINKEDIT") + b"\0" * 48
    if signed:
        commands += struct.pack("<IIII", sut.LC_CODE_SIGNATURE, 16, code_size, signature_size)
    header = struct.pack("<IIIIIIII", 0xFEEDFACF, cputype, 0, 6, 2 if signed else 1, len(commands), 0, 0)
    head = header + commands
    code = head + bytes((index * 31) % 251 for index in range(code_size - len(head)))
    return code + super_blob(code[:covered], specs) if signed else code


def make_fat(slices) -> bytes:
    """A universal binary whose slices start at nonzero, 4 KiB aligned offsets."""
    offset = 4096
    entries, body = b"", b""
    for cputype, data in slices:
        entries += struct.pack(">IIIII", cputype, 0, offset, len(data), 12)
        body += data + b"\0" * (-len(data) % 4096)
        offset += len(data) + (-len(data) % 4096)
    header = struct.pack(">II", 0xCAFEBABE, len(slices)) + entries
    return header + b"\0" * (4096 - len(header)) + body


class PackageCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name

    def put(self, rel: str, data: bytes) -> str:
        path = os.path.join(self.root, *rel.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as handle:
            handle.write(data)
        return path

    def put_programs(self, arch=ARM64, signed=True):
        self.put("cli/trom", make_macho(arch, 9000, signed=signed))
        self.put("api/TeensyRom.Api", make_macho(arch, 20000, signed=signed))

    def failures(self, rid):
        return dict(sut.scan_package(rid, self.root)[1])


class CheckFileTests(PackageCase):
    def test_signed_thin_program_passes(self):
        path = self.put("trom", make_macho(ARM64, 10000))
        self.assertIsNone(sut.check_file(path, "arm64"))

    def test_every_hash_type_and_page_size_passes(self):
        for hash_type in (1, 2, 3, 4):
            for page_log in (12, 14):
                with self.subTest(hash_type=hash_type, page_log=page_log):
                    path = self.put("trom", make_macho(ARM64, 10000, hash_type=hash_type, page_log=page_log))
                    self.assertIsNone(sut.check_file(path, "arm64"))

    def test_unsigned_program_fails(self):
        path = self.put("trom", make_macho(ARM64, 10000, signed=False))
        self.assertEqual(sut.check_file(path, "arm64"), "no code signature")

    def test_flipped_byte_reports_the_page_count(self):
        data = bytearray(make_macho(ARM64, 10000))
        data[5000] ^= 0xFF
        path = self.put("trom", bytes(data))
        self.assertIn("1 of 3 pages differ", sut.check_file(path, "arm64"))

    def test_data_appended_after_the_signature_fails(self):
        path = self.put("trom", make_macho(ARM64, 10000) + b"\0" * 100)
        self.assertEqual(
            sut.check_file(path, "arm64"), "the code signature does not match the file (data follows the signature)"
        )

    def test_signature_that_stops_short_of_itself_fails(self):
        for code_limit in (0, 4096):
            with self.subTest(code_limit=code_limit):
                path = self.put("trom", make_macho(ARM64, 10000, code_limit=code_limit))
                self.assertEqual(
                    sut.check_file(path, "arm64"),
                    "the code signature does not match the file (it does not cover everything before it)",
                )

    def test_wrong_architecture_fails(self):
        path = self.put("trom", make_macho(X86_64, 10000))
        self.assertEqual(sut.check_file(path, "arm64"), "no arm64 code")

    def test_text_file_is_not_a_program(self):
        path = self.put("trom", b"#!/bin/sh\necho hi\n")
        self.assertEqual(sut.check_file(path, "arm64"), "not a Mac program")

    def test_truncated_files_are_reported_not_raised(self):
        full = make_macho(ARM64, 10000)
        for length in (6, 40, 100, 10010):
            with self.subTest(length=length):
                path = self.put("trom", full[:length])
                self.assertIsNotNone(sut.check_file(path, "arm64"))

    def test_second_directory_that_is_wrong_fails(self):
        good = self.put("good", make_macho(ARM64, 10000, hash_type=1, extra_cds=[(2, False)]))
        bad = self.put("bad", make_macho(ARM64, 10000, hash_type=1, extra_cds=[(2, True)]))
        self.assertIsNone(sut.check_file(good, "arm64"))
        self.assertIn("does not match", sut.check_file(bad, "arm64"))

    def test_universal_program_is_checked_on_its_own_slice(self):
        signed_arm = make_macho(ARM64, 10000)
        path = self.put("trom", make_fat([(X86_64, make_macho(X86_64, 9000, signed=False)), (ARM64, signed_arm)]))
        self.assertIsNone(sut.check_file(path, "arm64"))


class CheckPackageTests(PackageCase):
    def test_arm64_package_with_signed_universal_library_passes(self):
        self.put_programs()
        self.put(
            "api/libportaudio.dylib",
            make_fat([(X86_64, make_macho(X86_64, 8000, signed=False)), (ARM64, make_macho(ARM64, 12000))]),
        )
        self.put("cli/libe_sqlite3.dylib", make_macho(ARM64, 7000))
        self.assertEqual(self.failures("osx-arm64"), {})

    def test_universal_library_with_unsigned_arm64_slice_fails(self):
        self.put_programs()
        self.put(
            "api/libportaudio.dylib",
            make_fat([(X86_64, make_macho(X86_64, 8000)), (ARM64, make_macho(ARM64, 12000, signed=False))]),
        )
        self.assertEqual(self.failures("osx-arm64"), {"api/libportaudio.dylib": "no code signature"})

    def test_library_without_arm64_code_is_skipped(self):
        self.put_programs()
        self.put("api/libintel.dylib", make_macho(X86_64, 8000, signed=False))
        self.assertEqual(self.failures("osx-arm64"), {})

    def test_x64_package_skips_unsigned_libraries(self):
        self.put_programs(X86_64)
        self.put("api/libportaudio.dylib", make_macho(X86_64, 8000, signed=False))
        self.assertEqual(self.failures("osx-x64"), {})

    def test_x64_package_fails_an_unsigned_program(self):
        self.put_programs(X86_64)
        self.put("api/TeensyRom.Api", make_macho(X86_64, 20000, signed=False))
        self.assertEqual(self.failures("osx-x64"), {"api/TeensyRom.Api": "no code signature"})

    def test_missing_program_fails(self):
        self.put("api/TeensyRom.Api", make_macho(ARM64, 20000))
        self.assertEqual(self.failures("osx-arm64"), {"cli/trom": "missing"})

    def test_non_mach_o_files_are_ignored(self):
        self.put_programs()
        self.put("api/appsettings.json", b'{"a": 1}')
        self.put("api/wwwroot/main.js", b"console.log(1)")
        self.put("api/Some.class", struct.pack(">II", 0xCAFEBABE, 52) + b"\0" * 64)
        self.assertEqual(self.failures("osx-arm64"), {})

    def test_library_is_found_by_magic_not_extension(self):
        self.put_programs()
        self.put("api/native/odd.bin", make_macho(ARM64, 8000, signed=False))
        self.assertEqual(self.failures("osx-arm64"), {"api/native/odd.bin": "no code signature"})

    def test_symlinks_are_not_followed(self):
        self.put_programs()
        target = self.put("elsewhere/unsigned.dylib", make_macho(ARM64, 8000, signed=False))
        try:
            os.symlink(target, os.path.join(self.root, "api", "link.dylib"))
        except (OSError, NotImplementedError):
            self.skipTest("symlinks are not available")
        self.assertEqual(self.failures("osx-arm64"), {})


class MainTests(PackageCase):
    def run_main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = sut.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def test_success_returns_0_and_lists_signed_files(self):
        self.put_programs()
        code, out, _ = self.run_main("osx-arm64", "pkg", self.root)
        self.assertEqual(code, 0)
        self.assertIn("Signed: cli/trom (arm64)", out)

    def test_failure_returns_1_and_reports_every_problem(self):
        self.put_programs(signed=False)
        code, _, err = self.run_main("osx-arm64", "pkg", self.root)
        self.assertEqual(code, 1)
        self.assertIn("pkg: cli/trom: no code signature", err)
        self.assertIn("pkg: api/TeensyRom.Api: no code signature", err)
        self.assertIn("pinned in global.json", err)

    def test_bad_usage_returns_2(self):
        self.assertEqual(self.run_main("linux-x64", "pkg", self.root)[0], 2)
        self.assertEqual(self.run_main("osx-arm64")[0], 2)


if __name__ == "__main__":
    unittest.main()
