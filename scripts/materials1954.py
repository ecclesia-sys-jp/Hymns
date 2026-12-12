"""Attach selected 1954 resources to the generated Pages build only."""
import hashlib,json,shutil,zipfile
from pathlib import Path
from xml.etree import ElementTree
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

def attach(root,out):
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
    # Bundle with existing PWA shell files so the same service-worker version covers all UI changes.
    def modify(path,changes,append=None):
        p=out/path;s=p.read_text(encoding='utf-8')
        for old,new in changes:
            if s.count(old)!=1:raise RuntimeError(f'組み込み位置を確認してください {path} {old}')
            s=s.replace(old,new)
        if append:s+='\n'+(root/'scripts'/append).read_text(encoding='utf-8')
        p.write_text(s,encoding='utf-8')
    modify('index.html',[
        ('楽譜と歌詞は掲載していません。曲名の欄には、索引として初行（歌い出し）だけを表示しています。歌詞はお手元の歌集をご覧ください。','讃美歌（1954）では「資料あり」の曲を選ぶと、楽譜や歌詞など、その曲で利用できる資料が表示されます。'),
        ('歌詞本文・楽譜は掲載していません。','讃美歌（1954）の「歌詞を読む」は曲の操作画面で開けます。全節伴奏のMP3は、節数を設定する演奏機能とは別に再生できます。'),
        ('\n</div>\n\n<script src="js/app.js"', '\n  <section id="resources1954" aria-label="讃美歌1954の資料" hidden></section>\n</div>\n\n<script src="js/app.js"')])
    modify('css/style.css',[],'materials1954.css')
    modify('js/app.js',[
        ('partsRow.hidden=!SECTIONS.length;', '''const available = activeBook==='1954' ? scopedHymns().filter(h=>h.materials1954).length : 0;
    if(available){
      const chip=document.createElement('button');
      chip.className='filter-chip';chip.dataset.filter='resources';
      chip.innerHTML=chipHtml('資料あり',available);
      partsRow.prepend(chip);
    }
    partsRow.hidden=!SECTIONS.length && !available;'''),
        ('if (currentFilter === \'has_midi\' && !isPlayable(h)) return false;', '''if (currentFilter==='resources' && !h.materials1954) return false;
      if (currentFilter === 'has_midi' && !isPlayable(h)) return false;'''),
        ("unavailMsg.textContent = '音楽の著作権を調査中です。';", "unavailMsg.textContent = h.materials1954 ? '節ごとに演奏するMIDIは準備中です。' : '音楽の著作権を調査中です。';"),
        ("unavailHolder.textContent = h.sourceNote || '';", "unavailHolder.textContent = h.materials1954 ? '' : (h.sourceNote || '');"),
        ('selectedHymn = h;', 'selectedHymn = h;\n    showResources1954(h);'),
        ('    selectedHymn = null;', '    selectedHymn = null;\n    showResources1954(null);'),
        ('    playingHymn = h;', '    pauseRecording1954();\n    playingHymn = h;'),
        ('li.title = hymnLabel(h);',"""li.title = hymnLabel(h);
      if(h.book==='1954' && h.materials1954){
        const tag=document.createElement('span');
        tag.className='resource-tag'; tag.textContent='資料あり';
        li.querySelector('.hymn-meta').prepend(tag);
      }""")], 'materials1954.js')
