#!/usr/bin/env python3
"""Makes rsrc_windows_amd64.syso: the Windows icon and version details for SolLight.exe and
SolLightServer.exe (shown on the file, the taskbar and in Task Manager). Go picks the .syso up by
itself when building for Windows. Run from the repository's top folder:

    python3 tools/winres.py sollight.ico 1.0.0
"""
import struct, sys

def utf16z(s): return s.encode("utf-16-le") + b"\0\0"
def pad4(b): return b + b"\0" * (-len(b) % 4)

def block(key, value=b"", children=b"", text=False):
    # one node of VS_VERSIONINFO: wLength, wValueLength, wType, szKey, padding, value, padding, children
    vlen = len(value) // 2 if text else len(value)
    data = pad4(struct.pack("<HHH", 0, vlen, 1 if text else 0) + utf16z(key)) + value
    if children:
        data = pad4(data) + children
    return struct.pack("<H", len(data)) + data[2:]

def version_info(ver):
    parts = [int(x) for x in (ver.split(".") + ["0"] * 4)[:4]]
    ms, ls = (parts[0] << 16) | parts[1], (parts[2] << 16) | parts[3]
    fixed = struct.pack("<13I", 0xFEEF04BD, 0x00010000, ms, ls, ms, ls, 0x3F, 0, 0x40004, 1, 0, 0, 0)
    strings = {"CompanyName": "Sol Light", "FileDescription": "Sol Light", "FileVersion": ver,
               "InternalName": "SolLight", "LegalCopyright": "MIT License", "OriginalFilename": "SolLight.exe",
               "ProductName": "Sol Light", "ProductVersion": ver}
    kids = b"".join(pad4(block(k, utf16z(v), text=True)) for k, v in strings.items())
    table = block("040904B0", children=kids)
    sfi = block("StringFileInfo", children=pad4(table))
    vfi = block("VarFileInfo", children=pad4(block("Translation", struct.pack("<HH", 0x0409, 0x04B0))))
    return block("VS_VERSION_INFO", fixed, pad4(sfi) + pad4(vfi))

MANIFEST = b"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="SolLight" version="1.0.0.0" processorArchitecture="amd64"/>
  <description>Sol Light</description>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
    </windowsSettings>
  </application>
</assembly>
"""

def read_ico(path):
    d = open(path, "rb").read()
    _, typ, n = struct.unpack("<HHH", d[:6])
    assert typ == 1, "not an .ico file"
    icons, group = [], struct.pack("<HHH", 0, 1, n)
    for i in range(n):
        w, h, cc, _, planes, bpp, size, off = struct.unpack("<BBBBHHII", d[6 + 16 * i:22 + 16 * i])
        icons.append(d[off:off + size])
        group += struct.pack("<BBBBHHIH", w, h, cc, 0, 1, bpp or 32, size, i + 1)
    return icons, group

def build(ico, ver, out):
    icons, group = read_ico(ico)
    # (type, [(id, data)]) in ascending type order, ids ascending
    res = [(3, [(i + 1, b) for i, b in enumerate(icons)]), (14, [(1, group)]), (16, [(1, version_info(ver))]), (24, [(1, MANIFEST)])]
    LANG = 0x0409
    # sizes of the directory parts, to work out offsets
    dir_size = lambda n: 16 + 8 * n
    off = dir_size(len(res))
    type_off, name_off, lang_off = {}, {}, {}
    for t, items in res:
        type_off[t] = off; off += dir_size(len(items))
    for t, items in res:
        for i, _ in items:
            lang_off[(t, i)] = off; off += dir_size(1)
    entry_off = {}
    for t, items in res:
        for i, _ in items:
            entry_off[(t, i)] = off; off += 16
    data_off = {}
    for t, items in res:
        for i, b in items:
            off += -off % 8
            data_off[(t, i)] = off; off += len(b)
    sec = bytearray(off + (-off % 8))
    def directory(at, entries):
        struct.pack_into("<IIHHHH", sec, at, 0, 0, 0, 0, 0, len(entries))
        for k, (ident, target, is_dir) in enumerate(entries):
            struct.pack_into("<II", sec, at + 16 + 8 * k, ident, target | (0x80000000 if is_dir else 0))
    directory(0, [(t, type_off[t], True) for t, _ in res])
    relocs = []
    for t, items in res:
        directory(type_off[t], [(i, lang_off[(t, i)], True) for i, _ in items])
        for i, b in items:
            directory(lang_off[(t, i)], [(LANG, entry_off[(t, i)], False)])
            e = entry_off[(t, i)]
            struct.pack_into("<IIII", sec, e, data_off[(t, i)], len(b), 0, 0)
            relocs.append(e)  # OffsetToData is an address in the program: fixed up by the linker
            sec[data_off[(t, i)]:data_off[(t, i)] + len(b)] = b
    # COFF object: header, one .rsrc section, its data, relocations, one symbol, empty string table
    hdr, sh = 20, 40
    raw_at = hdr + sh
    rel_at = raw_at + len(sec)
    sym_at = rel_at + 10 * len(relocs)
    out_b = bytearray()
    out_b += struct.pack("<HHIIIHH", 0x8664, 1, 0, sym_at, 1, 0, 0)
    out_b += struct.pack("<8sIIIIIIHHI", b".rsrc\0\0\0", 0, 0, len(sec), raw_at, rel_at, 0, len(relocs), 0, 0x40000040)
    out_b += sec
    for r in relocs:
        out_b += struct.pack("<IIH", r, 0, 3)  # IMAGE_REL_AMD64_ADDR32NB against symbol 0
    out_b += struct.pack("<8sIhHBB", b".rsrc\0\0\0", 0, 1, 0, 3, 0)  # static section symbol
    out_b += struct.pack("<I", 4)
    open(out, "wb").write(out_b)

if __name__ == "__main__":
    ico = sys.argv[1] if len(sys.argv) > 1 else "sollight.ico"
    ver = sys.argv[2] if len(sys.argv) > 2 else "1.0.0"
    build(ico, ver, "rsrc_windows_amd64.syso")
    print("wrote rsrc_windows_amd64.syso")
