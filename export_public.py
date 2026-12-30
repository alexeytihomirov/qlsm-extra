#!/usr/bin/env python3
"""Copy the public plugin set into a checkout of ql-server-plugins and build its zips.

    python export_public.py <ql-server-plugins checkout> [--zips <dir>]

https://github.com/alexeytihomirov/ql-server-plugins is generated from here: fix
a plugin or its docs in this repository, run this, commit the result there.
Only the files named below are copied. LICENSE lives in that repository alone;
it is packed into every zip and must already be there.

The optional part for restoring from server recordings goes into a zip of its own.
"""
from __future__ import annotations

import argparse
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public' / 'ql-server-plugins'
NOTICES = 'ql-server-plugins'  # folder inside a zip for what is not a plugin file

DOCS = ['README.md', 'docs/match-restore.md', 'docs/chat-rcon.md', 'docs/recordings.md']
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
RECORDINGS_ZIP = 'ql-server-plugins-recordings.zip'
RECORDINGS = ['qlmatch_packer.py', 'qlmatch_packer_cmd.py']
PACKER = ROOT / 'addons' / 'qlmatch-packer' / 'assets'
PACKER_FILES = ['*.mjs', 'THIRD-PARTY.md', 'maps/entities/*.json', 'vendor/qldemo/*.js', 'vendor/qldemo/*.json']


def packer_files() -> dict[str, bytes]:
    files = {}
    for pattern in PACKER_FILES:
        for path in sorted(PACKER.glob(pattern)):
            if path.name == 'index.json':  # where the tables were extracted from, not read by the packer
                continue
            data = read_lf(path)
            if path.parent.name == 'entities':
                table = json.loads(data)
                table.pop('source', None)  # a path on the machine that extracted it
                data = (json.dumps(table, indent=1) + '\n').encode()
            files[f'qlmatch-packer/{path.relative_to(PACKER).as_posix()}'] = data
    return files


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

    packer = packer_files()
    plugins = {name: read_lf(ROOT / name) for names in [*SETS.values(), RECORDINGS] for name in names}
    plugins.update(packer)
    sets = {**SETS, RECORDINGS_ZIP: RECORDINGS + list(packer)}
    docs = {name: read_lf(PUBLIC / name) for name in DOCS}
    for name, data in {**docs, **{f'plugins/{k}': v for k, v in plugins.items()}}.items():
        out = args.target / name
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)
        print(name)

    if args.zips:
        args.zips.mkdir(parents=True, exist_ok=True)
        notices = {**docs, 'LICENSE': read_lf(license_file)}
        for zip_name, names in sets.items():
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
