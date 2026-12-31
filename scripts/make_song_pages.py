"""Generate and validate search entry pages from the current public catalog."""
import hashlib
import json
import re
from collections import Counter
from html import escape
from html.parser import HTMLParser
from pathlib import PurePosixPath
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree as ET

BASE = 'https://ecclesia-sys-jp.github.io/Hymns/'
LIMITS = {'21': 50, 'K': 30, '1954': 50}
LABELS = {'21': '讃美歌21', 'K': 'こどもさんびか（2002年改訂版）', '1954': '讃美歌（1954年版）'}
ELIGIBLE = {'pd', 'melody_pd', 'licensed'}
NUMBER = r'[1-9][0-9]*[A-Z]?(?:-[A-Z0-9]+)?'
SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9'
GOOGLE_FILE = 'googleb0e6ef2e80e7e349.html'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def put(path, markup):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(markup, encoding='utf-8')


def midi_path(book, num):
    return f'midi/{book}/' + re.sub(r'^[0-9]+', lambda m: m[0].zfill(3), num) + '.mid'


def dedicated(book, hymn, files):
    main = midi_path(book, hymn['num'])
    if hymn['status'] not in ELIGIBLE or main not in files:
        return None
    if hymn.get('playbackMode') == 'opening_closing_refrain':
        if main.removesuffix('.mid') + '_h.mid' not in files:
            return None
    return main


def resolve_audio(book, hymn, by21, files):
    """Mirror loadMidiIndex using hashes already verified in the public output."""
    if dedicated(book, hymn, files):
        return ('専用', '')
    num = hymn.get('reuse21')
    related = hymn.get('related21')
    if (book not in ('K', '1954', 'II') or hymn['status'] == 'copyrighted'
            or not isinstance(num, str) or not re.fullmatch(NUMBER, num)
            or not isinstance(related, list) or num not in related or num not in by21):
        return None
    source = by21[num]
    main = dedicated('21', source, files)
    if not main:
        return None
    special = source.get('playbackMode') == 'opening_closing_refrain'
    if book == 'K' and special:
        return None
    if book == 'II' and not special and hymn.get('opening21Hash'):
        return None
    if book in ('1954', 'II'):
        if files[main] != hymn.get('reuse21Hash'):
            return None
        opening = hymn.get('opening21Hash')
        if special:
            if (book, hymn['num'], num) not in (('1954', '146', '328'), ('II', '247', '328')) or not opening or files.get('midi/21/328_h.mid') != opening:
                return None
        elif opening:
            return None
    return ('21版参考伴奏', num)


def selection(config):
    if config.get('version') != 1 or config.get('targets') != LIMITS:
        raise ValueError('SEO選定リストの版・上限が不正')
    seen, ranks = set(), set()
    counts = Counter()
    for entry in config['songs']:
        book, num = entry['book'], entry['num']
        key = book, num
        rank = book, entry['priority']
        if (book not in LIMITS or not isinstance(num, str) or not re.fullmatch(NUMBER, num)
                or key in seen or type(entry['enabled']) is not bool
                or type(rank[1]) is not int or rank[1] < 1 or rank in ranks):
            raise ValueError(f'SEO選定項目が不正: {key}')
        seen.add(key)
        ranks.add(rank)
        if entry['enabled']:
            counts[book] += 1
            if counts[book] > LIMITS[book]:
                raise ValueError(f'SEO選定の上限超過: {book}')
            yield entry


def replace_block(shell, key, content):
    start, end = f'<!-- SEO:{key} -->', f'<!-- /SEO:{key} -->'
    if shell.count(start) != 1 or shell.count(end) != 1 or shell.index(start) > shell.index(end):
        raise ValueError(f'SEOテンプレートのマーカーが不正: {key}')
    return shell[:shell.index(start)] + content + shell[shell.index(end) + len(end):]


def metadata(path, title, description):
    url = BASE + path
    title, description = escape(title), escape(description)
    return f'''<title>{title}</title>
<meta name="description" content="{description}">
<link rel="canonical" href="{url}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ポケット奏楽">
<meta property="og:url" content="{url}">'''


def song_page(shell, path, book, hymn, audio):
    num = hymn['num']
    label = f'{LABELS[book]} {num}番「{hymn["title"]}」'
    _, source = audio
    accompaniment = f'讃美歌21の参考伴奏（{source}番）' if source else 'この歌集の伴奏'
    caution = 'お手元の歌集と調・リズム・歌割りが異なる場合があります。専用の承認済みアーメンを優先し、なければ21版の承認済みアーメンを共用します。' if source else ''
    tune = f'旋律名 {hymn["tune"]}。' if hymn.get('tune') else ''
    verses = f'{hymn["verses"]}節。' if hymn.get('verses') else '節数未確認。'
    description = f'{label}の伴奏。{accompaniment}。礼拝や歌唱練習に。{caution}'
    head = '<base href="../../">\n' + metadata(path, f'{label} 伴奏｜ポケット奏楽', description)
    content = f'''<section class="song-entry" aria-labelledby="entrySongHeading">
<h2 id="entrySongHeading">{escape(label)}</h2>
<p>このページの曲　{escape(tune + verses + accompaniment + '。' + caution)}</p>
<p><a href="index.html">通常の曲検索</a> · <a href="songs/index.html">よく歌われる曲・おすすめ伴奏</a></p>
<noscript><p>演奏にはJavaScriptが必要です。</p></noscript>
</section>'''
    shell = replace_block(shell, 'head', head)
    shell = replace_block(shell, 'initial', f'<body class="panel-hidden" data-initial-book="{book}" data-initial-song="{escape(num)}">')
    return replace_block(shell, 'song', content), label


class Page(HTMLParser):
    def __init__(self, markup):
        super().__init__()
        self.ids = []
        self.links = []
        self.assets = []
        self.canonical = []
        self.og_url = []
        self.base = []
        self.initial = None
        self.bad = False
        self.feed(markup)
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if 'id' in a:
            self.ids.append(a['id'])
        if tag == 'base':
            self.base.append(a['href'])
        if tag == 'body':
            self.initial = a.get('data-initial-book'), a.get('data-initial-song')
        if tag == 'a' and 'href' in a:
            self.links.append(a['href'])
        if tag == 'link' and a.get('rel') == 'canonical':
            self.canonical.append(a['href'])
        elif tag == 'link' and 'href' in a:
            self.assets.append(a['href'])
        if tag in ('img', 'script', 'iframe') and 'src' in a:
            self.assets.append(a['src'])
        if tag == 'meta' and a.get('property') == 'og:url':
            self.og_url.append(a['content'])
        if (tag == 'iframe' or a.get('http-equiv', '').lower() == 'refresh'
                or ('robots' == a.get('name') and 'noindex' in a.get('content', '').lower())):
            self.bad = True


def verify_pages(root, out, published):
    expected = ['index.html', 'songs/index.html', *published]
    actual = {p.relative_to(out).as_posix() for p in (out/'songs').rglob('*.html')}
    if actual != set(expected[1:]):
        raise ValueError('生成した曲別HTMLと選定結果が不一致')
    for path in expected:
        markup = (out/path).read_text(encoding='utf-8')
        page = Page(markup)
        if (len(page.ids) != len(set(page.ids)) or page.bad
                or page.canonical != [BASE + path] or page.og_url != [BASE + path]):
            raise ValueError(f'HTMLの構造・正規URLが不正: {path}')
        if path in published:
            book, filename = path.split('/')[1:]
            if (page.initial != (book, filename.removesuffix('.html')) or page.base != ['../../']
                    or escape(published[path]) not in markup or not {'playerSheet', 'pocketShare'} <= set(page.ids)):
                raise ValueError(f'曲別HTMLの曲指定・共通画面が不正: {path}')
        if path == 'songs/index.html' and set(page.links) != {'../index.html', *[p.removeprefix('songs/') for p in published]}:
            raise ValueError('一覧と生成曲が不一致')
        for prefix in ('/', '/Hymns/'):
            base = f'http://localhost{prefix}'
            relative_to = urljoin(base + path, page.base[0]) if page.base else base + path
            for ref in page.links + page.assets:
                url = urlsplit(urljoin(relative_to, ref))
                if url.netloc != 'localhost' or url.scheme != 'http':
                    continue
                if not url.path.startswith(prefix) or not (out/url.path[len(prefix):]).is_file():
                    raise ValueError(f'ローカル参照先が存在しません: {path} -> {ref}')
    tree = ET.parse(out/'sitemap.xml')
    urls = [x.text for x in tree.findall(f'{{{SITEMAP_NS}}}url/{{{SITEMAP_NS}}}loc')]
    if urls != [BASE + path for path in expected]:
        raise ValueError('サイトマップと生成先が不一致')
    if (root/GOOGLE_FILE).read_bytes() != (out/GOOGLE_FILE).read_bytes():
        raise ValueError('Google所有権確認ファイルが不一致')
    manifest = read(out/'manifest.webmanifest')
    if any(manifest.get(key) != './' for key in ('id', 'scope', 'start_url')):
        raise ValueError('PWAマニフェストのサイト基準パスが不正')
    for icon in manifest['icons']:
        if not (out/icon['src']).is_file():
            raise ValueError(f'マニフェストのアイコンが存在しません: {icon["src"]}')
    for hymn in read(out/'data/1954.json'):
        for ref in hymn.get('materials1954', {}).values():
            material = urlsplit(ref)
            if not material.path.startswith('materials/1954/') or not (out/material.path).is_file():
                raise ValueError(f'1954年版資料が存在しません: {ref}')
    if list(out.rglob('approvals.json')) or (out/'data/seo_songs.json').exists():
        raise ValueError('管理用データが公開物に混入')


def generate_song_pages(root, out):
    index = read(out/'midi/index.json')
    files = index['files']
    actual_midi = {p.relative_to(out).as_posix() for p in (out/'midi').rglob('*.mid')}
    if index['version'] != 2 or set(files) != actual_midi:
        raise ValueError('公開索引とMIDI配信対象が不一致')
    for key, digest in files.items():
        if hashlib.sha256((out/key).read_bytes()).hexdigest() != digest:
            raise ValueError(f'公開MIDIハッシュ不一致: {key}')
    catalog = {b: {h['num']: h for h in read(out/f'data/{b}.json')} for b in LIMITS}
    config = read(root/'data/seo_songs.json')
    shell = (out/'index.html').read_text(encoding='utf-8')
    published = {}
    listings = {book: [] for book in LIMITS}
    counts = Counter()
    for entry in sorted(selection(config), key=lambda x: (list(LIMITS).index(x['book']), x['priority'])):
        book, num = entry['book'], entry['num']
        hymn = catalog[book].get(num)
        if not hymn or not hymn.get('title') or hymn['title'] == '初行未確認':
            print(f'SEO除外 {book}/{num}: 曲目・識別情報なし')
            continue
        audio = resolve_audio(book, hymn, catalog['21'], files)
        if not audio:
            print(f'SEO除外 {book}/{num}: 利用可能な公開承認済み伴奏なし')
            continue
        if hymn.get('playbackMode') == 'opening_closing_refrain' or audio[1] == '328':
            print(f'SEO除外 {book}/{num}: 特殊演奏の確認待ち')
            continue
        path = f'songs/{book}/{num}.html'
        markup, label = song_page(shell, path, book, hymn, audio)
        put(out/path, markup)
        published[path] = label
        note = '（21版参考伴奏）' if audio[1] else ''
        listings[book].append(f'<li><a href="{PurePosixPath(path).relative_to("songs")}">{escape(label)}</a>{note}</li>')
        counts[book, audio[0]] += 1

    headings = ['<h1>よく歌われる曲・おすすめ伴奏</h1>']
    for book, links in listings.items():
        if links:
            headings.extend([f'<h2>{LABELS[book]}</h2>', '<ul>', *links, '</ul>'])
    sections = '\n'.join(headings)
    list_head = metadata('songs/index.html', 'よく歌われる曲・おすすめ伴奏｜ポケット奏楽',
                         '讃美歌21・こどもさんびか・讃美歌（1954年版）のおすすめ伴奏を歌集別に探せます。')
    put(out/'songs/index.html', f'''<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{list_head}
<link rel="stylesheet" href="../css/style.css">
</head><body class="panel-hidden"><main class="song-entry">
<p><a href="../index.html">ポケット奏楽の曲検索</a></p>
{sections}
<p>ポケット奏楽は非公式の伴奏支援ツールです。各歌集の発行元とは無関係です。</p>
</main></body></html>
''')
    top = metadata('index.html', 'ポケット奏楽｜礼拝・歌唱練習のための讃美歌・聖歌伴奏',
                   '歌集や曲番号から讃美歌・聖歌を探し、前奏・節数・速度・音色を設定できる非公式の礼拝・歌唱練習用伴奏ツールです。')
    put(out/'index.html', replace_block(shell, 'head', top))
    sitemap = ET.Element('urlset', xmlns=SITEMAP_NS)
    for path in ['index.html', 'songs/index.html', *published]:
        ET.SubElement(ET.SubElement(sitemap, 'url'), 'loc').text = BASE + path
    ET.ElementTree(sitemap).write(out/'sitemap.xml', encoding='utf-8', xml_declaration=True)
    verify_pages(root, out, published)
    for book in LIMITS:
        print(f'SEO {book}: 専用 {counts[book, "専用"]} / 参考 {counts[book, "21版参考伴奏"]}')

