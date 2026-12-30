"""Validate built pages over localhost. Use --browser with Playwright and Chromium."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.request import urlopen
import sys
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT/'_site'
sys.path.insert(0, str(ROOT/'scripts'))
from make_song_pages import BASE, LIMITS, read, resolve_audio, midi_path


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path.split('?')[0] in self.server.removed:
            self.send_error(404)
            return
        if self.path.split('?')[0] in self.server.overrides:
            data = json.dumps(self.server.overrides[self.path.split('?')[0]]).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()


def all_pages(url, prefixes):
    urls = [x.text.removeprefix(BASE) for x in ET.parse(OUT/'sitemap.xml').findall('.//{*}loc')]
    def check(address):
        with urlopen(address, timeout=10) as response:
            assert response.status == 200 and response.geturl() == address, address
            assert response.read(), address
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(check, [url + prefix + p for prefix in prefixes for p in urls]))
    print(f'PASS HTTP 200: {len(urls)} URLs × {len(prefixes)} paths', flush=True)


def browser_checks(url, server, prefixes, screenshots):
    from playwright.sync_api import sync_playwright, expect

    files = read(OUT/'midi/index.json')['files']
    catalog = {b: {h['num']: h for h in read(OUT/f'data/{b}.json')} for b in LIMITS}
    expected = {
        f'{b}-{n}': result[1]
        for b, entries in catalog.items() for n, h in entries.items()
        if (result := resolve_audio(b, h, catalog['21'], files))
    }
    with sync_playwright() as playwright:
        executable = os.getenv('HYMNS_CHROMIUM', '/usr/bin/chromium')
        browser = playwright.chromium.launch(executable_path=executable)
        for prefix in prefixes:
            context = browser.new_context(
                viewport={'width': 390, 'height': 844} if prefix == '/Hymns/' else {'width': 1280, 'height': 800},
                color_scheme='dark' if prefix == '/Hymns/' else 'light',
                ignore_https_errors=True,  # local Chromium may not trust the lab's certificate chain
            )
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(error.stack))
            base = url + prefix
            def visit(path):
                response = page.goto(base + path, wait_until='domcontentloaded')
                assert response.status == 200, path
                page.wait_for_function('catalogReady')
            def open_song(path, book, num, verses, instrument, reference=''):
                visit(path)
                expect(page.locator('#playerSheet')).to_be_visible()
                expect(page.locator('#bookSelect')).to_have_value(book)
                state = page.evaluate('''() => ({
                    num: selectedHymn.num, verse: repeatTarget, voice,
                    reference: selectedHymn.sharedFrom21, phase,
                    amen: selectedHymn.amenMidi, focus: document.activeElement.id
                })''')
                assert state['num'] == num and state['verse'] == verses, state
                assert state['voice'] == instrument and state['reference'] == reference, state
                assert state['phase'] == 'idle' and state['focus'] != 'searchInput', state
                if reference:
                    key = midi_path('21', reference).removesuffix('.mid') + '_a.mid'
                    expected_amen = f'{key}?v={files[key]}' if key in files and reference != '328' else ''
                    assert state['amen'] == expected_amen, state
                    assert page.locator('#amenRow').evaluate('(el) => !el.hidden') == bool(expected_amen), state
                assert page.url == base + path
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            visit('index.html')
            expect(page.locator('#playerSheet')).to_be_hidden()
            expect(page.locator('#bookSelect')).to_have_value('21')
            actual = page.evaluate('''Object.fromEntries(hymns
              .filter(h => ['21','K','1954'].includes(h.book) && isPlayable(h))
              .map(h => [h.id, h.sharedFrom21]))''')
            assert actual == expected, sorted(actual.keys() ^ expected.keys())
            page.select_option('#bookSelect', 'all')
            page.fill('#searchInput', 'いつくしみ')
            expect(page.locator('#hymnList')).to_contain_text('いつくしみ')
            open_song('songs/21/493.html?book=1954&song=312', '21', '493', 3, 'organ')
            open_song('songs/K/130.html', 'K', '130', 3, 'piano')
            open_song('songs/K/74.html', 'K', '74', 3, 'piano', '264')
            open_song('songs/1954/312.html', '1954', '312', 3, 'organ', '493')
            open_song('songs/1954/112.html', '1954', '112', 5, 'organ', '261')
            open_song('songs/1954/156-2.html', '1954', '156-2', 4, 'organ')
            assert page.evaluate("['133','156-2','168','184'].every(n => isPlayable(hymns.find(h => h.id === '1954-'+n)))")
            if screenshots:
                page.screenshot(animations='disabled', path=screenshots/('mobile-dark.png' if prefix == '/Hymns/' else 'desktop.png'))
            for query in ('book=K&song=024', 'book=K&song=24-1', 'book=K&book=21&song=130',
                          'book=1954&song=%3Cscript%3E', 'book=invalid&song=493'):
                visit('index.html?' + query)
                expect(page.locator('#initialSongStatus')).to_be_visible()
                expect(page.locator('#playerSheet')).to_be_hidden()
                expect(page.locator('#playBtn')).to_be_disabled()
            visit('index.html?book=21&song=328')
            assert page.evaluate("selectedHymn.num==='328' && !selectedHymn.amenMidi")
            visit('index.html?book=1954&song=146')
            assert page.evaluate("selectedHymn.openingUrl.startsWith('midi/21/328_h.mid?v=') && !selectedHymn.amenMidi")
            open_song('songs/21/493.html', '21', '493', 3, 'organ')
            page.fill('#searchInput', '493')
            page.locator('#hymnList .pin-btn').first.click()
            visit('songs/K/130.html')
            assert page.evaluate("JSON.parse(localStorage.getItem('pocket_sogaku_pins_v1')).includes('21-493')")
            page.click('#openLegendBtn')
            expect(page.locator('#pocketShare')).to_be_visible()
            for selector in ('.share-line', '.share-x'):
                assert page.locator('#pocketShare ' + selector).get_attribute('href').endswith('index.html')
            context.grant_permissions(['clipboard-read', 'clipboard-write'])
            page.click('#pocketCopyUrl')
            expect(page.locator('#pocketShareStatus')).to_contain_text('URLをコピーしました')
            assert page.evaluate('navigator.clipboard.readText()') == BASE + 'index.html'
            page.click('#closeLegendBtn')
            expect(page.locator('#legendBackdrop')).to_be_hidden()
            assert page.evaluate("navigator.serviceWorker.ready.then(r => r.scope)") == base
            assert page.evaluate("new URL(document.querySelector('[rel=manifest]').href).pathname") == prefix + 'manifest.webmanifest'
            soundfont_errors = [error for error in errors if 'Failed to fetch' in error and 'loadSamples' in error]
            unexpected = [error for error in errors if error not in soundfont_errors]
            assert not unexpected, unexpected
            if soundfont_errors:
                print(f'UNVERIFIED audio {prefix}: {len(soundfont_errors)} CDN soundfont failures', flush=True)
            print(f'PASS browser {prefix}: initial song, strict links, defaults, search, pins, sharing URL, scope, {len(actual)} playable catalog entries', flush=True)
            context.close()

        context = browser.new_context(service_workers='block', ignore_https_errors=True)
        page = context.new_page()
        base = url + '/Hymns/'
        original = read(OUT/'midi/index.json')
        changed = json.loads(json.dumps(original))
        changed['files']['midi/21/261.mid'] = 'a' * 64
        del changed['files']['midi/21/328_h.mid']
        server.overrides['/Hymns/midi/index.json'] = changed
        page.goto(base + 'index.html?book=1954&song=112', wait_until='domcontentloaded')
        expect(page.locator('#initialSongStatus')).to_be_visible()
        assert page.evaluate("['21-328','1954-146','1954-112'].every(id => !isPlayable(hymns.find(h => h.id === id)))")
        server.overrides['/Hymns/midi/index.json'] = {'version': 2, 'files': 1}
        page.goto(base + 'songs/21/493.html', wait_until='domcontentloaded')
        expect(page.locator('#initialSongStatus')).to_be_visible()
        expect(page.locator('#playBtn')).to_be_disabled()
        server.overrides.clear()

        def select_while_loading(route):
            page.select_option('#bookSelect', 'K')
            route.continue_()
        page.route('**/midi/index.json', select_while_loading, times=1)
        page.goto(base + 'songs/21/493.html', wait_until='domcontentloaded')
        page.wait_for_function('catalogReady')
        expect(page.locator('#bookSelect')).to_have_value('K')
        expect(page.locator('#playerSheet')).to_be_hidden()
        context.close()
        print('PASS browser guards: reference hash mismatch, missing special MIDI, invalid index, user selection during loading', flush=True)

        context = browser.new_context(ignore_https_errors=True)
        page = context.new_page()
        song = url + '/Hymns/songs/21/493.html'
        page.goto(song, wait_until='domcontentloaded')
        page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=25000)
        page.goto(song, wait_until='domcontentloaded')  # save the document through its worker
        page.wait_for_function("selectedHymn?.id === '21-493'")
        context.set_offline(True)
        page.goto(song, wait_until='domcontentloaded')
        page.wait_for_function("selectedHymn?.id === '21-493'")
        offline = page.goto(url + '/Hymns/songs/21/264.html')
        assert offline.status == 503 and '保存されていません' in page.locator('body').inner_text()
        context.set_offline(False)
        index = read(OUT/'midi/index.json')
        key = 'midi/21/493.mid'
        digest = index['files'].pop(key)
        index['files'].pop('midi/21/493_a.mid')
        server.overrides['/Hymns/midi/index.json'] = index
        page.goto(song, wait_until='domcontentloaded')
        expect(page.locator('#initialSongStatus')).to_contain_text('利用できません')
        expect(page.locator('#playBtn')).to_be_disabled()
        assert page.evaluate('url => fetch(url).then(r => r.status)', url + '/Hymns/' + key + '?v=' + digest) == 403
        server.removed.add('/Hymns/songs/21/493.html')
        assert page.goto(song).status == 404
        server.removed.clear()
        server.overrides.clear()
        context.close()
        browser.close()
        print('PASS PWA: saved/unsaved offline navigation, revoked index, MIDI denial, removed page 404', flush=True)


def test_audio_through_curl(url):
    """Fetch the real CDN files through curl when Chromium's trust store differs."""
    from subprocess import check_output
    from playwright.sync_api import sync_playwright, expect

    cache = {}
    def supply_cdn(route):
        address = route.request.url
        if address not in cache:
            cache[address] = check_output(['curl', '-fsSL', '--max-time', '15', address])
        route.fulfill(body=cache[address], headers={'Access-Control-Allow-Origin': '*'})

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv('HYMNS_CHROMIUM', '/usr/bin/chromium'))
        context = browser.new_context(service_workers='block')
        page = context.new_page()
        page.route('https://storage.googleapis.com/magentadata/**', supply_cdn)
        page.route('https://cdn.jsdelivr.net/combine/**', supply_cdn)
        page.route('https://fonts.googleapis.com/**', lambda route: route.abort())
        assert page.goto(url + '/Hymns/songs/21/493.html', wait_until='domcontentloaded').status == 200
        page.wait_for_function("selectedHymn?.id === '21-493' && player.noteSequence?.notes?.length", timeout=45000)
        assert page.evaluate("phase === 'idle'")
        page.click('#settingsToggle')
        page.click('#repLoop')
        assert page.evaluate('repeatTarget === 0')
        page.click('#repLoop')
        page.locator('#tempoSlider').fill('150')
        assert page.evaluate('selectedTempoRate === 1.5')
        page.locator('#tempoSlider').fill('50')
        assert page.evaluate('selectedTempoRate === 0.5')
        page.click('#voiceSeg [data-voice="piano"]')
        page.click('#playBtn')
        page.wait_for_function("section?.dur > 0 && phase === 'prelude'", timeout=45000)
        expect(page.locator('#progressBox')).to_be_visible()
        page.evaluate("selectHymn(hymns.find(h => h.id === '21-465'))")
        assert page.evaluate("phase !== 'idle' && playingHymn.id === '21-493' && selectedHymn.id === '21-465'")
        page.click('#stopBtn')
        assert page.evaluate("phase === 'idle'")
        browser.close()
        print('PASS real MIDI/sample decode and playback controls with curl for CDN (audio not listened to)', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', action='store_true')
    parser.add_argument('--screenshots', type=Path)
    parser.add_argument('--audio-via-curl', action='store_true', help='exercise real browser playback using curl for external CDN assets')
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    class BothPaths(Handler):
        def translate_path(self, path):
            return super().translate_path(path.removeprefix('/Hymns') if path.startswith('/Hymns/') else path)
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(BothPaths, directory=OUT)) as server:
        server.overrides, server.removed = {}, set()
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            origin = f'http://127.0.0.1:{server.server_port}'
            prefixes = ['/', '/Hymns/']
            all_pages(origin, prefixes)
            if args.browser:
                browser_checks(origin, server, prefixes, args.screenshots)
            if args.audio_via_curl:
                test_audio_through_curl(origin)
        finally:
            server.shutdown()
