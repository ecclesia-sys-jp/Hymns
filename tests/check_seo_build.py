"""Check deterministic builds and rights changes in a temporary copy."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def snapshot(out):
    return {p.relative_to(out): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in out.rglob('*') if p.is_file()}


def build(root):
    result = subprocess.run([sys.executable, 'scripts/make_midi_index.py', 'build'],
                            cwd=root, check=True, text=True, stdout=subprocess.PIPE)
    return result.stdout


with TemporaryDirectory() as temp:
    root = Path(temp)/'Hymns'
    shutil.copytree(ROOT, root, ignore=shutil.ignore_patterns('.git', '_site', '__pycache__'))
    out = root/'_site'
    build(root)
    first = snapshot(out)
    build(root)
    assert first == snapshot(out), '同一入力の生成物が不一致'
    print(f'PASS deterministic build ({len(first)} files)')

    ledger = root/'data/approvals.json'
    approvals = json.loads(ledger.read_text(encoding='utf-8'))
    del approvals['files']['midi/21/493.mid']
    del approvals['files']['midi/21/328_h.mid']
    ledger.write_text(json.dumps(approvals), encoding='utf-8')
    # 捏造したハッシュを台帳に書かず、一時コピーのファイルだけを差し替える。
    shutil.copyfile(root/'midi/21/264.mid', root/'midi/K/130.mid')
    log = build(root)
    index = json.loads((out/'midi/index.json').read_text(encoding='utf-8'))['files']
    gone = ('21/493.html', '1954/312.html', 'K/130.html')
    for path in gone:
        assert not (out/'songs'/path).exists(), path
        assert path not in (out/'songs/index.html').read_text(encoding='utf-8')
        assert path not in (out/'sitemap.xml').read_text(encoding='utf-8')
        assert f'SEO除外 {path.removesuffix(".html")}:' in log
    assert not ({'midi/21/493.mid', 'midi/21/493_a.mid', 'midi/21/328.mid',
                 'midi/21/328_h.mid', 'midi/K/130.mid'} & index.keys())
    assert first[Path('sw.js')] != snapshot(out)[Path('sw.js')]
    print('PASS revoked main and orphan Amen, reference withdrawal, replaced MIDI hash, special pair, sitemap and worker update')
