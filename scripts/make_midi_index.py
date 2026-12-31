#!/usr/bin/env python3
"""承認済みMIDIだけを公開用フォルダに配置。Python 3標準ライブラリのみ。"""
import argparse
import hashlib
import json
import re
import shutil
import zipfile
from xml.etree import ElementTree
from datetime import date
from pathlib import Path

from make_song_pages import generate_song_pages, resolve_audio, midi_path

ROOT = Path(__file__).resolve().parent.parent
APPROVALS = ROOT / 'data/approvals.json'
ELIGIBLE = {'pd', 'melody_pd', 'licensed'}
STATUSES = ELIGIBLE | {'pending', 'copyrighted'}

SUFFIX={'screen':'_screen.pdf','print':'_A4.pdf','slides':'.pptx','text':'.txt','xml':'.musicxml','mid':'.mid','mp3':'.mp3'}

def valid(p,k):
    if not p.stat().st_size:return False
    with p.open('rb') as stream:head=stream.read(10)
    if k in ('screen','print'):return head.startswith(b'%PDF-')
    if k=='slides':
        with zipfile.ZipFile(p) as z:return 'ppt/presentation.xml' in z.namelist() and z.testzip() is None
    if k=='text':return bool(p.read_text(encoding='utf-8-sig').strip()) and b'\0' not in head
    if k=='xml':return ElementTree.parse(p).getroot().tag.split('}')[-1] in ('score-partwise','score-timewise')
    if k=='mid':return head.startswith(b'MThd\x00\x00\x00\x06')
    if k=='mp3':return head.startswith(b'ID3') or (len(head)>1 and head[0]==255 and head[1]&224==224)
    return False

def attach_materials(root,out):
    # This folder is for individually cleared files only. Never scan the working library.
    folder=root/'approved'/'1954'
    if folder.is_symlink() or folder.parent.is_symlink():raise ValueError('資料ルートのリンク不可')
    data=out/'data/1954.json'
    hymns=json.loads(data.read_text(encoding='utf-8'))
    total=count=0
    for h in hymns:
        h.pop('materials1954',None)
        n=h['num']; directory=folder/n
        if directory.is_symlink() or not directory.is_dir():continue
        files={}
        for kind,suffix in SUFFIX.items():
            p=directory/(n+suffix)
            if p.is_symlink() or not p.is_file():continue
            try:ok=valid(p,kind)
            except (ValueError,OSError,zipfile.BadZipFile,ElementTree.ParseError):ok=False
            if not ok:
                print('形式不正の資料を除外',p.name);continue
            rel=Path('materials','1954',n,p.name)
            dest=out/rel;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(p,dest)
            files[kind]=rel.as_posix()+'?v='+hashlib.sha256(dest.read_bytes()).hexdigest()[:16]
        if files:
            h['materials1954']=files;count+=1;total+=len(files)
    data.write_text(json.dumps(hymns,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(f'1954年版資料 {count}曲 {total}ファイル')

def read(path):
    return json.loads(path.read_text(encoding='utf-8'))

def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def _catalog():
    books = read(ROOT / 'data/books.json')
    paths = {}
    catalogs = {}
    seen = set()
    for book in books:
        bid = book['id']
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]*', bid) or bid == 'all' or bid in seen:
            raise ValueError(f'歌集ID不正・重複: {bid}')
        seen.add(bid)
        if book['data'] != f'data/{bid}.json':
            raise ValueError(f'曲目パス不正: {book["data"]}')
        # 承認判定・演奏画面・曲別ページで同じ1954年版補完を使う。
        entries = read(ROOT / book['data'])
        if bid == '1954':
            additions = {
                '133': {'title': '夜はふけわたりぬ', 'tune': 'OLIVE’S BROW', 'verses': 4},
                '156-2': {'title': '主は生きたもう（第2旋律）', 'tune': 'ST. ALBINUS', 'verses': 4},
                '168': {'title': 'イエス君の御名に'},
                '184': {'title': 'みさかえに入りし'},
            }
            existing = {h['num']: h for h in entries}
            for num, info in additions.items():
                if num in existing:
                    # 既存の識別情報を優先し、欠けている項目だけ補完。
                    h = existing[num]
                    h['status'] = 'melody_pd'
                    for field, value in info.items():
                        if not h.get(field) or (field == 'title' and h[field] == '初行未確認'):
                            h[field] = value
                else:
                    # 公開索引用の補完（既存の data/1954.json 自体は変更しない）。
                    entries.append({'num': num, 'status': 'melody_pd', 'related21': [], 'old': '', **info})
        catalogs[bid] = entries
        nums = set()
        for h in entries:
            num = h['num']
            if not re.fullmatch(r'[1-9]\d*[A-Z]?(?:-[A-Z0-9]+)?', num) or num in nums:
                raise ValueError(f'曲番号不正・重複: {bid}/{num}')
            nums.add(num)
            if h['status'] not in STATUSES:
                raise ValueError(f'分類不正: {bid}/{num}')
            if h.get('verses') is not None and (not isinstance(h['verses'], int) or h['verses'] < 1):
                raise ValueError(f'節数不正: {bid}/{num}')
            base = re.sub(r'^\d+', lambda m: m[0].zfill(3), num)
            # 特殊演奏曲だけ、同じ曲番号のハレルヤ音源を登録する。
            mode = h.get('playbackMode')
            if mode == 'opening_closing_refrain':
                if h.get('refrainMidi') != f'{base}_h.mid':
                    raise ValueError(f'ハレルヤ音源名不正: {bid}/{num}')
                suffixes = ('', '_h')  # この形式ではアーメンを使用しない
            elif mode in (None, '', 'standard') and not h.get('refrainMidi'):
                suffixes = ('', '_a')
            else:
                raise ValueError(f'演奏方式不正: {bid}/{num}')
            for suffix in suffixes:
                key = f'midi/{bid}/{base}{suffix}.mid'
                if key in paths: raise ValueError(f'ファイル名重複: {key}')
                paths[key] = h
    return books, paths, catalogs

def catalog():
    """Return books and MIDI paths for the existing import workflow."""
    books, paths, _ = _catalog()
    return books, paths

def valid_midi(p):
    # SMFの最低限の構造検査（採譜・音楽内容の検査ではない）
    b = p.read_bytes()
    if len(b) < 14 or b[:4] != b'MThd' or int.from_bytes(b[4:8], 'big') != 6:
        return False
    fmt, tracks, div = (int.from_bytes(b[i:i+2], 'big') for i in (8, 10, 12))
    if fmt not in (0,1) or tracks < 1 or not div or div & 0x8000 or (fmt == 0 and tracks != 1): return False
    pos = 14
    for _ in range(tracks):
        if b[pos:pos+4] != b'MTrk' or pos+8 > len(b): return False
        size = int.from_bytes(b[pos+4:pos+8], 'big'); pos += 8 + size
        if pos > len(b): return False
    return pos == len(b)

def get_approvals():
    obj=read(APPROVALS)
    if obj.get('version') != 1 or not isinstance(obj.get('files'), dict): raise ValueError('承認台帳の形式不正')
    return obj

def approve(files, reviewer, basis):
    _, paths = catalog(); a = get_approvals()
    entries = {}
    for key in files:
        key = key.replace('\\','/')
        if key not in paths or paths[key]['status'] not in ELIGIBLE:
            raise ValueError(f'登録外または権利未確認: {key}')
        p = ROOT / key
        if not p.is_file() or p.is_symlink() or not valid_midi(p): raise ValueError(f'MIDIなし・形式不正: {key}')
        entries[key] = dict(sha256=digest(p), reviewer=reviewer, basis=basis, date=str(date.today()))
    a['files'].update(entries); write(APPROVALS,a)
    print(f'承認記録: {len(entries)} ファイル')

def filter_orphan_amens(found, rejected, paths, catalogs, approvals):
    # 単体アーメンは、通常演奏の有効な共用本編と個別承認時のハッシュが一致する場合だけ公開。
    by21 = {h['num']: h for h in catalogs['21']}
    for key in list(found):
        if not key.endswith('_a.mid') or key.replace('_a.mid', '.mid') in found:
            continue
        h = paths[key]; book = key.split('/')[1]
        resolved = resolve_audio(book, h, by21, found)
        source = by21.get(h.get('reuse21'))
        pin = approvals[key].get('reference_main_sha256')
        if (not resolved or resolved[0] != '21版参考伴奏' or not source
                or source.get('playbackMode') == 'opening_closing_refrain'
                or not pin or pin != found.get(midi_path('21', source['num']))):
            rejected.append(key); del found[key]


def build():
    books, paths, catalogs = _catalog(); approvals = get_approvals()['files']; out = ROOT / '_site'
    # 検査してから公開用のコピーを作る。原本・既存MIDIは変更しない。
    found = {}; rejected=[]
    for key, h in paths.items():
        p = ROOT / key
        if not p.is_file(): continue
        a = approvals.get(key,{})
        # An explicitly reference-bound Amen may be approved independently of the main.
        reference_amen = (isinstance(a, dict) and key.endswith('_a.mid')
                          and h['status'] != 'copyrighted' and h.get('reuse21')
                          and re.fullmatch(r'[a-f0-9]{64}', str(a.get('reference_main_sha256', ''))))
        if ((h['status'] not in ELIGIBLE and not reference_amen) or not isinstance(a,dict) or not a.get('reviewer') or not a.get('basis') or not a.get('date') or p.is_symlink() or not valid_midi(p) or a.get('sha256') != digest(p)):
            rejected.append(key); continue
        found[key] = a['sha256']
    # 特殊演奏曲は本編とハレルヤの両方が個別承認済みの場合に限り公開する。
    for key, h in paths.items():
        if h.get('playbackMode') != 'opening_closing_refrain' or not key.endswith('_h.mid'):
            continue
        main = key[:-6] + '.mid'
        if key not in found or main not in found:
            for part in (key, main):
                if part in found:
                    rejected.append(part); del found[part]
    filter_orphan_amens(found, rejected, paths, catalogs, approvals)
    unknown = sorted(str(p.relative_to(ROOT).as_posix()) for p in (ROOT/'midi').rglob('*.mid') if p.relative_to(ROOT).as_posix() not in paths)
    if out.exists(): shutil.rmtree(out)
    out.mkdir()
    for f in ['index.html','manifest.webmanifest','sw.js','googleb0e6ef2e80e7e349.html']:
        shutil.copy2(ROOT/f,out/f)
    for d in ['css','js','icons']:
        shutil.copytree(ROOT/d,out/d)
    write(out/'data/books.json', books)
    for book in books:
        write(out/book['data'], catalogs[book['id']])
    for key in found:
        dest=out/key;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(ROOT/key,dest)
    index={'version':2,'files':dict(sorted(found.items()))}
    write(out/'midi/index.json',index)
    # 公開物の内容を版番号に反映し、Service Worker の更新を確実に検出
    attach_materials(ROOT,out)
    generate_song_pages(ROOT, out)
    version=hashlib.sha256()
    for p in sorted(out.rglob('*')):
        if p.is_file(): version.update(p.relative_to(out).as_posix().encode());version.update(p.read_bytes())
    sw=out/'sw.js'; sw.write_text(sw.read_text(encoding='utf-8').replace('__BUILD_VERSION__',version.hexdigest()[:16]),encoding='utf-8')
    print(f'公開MIDI: {len(found)} ／ 除外: {len(rejected)+len(unknown)} ／ 曲目: {sum(len(entries) for entries in catalogs.values())}')
    for key in rejected+unknown: print('公開除外:',key)
    print('公開用:',out)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest='command')
    ap=sub.add_parser('approve',help='人間が確認した個別MIDIを承認');ap.add_argument('--reviewer',required=True);ap.add_argument('--basis',required=True);ap.add_argument('files',nargs='+')
    rp=sub.add_parser('revoke',help='公開承認を取り消す');rp.add_argument('files',nargs='+')
    sub.add_parser('build',help='公開フォルダを生成')
    args=p.parse_args()
    if args.command=='approve': approve(args.files,args.reviewer,args.basis)
    elif args.command=='revoke':
        a=get_approvals()
        for key in args.files: a['files'].pop(key.replace('\\','/'),None)
        write(APPROVALS,a)
    else: build()

if __name__=='__main__': main()

