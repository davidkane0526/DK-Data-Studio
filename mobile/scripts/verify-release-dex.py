"""Check actual DEX class definitions, not mere strings or method references."""
import pathlib
import re
import struct
import sys
import zipfile

REQUIRED = {
    "Lcom/dk/datastudio/DkdsSmbService;",
    "Lcom/dk/datastudio/DkdsNativeHostPackage;",
    "Ljcifs/smb/NtlmPasswordAuthenticator;",
    "Ljcifs/util/Crypto;",
    "Lorg/bouncycastle/jcajce/provider/digest/MD4$Mappings;",
    "Lorg/bouncycastle/jcajce/provider/digest/MD4$Digest;",
    "Lorg/bouncycastle/jcajce/provider/symmetric/AES$Mappings;",
    "Lorg/bouncycastle/jcajce/provider/symmetric/AES$AESCMAC;",
}


def class_definitions(data):
    if len(data) < 112 or not re.fullmatch(rb"dex\n[0-9]{3}\x00", data[:8]):
        raise ValueError("Invalid standard DEX header")
    def u32(offset):
        return struct.unpack_from("<I", data, offset)[0]
    if u32(40) != 0x12345678 or u32(32) != len(data):
        raise ValueError("Unsupported DEX byte order or size")
    strings_count, strings_off = struct.unpack_from("<II", data, 56)
    types_count, types_off = struct.unpack_from("<II", data, 64)
    defs_count, defs_off = struct.unpack_from("<II", data, 96)
    for count, offset, width in ((strings_count, strings_off, 4),
                                 (types_count, types_off, 4),
                                 (defs_count, defs_off, 32)):
        if count and (offset < 112 or offset + count * width > len(data)):
            raise ValueError("Invalid DEX table bounds")
    for index in range(defs_count):
        type_index = u32(defs_off + index * 32)
        if type_index >= types_count:
            raise ValueError("Invalid DEX class type index")
        string_index = u32(types_off + type_index * 4)
        if string_index >= strings_count:
            raise ValueError("Invalid DEX descriptor index")
        pos = u32(strings_off + string_index * 4)
        # Skip the ULEB128 UTF-16 length; required descriptors are ASCII.
        for _ in range(5):
            byte = data[pos]
            pos += 1
            if not byte & 0x80:
                break
        else:
            raise ValueError("Invalid DEX descriptor length")
        end = data.index(0, pos)
        yield data[pos:end].decode("ascii", errors="replace")


def main():
    apk = pathlib.Path(sys.argv[1])
    with zipfile.ZipFile(apk) as archive:
        dex = [name for name in archive.namelist()
               if re.fullmatch(r"classes(?:[0-9]+)?\.dex", name)]
        if not dex:
            raise SystemExit("No executable DEX in APK")
        classes = set()
        for name in dex:
            classes.update(class_definitions(archive.read(name)))
    missing = REQUIRED - classes
    if missing:
        raise SystemExit("R8 removed required SMB/crypto entry points:\n" +
                         "\n".join(sorted(missing)))
    print(f"R8 DEX class definitions PASS: {len(REQUIRED)} required entry points, "
          f"{len(classes)} total class definitions across {len(dex)} DEX files.")


if __name__ == "__main__":
    main()
