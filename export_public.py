#!/usr/bin/env python3
"""Copy the public plugin set into a checkout of ql-server-plugins and build its zips.

    python export_public.py <ql-server-plugins checkout> [--zips <dir>]

https://github.com/alexeytihomirov/ql-server-plugins is generated from here: fix
a plugin or its docs in this repository, run this, commit the result there.
Only the files named below are copied. LICENSE lives in that repository alone;
it is packed into every zip and must already be there.
"""
from __future__ import annotations

import argparse
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public' / 'ql-server-plugins'
NOTICES = 'ql-server-plugins'  # folder inside a zip for what is not a plugin file

DOCS = ['README.md', 'docs/match-restore.md', 'docs/chat-rcon.md']
# zip name -> plugin files, laid out as they go into minqlxtended-plugins/
SETS = {
    'ql-server-plugins.zip': [
        'chat_rcon.py',
        'match_restore.py',
        'match_restore_util.py',
        'restore/__init__.py',
        'restore/codec.py',
        'restore/draft.py',
        'restore/items.py',
        'restore/qlmatch.py',
    ],
}


def read_lf(path: Path) -> bytes:
    return path.read_bytes().replace(b'\r\n', b'\n')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('target', type=Path)
    parser.add_argument('--zips', type=Path, help='also build the release zips in this folder')
    args = parser.parse_args()

    license_file = args.target / 'LICENSE'
    if not (args.target / '.git').exists() or not license_file.is_file():
        print(f'{args.target} is not a ql-server-plugins checkout with a LICENSE', file=sys.stderr)
        return 1

    docs = {name: read_lf(PUBLIC / name) for name in DOCS}
    plugins = {name: read_lf(ROOT / name) for names in SETS.values() for name in names}
    for name, data in {**docs, **{f'plugins/{k}': v for k, v in plugins.items()}}.items():
        out = args.target / name
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)
        print(name)

    if args.zips:
        args.zips.mkdir(parents=True, exist_ok=True)
        notices = {**docs, 'LICENSE': read_lf(license_file)}
        for zip_name, names in SETS.items():
            entries = {name: plugins[name] for name in names}
            entries.update({f'{NOTICES}/{name}': data for name, data in notices.items()})
            with zipfile.ZipFile(args.zips / zip_name, 'w', zipfile.ZIP_DEFLATED) as archive:
                for name in sorted(entries):
                    info = zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0))
                    info.external_attr = 0o644 << 16
                    info.create_system = 3
                    info.compress_type = zipfile.ZIP_DEFLATED
                    archive.writestr(info, entries[name])
            print(args.zips / zip_name)
    return 0


if __name__ == '__main__':
    sys.exit(main())
