  const appBase = new URL('.', document.baseURI);
  let hymns = [];
  let books = [];
  let activeBook = "21";
  const bookSelect = document.getElementById("bookSelect");
  const bookNote = document.getElementById("bookNote");

  // html-midi-player が内部で使う Magenta core（CDN バンドルがグローバル変数 core として公開）
  const mm = window.core;

  // iPhone・iPad：マナーモード（消音）にしていても伴奏の音が出るようにする（iOS 17 以降の Safari）。
  // 初期設定の "ambient" だと、消音にしたときに Web Audio の音も消えてしまう。
  // 対応していないブラウザでは何もしない。
  function setPlaybackAudioSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch (e) {}
  }
  setPlaybackAudioSession();

  // BEGIN playback audio compatibility
  // Magenta 1.23.1 uses the global Tone.js AudioContext.
  class AudioPlaybackError extends Error {
    constructor(message, code) { super(message); this.code = code; }
  }
  function playbackContext() {
    const tone = window.Tone;
    return tone && (typeof tone.getContext === 'function' ? tone.getContext() : tone.context);
  }
  function playbackContextState() {
    const ctx = playbackContext();
    return ctx && (ctx.rawContext?.state || ctx.state);
  }
  function playbackClockMs() {
    const ctx = playbackContext();
    const t = ctx && (ctx.rawContext?.currentTime ?? ctx.currentTime);
    return typeof t === 'number' ? t * 1000 : performance.now();
  }
  // iOS: a zero-valued buffer on the EXISTING context, only in a direct play gesture.
  // No audible tone, no new context, and no automatic music playback.
  function warmPlaybackContext(raw) {
    let source;
    try {
      if (!raw || typeof raw.createBufferSource !== 'function') return;
      source = raw.createBufferSource();
      source.buffer = raw.createBuffer(1, 1, raw.sampleRate);
      source.connect(raw.destination);
      source.onended = () => { try { source.disconnect(); } catch(e) {} };
      source.start(0);
    } catch(e) { try { source?.disconnect(); } catch(_) {} }
  }
  // Safari can resolve the resume promise before its state changes, or leave it
  // pending while displaying a system confirmation. Observe the real state,
  // rather than treating the first promise settlement as the definitive result.
  function resumePlaybackAudio(timeoutMs = 15000, userGesture = false) {
    setPlaybackAudioSession();
    const tone = window.Tone;
    const ctx = playbackContext();
    if (!ctx) return Promise.reject(new AudioPlaybackError('音声ライブラリを読み込めませんでした','A01'));
    if (playbackContextState() === 'running') return Promise.resolve();
    const raw = ctx.rawContext || ctx;
    if (playbackContextState() === 'closed') return Promise.reject(new AudioPlaybackError('音声処理が終了しています','A02'));
    const requests = [];
    const request = fn => {
      try { requests.push(Promise.resolve(fn())); }
      catch(e) { requests.push(Promise.reject(e)); }
    };
    // In interrupted state use the underlying context directly. On the initial
    // user tap both routes are requested synchronously, before any async work.
    if (typeof tone.start === 'function') request(() => tone.start());
    else if (typeof ctx.resume === 'function') request(() => ctx.resume());
    if (raw !== ctx && typeof raw.resume === 'function' &&
        (userGesture || playbackContextState() === 'interrupted' || !requests.length)) {
      request(() => raw.resume());
    }
    if (userGesture && isIOS()) warmPlaybackContext(raw);

    return new Promise((resolve,reject) => {
      let done = false, poll, timeout;
      const finish = (error) => {
        if (done) return;
        done = true; clearInterval(poll); clearTimeout(timeout);
        if (error) reject(error); else resolve();
      };
      const check = () => {
        const state = playbackContextState();
        if (state === 'running') finish();
        else if (state === 'closed') finish(new AudioPlaybackError('音声処理が終了しています','A02'));
      };
      poll = setInterval(check, 100);
      timeout = setTimeout(() => {
        check();
        if (done) return;
        const state = playbackContextState();
        finish(new AudioPlaybackError('音声の有効化がタイムアウトしました',
          state === 'interrupted' ? 'A04' : state === 'suspended' ? 'A03' : 'A05'));
      }, timeoutMs);
      // Handle rejected resume promises; another route or a later state change
      // can still succeed. Never treat a rejected promise as permission.
      for (const p of requests) p.then(check, check);
      check();
    });
  }
  // END playback audio compatibility

  const listEl = document.getElementById('hymnList');
  const searchInput = document.getElementById('searchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const resultCount = document.getElementById('resultCount');
  const kbdToggle = document.getElementById('kbdToggle');
  const statusSummary = document.getElementById('statusSummary');
  const appHeader = document.getElementById('appHeader');
  const partsRow = document.getElementById('partsRow');
  const chipHasMidi = document.getElementById('chipHasMidi');
  const playerSheet = document.getElementById('playerSheet');
  const nowPlaying = document.getElementById('nowPlaying');
  const nextUp = document.getElementById('nextUp');
  const sheetNote = document.getElementById('sheetNote');
  const player = document.getElementById('midiPlayer');          // 節（最終節以外）用
  const introPlayer = document.getElementById('midiPlayerIntro');   // 前奏用
  const finalPlayer = document.getElementById('midiPlayerFinal');   // 最終節用
  const amenPlayer = document.getElementById('midiPlayerAmen');     // アーメン用
  const allPlayers = [player, introPlayer, finalPlayer, amenPlayer];

  const playBtn = document.getElementById('playBtn');
  const playRow = document.getElementById('playRow');
  const unavailBox = document.getElementById('unavailBox');
  const unavailMsg = document.getElementById('unavailMsg');
  const unavailHolder = document.getElementById('unavailHolder');
  const sheetHolder = document.getElementById('sheetHolder');
  const sheetNum = document.getElementById('sheetNum');
  const sheetName = document.getElementById('sheetName');
  const sheetMeta = document.getElementById('sheetMeta');
  const settingsSummary = document.getElementById('settingsSummary');
  const settingsToggle = document.getElementById('settingsToggle');
  const settingsBox = document.getElementById('settingsBox');
  const playButtons = [playBtn];
  const repMinus = document.getElementById('repMinus');
  const repPlus = document.getElementById('repPlus');
  const repValue = document.getElementById('repValue');
  const repLoop = document.getElementById('repLoop');
  const repHint = document.getElementById('repHint');
  const amenRow = document.getElementById('amenRow');
  const progressBox = document.getElementById('progressBox');
  const progressLabel = document.getElementById('progressLabel');
  const progressSub = document.getElementById('progressSub');
  const progressFill = document.getElementById('progressFill');
  const stopBtn = document.getElementById('stopBtn');

  const setlistBox = document.getElementById('setlistBox');
  const setlistItems = document.getElementById('setlistItems');

  let currentFilter = 'all';
  let selectedHymn = null;  // シートに表示中の曲（演奏ボタンで開始する曲）
  let playingHymn = null;   // 演奏シーケンス中（または直前に演奏した）曲
  let repeatTarget = 4;      // 歌う節数（0 = 連続）
  let repeatFor = null;      // repeatTarget をどの曲に合わせて設定したか（B-3）
  let lastFiniteRepeat = 4;  // 「連続」を解除したときに戻す節数
  let introOn = true;        // 前奏あり／なし（B-1）
  let amenOn = true;         // アーメンあり／なし（アーメン音源がある曲だけ有効）
  let voice = 'organ';       // 音色（B-11）
  let voiceForBook = null;   // 既定音色を適用済みの歌集
  let playCount = 0;
  let phase = 'idle'; // 'idle' | 'prelude' | 'verses' | 'amen'
  let useAmen = false;
  let breathTimer = null;
  let noteTimer = null;
  const PINS_KEY = 'pocket_sogaku_pins_v1';
  function readPins() { try { const raw=localStorage.getItem(PINS_KEY); const a=JSON.parse(raw ?? localStorage.getItem('hymn21_pins') ?? '[]'); return Array.isArray(a) ? a.filter(x=>typeof x==='string'||typeof x==='number').map(x=>raw===null?'21-'+x:String(x)) : []; } catch { return []; } }
  function savePins() { try { localStorage.setItem(PINS_KEY, JSON.stringify(pinnedNums)); } catch {} }
  let pinnedNums = readPins();

  // 競合対策（A-6）：処理ごとの「世代番号」。古い世代の非同期処理は結果を捨てる
  let playToken = 0;    // 演奏シーケンス（開始・停止のたびに増える）
  let selectToken = 0;  // 曲選択（MIDI 自動検出の待ち合わせ用）
  // 音源の読み込み状態はプレーヤーごとに管理する（loaderOf 参照）

  function isActive() {
    return phase !== 'idle';
  }

  function escapeHtml(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function bookOf(h) { return books.find(b => b.id === h.book); }
  function scopedHymns() { return hymns.filter(h => activeBook === 'all' || h.book === activeBook); }
  function titleOf(h) { return h.title || '初行未確認'; }
  function hymnLabel(h) {
    return `${bookOf(h)?.short || h.book}・${h.num}番 ${titleOf(h)}`;
  }

  function isPlayable(h) {
    return Boolean(h && h.midi && h.approved && (['pd','melody_pd','licensed'].includes(h.status) || (['K','1954','II'].includes(h.book) && h.sharedFrom21 && h.status!=='copyrighted')));
  }

  function formatPaddedNum(numStr) { return String(numStr).replace(/^\d+/, n => n.padStart(3, '0')); }
  function getCandidateMidiPath(h) { return `midi/${h.book}/${formatPaddedNum(h.num)}.mid`; }
  function getCandidateAmenPath(h) { return `midi/${h.book}/${formatPaddedNum(h.num)}_a.mid`; }

  function getBadgeHtml(h) {
    if (h.sharedFrom21) return '<span class="badge badge-mpd">21版参考伴奏</span>';
    if (h.status === 'pending') return '<span class="badge badge-cr">判定保留</span>';
    if (h.status === 'licensed') return '<span class="badge badge-pd">許諾済</span>';
    if (h.status === 'copyrighted') {
      return '<span class="badge badge-cr">著作権あり</span>';
    }
    return h.status === 'pd'
      ? '<span class="badge badge-pd">PD</span>'
      : '<span class="badge badge-mpd">旋律PD</span>';
  }

  // F-1：一覧の右端の印（演奏できる／準備中／著作権／演奏中）
  function stateMarkHtml(h, isPlayingItem) {
    if (isPlayingItem) return `<span class="play-mark now" role="img" aria-label="演奏中">${ICONS.note}</span>`;
    if (h.status === 'copyrighted') return '<span aria-label="音源なし（著作権）">著作権</span>';
    if (isPlayable(h)) return `<span class="play-mark" role="img" aria-label="演奏できる">${ICONS.play}</span>`;
    if (h.status === 'pending') return '確認中';
    return '<span aria-label="準備中">準備中</span>';
  }

  // 線のアイコン（G-1：絵文字は端末で見え方が変わるため使わない）
  const ICONS = {
    play: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/></svg>',
    stop: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none"/></svg>',
    restart: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/></svg>',
    note: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5" fill="currentColor"/><circle cx="16.5" cy="15.5" r="2.5" fill="currentColor"/></svg>',
    star: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.8l2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z"/></svg>',
    starFill: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.8l2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z" fill="currentColor"/></svg>',
    close: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    down: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 9.5l5.5 5.5 5.5-5.5"/></svg>',
    up: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 14.5l5.5-5.5 5.5 5.5"/></svg>',
    install: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M12 7.5v7M9 11.5l3 3 3-3"/></svg>',
    share: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11.5M8 7l4-4 4 4"/><path d="M6.5 11H6a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 18 11h-.5"/></svg>',
  };

  // 区分の名前のローマ数字（Ⅰ〜Ⅶ）は明朝体で表示する（G-9）
  function romanHtml(label) {
    return String(label).replace(/^([ⅠⅡⅢⅣⅤⅥⅦ])\s*/, '<span class="roman">$1</span>');
  }

  function chipHtml(label, count, iconName) {
    const ic = iconName && ICONS[iconName] ? ICONS[iconName] : '';
    return `${ic}${romanHtml(escapeHtml(label))}<span class="chip-count">${count}</span>`;
  }

  function updateMidiCounts() {
    const count = scopedHymns().filter(isPlayable).length;
    chipHasMidi.innerHTML = chipHtml(chipHasMidi.dataset.label, count, chipHasMidi.dataset.icon);
  }

  // 目次の大項目（『讃美歌21』目次のローマ数字の見出し）と、含まれる番号の範囲
  let PARTS = {};
  // 目次の小見出し（『讃美歌21』目次の区分）。[最初の番号, 最後の番号, 大項目, 小見出し]
  let SECTIONS = [];
  function mainNumber(h) {
    return parseInt(String(h.num).split('-')[0], 10);
  }
  function sectionOf(h) {
    const n = mainNumber(h);
    if (activeBook === "all") return null;
    return SECTIONS.find(sec => n >= sec[0] && n <= sec[1]) || null;
  }

  function inPart(h, key) {
    const range = PARTS[key];
    const n = parseInt(String(h.num).split('-')[0], 10);
    return Boolean(range) && n >= range[0] && n <= range[1];
  }

  // フィルターの件数をデータから計算して表示する（手書きの件数がずれないように）
  function updateFilterCounts() {
    const counters = { all: () => scopedHymns().length };
    Object.keys(PARTS).forEach(key => {
      counters[key] = () => scopedHymns().filter(h => inPart(h, key)).length;
    });
    document.querySelectorAll('.filter-chip').forEach(chip => {
      const fn = counters[chip.dataset.filter];
      if (fn) chip.innerHTML = chipHtml(chip.dataset.label, fn(), chip.dataset.icon);
    });
  }

  function renderSetlist() {
    setlistItems.innerHTML = '';
    if (pinnedNums.length === 0) {
      setlistBox.classList.remove('has-items');
      return;
    }
    setlistBox.classList.add('has-items');
    let order = 0;
    pinnedNums.forEach(num => {
      const h = hymns.find(item => item.id === num);
      if (!h) return;
      order++;
      const li = document.createElement('li');
      const mark = document.createElement('span');
      mark.className = 'setlist-order';
      mark.textContent = order;
      const open = document.createElement('button');
      open.className = 'setlist-open';
      open.innerHTML = `<b>${escapeHtml(bookOf(h)?.short)}・${escapeHtml(h.num)}</b>${escapeHtml(titleOf(h))}`;
      open.onclick = () => selectHymn(h);
      const remove = document.createElement('button');
      remove.className = 'setlist-remove';
      remove.innerHTML = ICONS.close;
      remove.setAttribute('aria-label', `${h.num}番をリストから外す`);
      remove.onclick = (e) => togglePin(e, h.id);
      li.append(mark, open, remove);
      setlistItems.appendChild(li);
    });
  }

  function togglePin(e, num) {
    e.stopPropagation();
    if (pinnedNums.includes(num)) {
      pinnedNums = pinnedNums.filter(n => n !== num);
    } else {
      pinnedNums.push(num);
    }
    savePins();
    renderSetlist();
    renderList();
  }

  // 検索用の正規化（B-13）：全角英数→半角、カタカナ→ひらがな、小書き文字→大きい文字、
  // 長音・中黒・句読点・かっこ・空白は無視、英字は小文字に
  const SMALL_KANA = { 'ぁ': 'あ', 'ぃ': 'い', 'ぅ': 'う', 'ぇ': 'え', 'ぉ': 'お', 'っ': 'つ', 'ゃ': 'や', 'ゅ': 'ゆ', 'ょ': 'よ', 'ゎ': 'わ', 'ゕ': 'か', 'ゖ': 'け' };
  function normalizeText(str) {
    return String(str || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u30a1-\u30f6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
      .replace(/[ぁぃぅぇぉっゃゅょゎゕゖ]/g, ch => SMALL_KANA[ch])
      .replace(/[\s、。，．,.・･「」『』（）()\[\]［］\/／!！?？'’"”ー〜~-]/g, '');
  }
  // 番号欄の値（全角数字も半角に）
  function normalizeNumber(str) {
    return String(str || '').normalize('NFKC').toUpperCase().replace(/[^0-9A-Z-]/g, '');
  }


  // 検索欄の値を「番号」か「文字」かに分ける（F-5）
  function parseQuery() {
    const raw = String(searchInput.value || '').normalize('NFKC').trim();
    if (/^\d+[AB]?(?:-[A-Z0-9]*)?$/i.test(raw)) {
      return { numQ: normalizeNumber(raw.replace(/-$/, '')).replace(/^0+(?=\d)/,''), q: '' };
    }
    return { numQ: '', q: normalizeText(raw) };
  }

  let lastFiltered = [];
  function renderList() {
    const { numQ, q } = parseQuery();
    const filtered = scopedHymns().filter(h => {
      if (currentFilter==='resources' && !h.materials1954) return false;
      if (currentFilter === 'has_midi' && !isPlayable(h)) return false;
      if (PARTS[currentFilter] && !inPart(h, currentFilter)) return false;
      if (numQ) {
        // 番号欄：枝番なしなら「番号の先頭が一致」、枝番つきなら完全一致
        if (!h.num.toUpperCase().startsWith(numQ)) return false;
      }
      if (!q) return true;
      return h._search.includes(q);
    });

    lastFiltered = filtered;
    // 件数は、絞り込み・検索をしているときだけ出す（F-13）
    const searching = Boolean(numQ || q);
    if (searching || currentFilter !== 'all') {
      resultCount.textContent = filtered.length
        ? `${searching ? '検索結果' : '絞り込み'}：${filtered.length}曲`
        : '';
      statusSummary.hidden = !filtered.length;
    } else {
      statusSummary.hidden = true;
    }
    listEl.innerHTML = '';

    const frag = document.createDocumentFragment();
    if (!filtered.length) {
      const empty = document.createElement('li');
      empty.className = 'empty-list';
      empty.textContent = searching ? '見つかりませんでした。番号や言葉を確かめてください。' : 'この区分の曲はありません。';
      frag.appendChild(empty);
    }
    let lastSection = null;
    filtered.forEach(h => {
      // 目次の小見出し（検索中は出さない）
      if (!searching) {
        const sec = sectionOf(h);
        if (sec && sec !== lastSection) {
          lastSection = sec;
          const head = document.createElement('li');
          head.className = 'section-head';
          head.setAttribute('role', 'presentation');
          const range = sec[0] === sec[1] ? `${sec[0]}` : `${sec[0]}–${sec[1]}`;
          head.innerHTML = `<span class="sec-part">${romanHtml(escapeHtml(sec[2]))}</span><span>${escapeHtml(sec[3])}</span><span class="sec-range">${range}</span>`;
          frag.appendChild(head);
        }
      }
      const li = document.createElement('li');
      const isPlayingItem = isActive() && playingHymn && playingHymn.id === h.id;
      const isSelected = !isPlayingItem && selectedHymn && selectedHymn.id === h.id;
      let stateClass = 'no-midi';
      if (h.status === 'copyrighted') {
        stateClass = 'copyrighted';
      } else if (isPlayable(h)) {
        stateClass = 'can-play';
      }

      li.className = `hymn-item ${stateClass}${isPlayingItem ? ' playing' : ''}${isSelected ? ' selected' : ''}`;

      const isPinned = pinnedNums.includes(h.id);
      // 2行目：Tune名・旧番号（長い場合は「…」で省略）。区分のバッジは操作画面に出す
      const metaText = [activeBook === "all" ? bookOf(h)?.name : "", h.sharedFrom21 ? '21版参考伴奏・'+h.sharedFrom21+'番' : '', h.tune, h.sharedFrom21 ? '' : h.old].filter(Boolean).join('　');

      li.innerHTML = `
        <div class="hymn-num${h.num.length > 3 ? ' long' : ''}">${escapeHtml(h.num)}</div>
        <div class="hymn-main">
          <div class="hymn-title">${escapeHtml(titleOf(h))}</div>
          <div class="hymn-meta">${escapeHtml(metaText)}</div>
        </div>
        <button class="pin-btn ${isPinned ? 'pinned' : ''}" title="${isPinned ? 'リストから外す' : 'プレイリストに追加'}" aria-label="${isPinned ? 'リストから外す' : 'プレイリストに追加'}" aria-pressed="${isPinned}">${isPinned ? ICONS.starFill : ICONS.star}</button>
        <div class="hymn-state">${stateMarkHtml(h, isPlayingItem)}</div>
      `;
      li.title = hymnLabel(h);
      if(h.book==='1954' && h.materials1954){
        const tag=document.createElement('span');
        tag.className='resource-tag'; tag.textContent='資料あり';
        li.querySelector('.hymn-meta').prepend(tag);
      }

      li.querySelector('.pin-btn').onclick = (e) => togglePin(e, h.id);
      li.onclick = () => selectHymn(h);
      frag.appendChild(li);
    });
    listEl.appendChild(frag);
  }

  function clearTimers() {
    if (breathTimer) {
      clearTimeout(breathTimer);
      breathTimer = null;
    }
  }

  // 操作画面の小さな状態表示（空なら隠す）
  function setStatus(text) {
    nowPlaying.textContent = text || '';
    nowPlaying.hidden = !text;
  }

  // 待機中は曲名を見出しに出しているので、状態表示は空にする
  function idleLabel(h) {
    return '';
  }

  // 操作画面の見出し：番号と初行を大きく、区分のバッジと Tune名を小さく（F-8）
  function updateSheetHeader() {
    const h = selectedHymn;
    if (!h) {
      sheetNum.textContent = '';
      sheetName.textContent = '曲を選択してください';
      sheetMeta.innerHTML = '';
      return;
    }
    sheetNum.textContent = `${bookOf(h)?.short}・${h.num}`;
    sheetName.textContent = titleOf(h);
    sheetName.title = titleOf(h);
    const meta = [h.sharedFrom21 ? '讃美歌21・'+h.sharedFrom21+'番' : h.old, h.tune].filter(Boolean).join('　');
    sheetMeta.innerHTML = `${getBadgeHtml(h)}<span class="meta-text">${escapeHtml(meta)}</span>`;
  }

  // 設定の要約（F-8）：「4節・前奏あり・アーメンあり・標準・オルガン」
  function tempoPercent(rate) {
    return Math.round(rate * 100);
  }
  function updateSummary() {
    const parts = [];
    parts.push(repeatTarget === 0 ? '連続' : `${repeatTarget}節${selectedHymn&&!selectedHymn.verses?'（仮）':''}`);
    parts.push(`前奏${introOn ? 'あり' : 'なし'}`);
    if (selectedHymn && selectedHymn.amenMidi) parts.push(`アーメン${amenOn ? 'あり' : 'なし'}`);
    parts.push(`速度${tempoPercent(selectedTempoRate)}%`);
    parts.push(voice === 'piano' ? 'ピアノ' : 'オルガン');
    // 項目の途中で改行されないよう、項目ごとにまとめる
    settingsSummary.innerHTML = parts.map(t => `<span class="sum-item">${t}</span>`).join('・');
  }

  function setSettingsOpen(open) {
    settingsBox.hidden = !open;
    settingsToggle.innerHTML = open ? `閉じる${ICONS.up}` : `変更${ICONS.down}`;
    settingsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    fitBodyPadding();
  }
  settingsToggle.onclick = () => setSettingsOpen(settingsBox.hidden);

  // シート内の短い案内（数秒で消える）
  function flashNote(text) {
    sheetNote.textContent = text;
    sheetNote.hidden = false;
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      sheetNote.hidden = true;
      noteTimer = null;
    }, 3500);
  }

  // 演奏ボタンは「選択中の曲が演奏可能か」、停止ボタンは「演奏中か」で切り替える
  function refreshButtons() {
    if (!isActive()) applyVoiceDefaultFor(selectedHymn);
    const playable = isPlayable(selectedHymn);
    playButtons.forEach(b => { b.disabled = !playable; });
    updateAmenRow();
    stopBtn.disabled = !isActive();
    // 演奏中は「停止」を大きく、演奏ボタンは小さな「最初から」にする
    const playing = isActive();
    playRow.classList.toggle('is-playing', playing);
    const sameHymn = playing && selectedHymn && playingHymn && selectedHymn.id === playingHymn.id;
    playBtn.innerHTML = !playing ? `${ICONS.play}<span>演奏開始</span>`
      : (sameHymn ? `${ICONS.restart}<span>最初から</span>` : `${ICONS.play}<span>この曲を開始</span>`);
    updateSheetHeader();
    updateSummary();
    updateCompact();
  }

  // C-4：演奏していないときに演奏できない曲を選んだら、案内だけの簡単な表示にする
  function updateCompact() {
    const h = selectedHymn;
    const compact = Boolean(h && !isActive() && !isPlayable(h));
    if (compact) {
      if (h.status === 'copyrighted') {
        unavailMsg.textContent = 'この曲は著作権で保護されているため、音源はありません。';
        unavailHolder.textContent = h.cr ? `権利者：${h.cr}` : '';
      } else if (h.status === 'pending') {
        unavailMsg.textContent = h.materials1954 ? '節ごとに演奏するMIDIは準備中です。' : '音楽の著作権を調査中です。';
        unavailHolder.textContent = h.materials1954 ? '' : (h.sourceNote || '');
      } else if (!h._midiChecked) {
        unavailMsg.textContent = '音源を確認しています…';
        unavailHolder.textContent = '';
      } else {
        unavailMsg.textContent = '公開承認済みの音源はまだありません（準備中）。';
        unavailHolder.textContent = '';
      }
    }
    // 演奏できる曲でも、権利者の記載がある場合（歌詞の権利者、出版局以外の和声づけなど）はパネルに表示
    const holder = h && !compact && h.sharedFrom21 ? `${h.reuseNote||''}讃美歌21・${h.sharedFrom21}番の公開済み音源です。${h.amenMidi?(h.amenMidi.startsWith(getCandidateAmenPath(h)+'?')?'アーメンはこの歌集の専用音源です。':'アーメンも21版の音源です。'):''}調・リズム・節数をご確認ください。` : (h && !compact && h.cr ? `権利者：${h.cr}` : '');
    sheetHolder.textContent = holder;
    sheetHolder.hidden = !holder;
    const changed = playerSheet.classList.contains('compact') !== compact;
    playerSheet.classList.toggle('compact', compact);
    unavailBox.hidden = !compact;
    if (changed) fitBodyPadding();
  }

  // 演奏中（または演奏直後）に別の曲を選んだときの案内（A-5）
  function updateNextUp() {
    if (!selectedHymn || !playingHymn || selectedHymn.id === playingHymn.id) {
      nextUp.hidden = true;
      return;
    }
    let note;
    if (selectedHymn.status === 'copyrighted') {
      note = '（著作権のため音源はありません）';
    } else if (!isPlayable(selectedHymn)) {
      note = '（音源は準備中です）';
    } else if (isActive()) {
      note = '。「この曲を開始」を押すと、今の演奏を止めてこの曲に切り替えます。';
    } else {
      note = '。「演奏開始」で始められます。';
    }
    nextUp.textContent = `選んだ曲：${hymnLabel(selectedHymn)}${note}`;
    nextUp.hidden = false;
  }

  function refreshUi() {
    refreshButtons();
    updateNextUp();
    renderList();
  }

  // 演奏シーケンスを止める（世代番号を進め、待機中の処理をすべて無効にする）
  function stopPlayback() {
    playToken++;
    clearTimers();
    phase = 'idle';
    allPlayers.forEach(el => {
      try { el.stop(); } catch (e) {}
    });
  }

  function onSequenceEnd(message) {
    phase = 'idle';
    setStatus(message);
    applyDefaultsFor(selectedHymn);
    refreshUi();
    preloadSelected();
    syncWakeLock();
  }

  // パネルの高さに合わせて、一覧の下の余白を確保する
  const wideMedia = window.matchMedia ? window.matchMedia('(min-width: 900px)') : { matches: false };
  function fitBodyPadding() {
    if (wideMedia.matches || playerSheet.classList.contains('hidden')) {
      document.body.style.paddingBottom = '';
    } else {
      document.body.style.paddingBottom = `${playerSheet.offsetHeight + 16}px`;
    }
  }
  window.addEventListener('resize', fitBodyPadding);

  // 見出し（目次の区分）をヘッダーのすぐ下に止めるため、ヘッダーの高さを CSS に伝える
  function syncHeaderHeight() {
    document.documentElement.style.setProperty('--header-h', `${appHeader.offsetHeight}px`);
  }
  window.addEventListener('resize', syncHeaderHeight);
  if (window.ResizeObserver) new ResizeObserver(syncHeaderHeight).observe(appHeader);

  // 区分のボタンの行：右端まで来たら、ぼかしを消す（F-4）
  function syncPartsFade() {
    const atEnd = partsRow.scrollLeft + partsRow.clientWidth >= partsRow.scrollWidth - 4;
    partsRow.classList.toggle('at-end', atEnd);
  }
  partsRow.addEventListener('scroll', syncPartsFade, { passive: true });
  window.addEventListener('resize', syncPartsFade);

  function showPlayerSheet() {
    playerSheet.classList.remove('hidden');
    document.body.classList.remove('panel-hidden');
    fitBodyPadding();
  }

  function hidePlayerSheet() {
    selectToken++;
    stopPlayback();
    playingHymn = null;
    selectedHymn = null;
    showResources1954(null);
    playerSheet.classList.add('hidden');
    document.body.classList.add('panel-hidden');
    nextUp.hidden = true;
    setStatus('');
    refreshButtons();
    renderList();
    fitBodyPadding();
    syncWakeLock();
  }

  document.getElementById('closeSheetBtn').onclick = hidePlayerSheet;

  // ---- テンポ（A-2）：MIDI を NoteSequence として読み込み、時間軸を伸縮して再生する ----
  let selectedTempoRate = 1.0;

  const AMEN_TEMPO_RATE = 0.7; // アーメンの再生速度（倍率）

  function getEffectiveTempoRate() {
    if (phase === 'amen') {
      return AMEN_TEMPO_RATE;
    }
    return selectedTempoRate;
  }

  const baseSeqCache = new Map();

  // ハレルヤ3唱がつく曲（21の328番、1954年版146番、第二編247番）：
  // 前奏＝メロディーのみ、第1節の前＝ハレルヤ3唱→メロディー、第2節以降＝メロディーのみ、最終節のあと＝自動でハレルヤ3唱。
  // h.openingUrl はハレルヤ3唱の音源。結合キーを通信には使用しない。
  function verseSource(h,k) {
    return k===1 && h.openingUrl ? h.openingUrl+'|'+h.midi : h.midi;
  }
  function preludeSource(h) {
    return h.midi;
  }
  function getBaseSequence(url) {
    if(url.includes('|')){
      const [opening,body]=url.split('|');
      return Promise.all([getBaseSequence(opening),getBaseSequence(body)]).then(([a,b])=>{
        const seq=mm.sequences.clone(b), offset=a.totalTime;
        for(const n of seq.notes){ n.startTime=(n.startTime||0)+offset; n.endTime+=offset; }
        seq.notes=mm.sequences.clone(a).notes.concat(seq.notes);
        for(const key of ['controlChanges','pitchBends','timeSignatures','keySignatures','tempos']){
          seq[key]=[...(a[key]||[]).map(e=>({...e})),...(seq[key]||[]).map(e=>({...e,time:(e.time||0)+offset}))];
        }
        seq.totalTime=b.totalTime+offset;
        return seq;
      });
    }
    if (!mm || !mm.urlToNoteSequence || !mm.sequences) {
      return Promise.reject(new Error('再生ライブラリ（Magenta core）を読み込めませんでした'));
    }
    if (!baseSeqCache.has(url)) {
      const p = mm.urlToNoteSequence(new URL(url, appBase).href).catch(err => {
        baseSeqCache.delete(url);
        throw err;
      });
      baseSeqCache.set(url, p);
    }
    return baseSeqCache.get(url);
  }

  // rate > 1 で速く、rate < 1 で遅く。元データは変更せず複製を返す
  function scaleSequence(base, rate) {
    const seq = mm.sequences.clone(base);
    if (rate === 1) return seq;
    const f = 1 / rate;
    seq.notes.forEach(n => {
      n.startTime = (n.startTime || 0) * f;
      n.endTime = (n.endTime || 0) * f;
    });
    ['controlChanges', 'pitchBends', 'timeSignatures', 'keySignatures'].forEach(key => {
      (seq[key] || []).forEach(ev => { ev.time = (ev.time || 0) * f; });
    });
    (seq.tempos || []).forEach(t => {
      t.time = (t.time || 0) * f;
      t.qpm = (t.qpm || 120) * rate;
    });
    seq.totalTime = (seq.totalTime || 0) * f;
    return seq;
  }

  // ---- 前奏の終わり方（本演奏へのつなぎ） ----
  // 1. 最後の音を、元の長さより「約0.75拍」長く保つ（0.5〜0.8秒の範囲に収める）
  // 2. 音を離してから「1拍分」無音にして（0.6〜0.8秒の範囲に収める）、1節目を歌い出す
  const INTRO_HOLD_BEATS = 0.75;
  const INTRO_HOLD_SEC = [0.5, 0.8];
  const INTRO_BREATH_BEATS = 1;
  const INTRO_BREATH_SEC = [0.6, 0.8];

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  // 指定時刻での1拍の長さ（秒）。MIDI のテンポと拍子から求める
  function beatSecondsAt(seq, t) {
    let qpm = 120;
    let num = 4;
    let den = 4;
    (seq.tempos || []).slice().sort((a, b) => (a.time || 0) - (b.time || 0)).forEach(ev => {
      if ((ev.time || 0) <= t + 1e-6 && ev.qpm) qpm = ev.qpm;
    });
    (seq.timeSignatures || []).slice().sort((a, b) => (a.time || 0) - (b.time || 0)).forEach(ev => {
      if ((ev.time || 0) <= t + 1e-6 && ev.numerator && ev.denominator) {
        num = ev.numerator;
        den = ev.denominator;
      }
    });
    let beat = (60 / qpm) * (4 / den);          // 2/2 なら2分音符、3/4 なら4分音符が1拍
    if (den === 8 && num > 3 && num % 3 === 0) beat *= 3; // 6/8・9/8・12/8 は付点4分音符が1拍
    return clamp(beat, 0.3, 2.0);
  }

  // 曲の最後の和音を調べる（最後の打鍵の時点で鳴っている音、または曲の終わりまで鳴る音）
  function finalChordInfo(seq) {
    const notes = seq.notes || [];
    if (!notes.length) return null;
    const lastEnd = Math.max(...notes.map(n => n.endTime || 0));
    const lastOnset = Math.max(...notes.map(n => n.startTime || 0));
    const chord = notes.filter(n => {
      const start = n.startTime || 0;
      const end = n.endTime || 0;
      return (start <= lastOnset + 1e-3 && end > lastOnset + 1e-3) || end >= lastEnd - 0.05;
    });
    return { lastEnd, lastOnset, chord, beat: beatSecondsAt(seq, lastOnset) };
  }

  // 前奏用の版：最後の和音を伸ばし、曲の終わりをその音の終わりにそろえる
  function applyIntroEnding(seq) {
    const info = finalChordInfo(seq);
    if (!info) return { holdSec: 0, breathSec: INTRO_BREATH_SEC[0] };
    const holdSec = clamp(info.beat * INTRO_HOLD_BEATS, INTRO_HOLD_SEC[0], INTRO_HOLD_SEC[1]);
    const breathSec = clamp(info.beat * INTRO_BREATH_BEATS, INTRO_BREATH_SEC[0], INTRO_BREATH_SEC[1]);
    const newEnd = info.lastEnd + holdSec;
    info.chord.forEach(n => { n.endTime = newEnd; });
    // MIDI 末尾の余白を除き、「音を離した瞬間」に再生が終わるようにする
    seq.totalTime = newEnd;
    return { holdSec, breathSec };
  }

  // ---- 節と節のつなぎ目／最終節の終わり方 ----
  // 節のつなぎ目：最後の和音を1拍早く離し、ちょうど1拍の無音のあとに次の節を始める
  const VERSE_RELEASE_EARLY_BEATS = 1; // 何拍早く離すか
  const VERSE_BREATH_BEATS = 1;        // 次の節までの無音（拍）
  const VERSE_MIN_NOTE_BEATS = 0.25;   // 最後の音が短い場合でも、最低この長さは鳴らす
  // 最終節：最後の和音を0.5拍伸ばす。アーメンをつける場合は、そのあと0.8秒のブレス
  const FINAL_HOLD_BEATS = 0.5;
  const AMEN_BREATH_SEC = 0.8;

  // 次の節が続く節の版（無音の1拍を版の中に含めるので、終わったらすぐ次の節を始めればよい）
  function applyVerseJoin(seq) {
    const info = finalChordInfo(seq);
    if (!info) return null;
    const beat = info.beat; // テンポ倍率を反映済みの MIDI から求めるので「現在のテンポ」の1拍
    const target = info.lastEnd - beat * VERSE_RELEASE_EARLY_BEATS;
    let releaseAt = 0;
    info.chord.forEach(n => {
      const start = n.startTime || 0;
      n.endTime = Math.max(start + beat * VERSE_MIN_NOTE_BEATS, Math.min(n.endTime || 0, target));
      releaseAt = Math.max(releaseAt, n.endTime);
    });
    seq.totalTime = releaseAt + beat * VERSE_BREATH_BEATS;
    return { beat, releaseAt };
  }

  // 最終節の版：最後の和音を0.5拍伸ばし、音を離した瞬間に再生が終わるようにする
  function applyFinalEnding(seq) {
    const info = finalChordInfo(seq);
    if (!info) return null;
    const newEnd = info.lastEnd + info.beat * FINAL_HOLD_BEATS;
    info.chord.forEach(n => { n.endTime = newEnd; });
    seq.totalTime = newEnd;
    return { beat: info.beat };
  }

  const ENDING_VARIANTS = {
    intro: applyIntroEnding,
    mid: applyVerseJoin,
    final: applyFinalEnding,
  };

  // ---- 音色（B-11）：すべての音（打楽器を除く）の音色番号を差し替える ----
  // GM 音色番号（0 始まり）：19 = チャーチオルガン、0 = アコースティックピアノ
  const VOICE_PROGRAMS = { organ: 19, piano: 0 };
  let voiceFallbackNotified = false;

  function applyVoice(seq) {
    const prog = VOICE_PROGRAMS[voice];
    if (prog === undefined) return null;
    (seq.notes || []).forEach(n => {
      if (!n.isDrum) n.program = prog;
    });
    return prog;
  }

  // 音色データにその音色がない場合（音が出なくなる）に備えた確認
  function checkVoiceAvailable(el, prog) {
    try {
      const sf = el.player && el.player.soundFont;
      if (prog === null || !sf || !sf.instruments || sf.instruments.has(prog)) return;
      if (!voiceFallbackNotified) {
        voiceFallbackNotified = true;
        flashNote('選んだ音色が使えないため、もとの音色で演奏します');
      }
      delete VOICE_PROGRAMS[voice];
    } catch (e) {}
  }

  const loaders = new Map();
  function loaderOf(el) {
    if (!loaders.has(el)) loaders.set(el, { seq: 0, key: null, timing: null });
    return loaders.get(el);
  }

  function waitForPlayerLoad(el, timeoutMs = 30000) {
    return new Promise(resolve => {
      const onLoad = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        el.removeEventListener('load', onLoad);
        resolve(false);
      }, timeoutMs);
      el.addEventListener('load', onLoad, { once: true });
    });
  }

  // 指定プレーヤーに、URL・倍率・版の音源を読み込む。
  // 版：'main' そのまま／'intro' 前奏／'mid' 次の節が続く節／'final' 最終節
  // 後から同じプレーヤーで別の読み込みが始まった場合は false
  async function ensureLoaded(el, url, rate, variant = 'main') {
    const st = loaderOf(el);
    const key = `${url}@${rate}#${variant}#${voice}`;
    if (st.key === key && el.noteSequence) return true;
    const my = ++st.seq;
    const base = await getBaseSequence(url);
    if (my !== st.seq) return false;
    const seq = scaleSequence(base, rate);
    const prog = applyVoice(seq);
    const timing = ENDING_VARIANTS[variant] ? ENDING_VARIANTS[variant](seq) : null;
    st.key = null;
    const loaded = waitForPlayerLoad(el);
    el.noteSequence = seq; // 毎回新しい複製を渡すので、必ず load イベントが発生する
    const ok = await loaded;
    if (my !== st.seq) return false;
    if (!ok) throw new Error('音源の準備がタイムアウトしました');
    st.key = key;
    st.timing = timing;
    checkVoiceAvailable(el, prog);
    return true;
  }

  // 待機中に、演奏で使う版をすべて先読みしておく（演奏中は差し替えると止まるので行わない）
  function preloadSelected() {
    if (isActive() || !isPlayable(selectedHymn)) return;
    const h = selectedHymn;
    const ignore = () => {};
    ensureLoaded(player, verseSource(h,1), selectedTempoRate, 'mid').catch(ignore);
    ensureLoaded(finalPlayer, verseSource(h,repeatTarget), selectedTempoRate, 'final').catch(ignore);
    ensureLoaded(introPlayer, preludeSource(h), selectedTempoRate, 'intro').catch(ignore);
    if (h.openingUrl) ensureLoaded(amenPlayer, h.openingUrl, selectedTempoRate, 'main').catch(ignore);
    else if (h.amenMidi) ensureLoaded(amenPlayer, h.amenMidi, AMEN_TEMPO_RATE, 'main').catch(ignore);
  }

  function onAudioError(e) {
    console.error(e);
    stopPlayback();
    const hint = !playbackContext() ? 'インターネット接続を確認してページを再読み込みしてください。' :
      isIOS() ? 'もう一度「演奏開始」を押してください。アプリ内ブラウザの場合はSafariで直接開いてお試しください。' :
      'もう一度「演奏開始」を押してください。音量や出力先も確認してください。';
    onSequenceEnd('音声を再生できませんでした（' + (e.code || 'A05') + '）。' + hint);
  }

  function onLoadError(e, srcPath) {
    if (e instanceof AudioPlaybackError) { onAudioError(e); return; }
    console.error(e);
    onSequenceEnd('音源を読み込めませんでした。電波のよい所で、もう一度「演奏開始」を押してください。');
  }

  // ---- 演奏の進み具合（B-5） ----
  let section = null; // { start: ms, dur: ms }
  let progressRaf = null;

  function beginSection(el) {
    const ns = el.noteSequence;
    section = { start: playbackClockMs(), dur: Math.max(1, ((ns && ns.totalTime) || 1) * 1000) };
  }

  function progressText() {
    const total = repeatTarget === 0 ? '∞' : repeatTarget;
    if (phase === 'prelude') return { label: '前奏', sub: total === '∞' ? 'このあと連続で演奏します' : `このあと${total}節` };
    if (phase === 'verses') {
      const fin = isFinalVerse(playCount);
      const of = total === '∞' ? '連続（停止を押すまで）' : `全${total}節`;
      return { label: `${playCount}節目`, sub: fin ? (playingHymn?.openingUrl ? `${of}・最後の節（このあとハレルヤ）` : useAmen ? `${of}・最後の節（このあとアーメン）` : `${of}・最後の節`) : of };
    }
    if (phase === 'amen') return { label: playingHymn?.openingUrl ? 'ハレルヤ' : 'アーメン', sub: '' };
    return { label: '—', sub: '' };
  }

  function updateProgress() {
    progressRaf = null;
    if (!isActive()) {
      progressBox.hidden = true;
      fitBodyPadding();
      return;
    }
    if (progressBox.hidden) {
      progressBox.hidden = false;
      fitBodyPadding();
    }
    const t = progressText();
    progressLabel.textContent = section ? t.label : '準備中…';
    progressSub.textContent = section ? t.sub : '';
    const ratio = section ? Math.min(1, (playbackClockMs() - section.start) / section.dur) : 0;
    progressFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    progressRaf = requestAnimationFrame(updateProgress);
  }

  function kickProgress() {
    if (progressRaf === null) progressRaf = requestAnimationFrame(updateProgress);
  }

  // 指定プレーヤーで、指定の版を最初から鳴らす（準備済みならすぐ始まる）
  // followTempo：準備中にテンポのツマミが動いたら、新しい速さで読み込み直してから鳴らす
  async function playOn(el, url, variant, rate, followTempo = false) {
    const token = playToken;
    try {
      let ok = await ensureLoaded(el, url, rate, variant);
      while (followTempo && ok && token === playToken && selectedTempoRate !== rate) {
        rate = selectedTempoRate;
        ok = await ensureLoaded(el, url, rate, variant);
      }
      if (!ok || token !== playToken) return;
      await resumePlaybackAudio();
      if (token !== playToken) return;
      el.currentTime = 0;
      el.start();
      beginSection(el);
    } catch (e) {
      if (token !== playToken) return;
      onLoadError(e, url);
    }
  }

  // k 節目が最終節かどうか（「連続」のときは最終節なし）
  function isFinalVerse(k) {
    return repeatTarget !== 0 && k >= repeatTarget;
  }

  function verseLabel(k) {
    const total = repeatTarget === 0 ? '連続' : `全${repeatTarget}節`;
    return `${k}節目を演奏中（${total}${isFinalVerse(k) ? '・最後の節' : ''}）`;
  }

  function playVerse(k) {
    phase = 'verses';
    playCount = k;
    setStatus(verseLabel(k));
    if (isFinalVerse(k)) {
      playOn(finalPlayer, verseSource(playingHymn,k), 'final', selectedTempoRate, true);
    } else {
      playOn(player, verseSource(playingHymn,k), 'mid', selectedTempoRate, true);
    }
  }

  let amenReady = Promise.resolve(false); // アーメン音源の準備（演奏開始時に裏で進める）

  // 演奏で使う版をそろえてから始める
  async function startPerformance(h, withIntro) {
    const token = playToken;
    const rate = selectedTempoRate;
    amenReady = h.openingUrl
      ? ensureLoaded(amenPlayer, h.openingUrl, rate, 'main').catch(() => false)
      : (useAmen && h.amenMidi)
      ? ensureLoaded(amenPlayer, h.amenMidi, AMEN_TEMPO_RATE, 'main').catch(() => false)
      : Promise.resolve(false);
    try {
      const jobs = [];
      if (withIntro) jobs.push(ensureLoaded(introPlayer, preludeSource(h), rate, 'intro'));
      if (repeatTarget !== 1) jobs.push(ensureLoaded(player, verseSource(h,1), rate, 'mid'));
      if (repeatTarget !== 0) jobs.push(ensureLoaded(finalPlayer, verseSource(h,repeatTarget), rate, 'final'));
      const oks = await Promise.all(jobs);
      if (token !== playToken || oks.some(ok => !ok)) return;
      await resumePlaybackAudio();
      if (token !== playToken) return;
      // 準備中にテンポのツマミが動いていたら、新しい速さでそろえ直す
      if (selectedTempoRate !== rate) {
        startPerformance(h, withIntro);
        return;
      }
    } catch (e) {
      if (token !== playToken) return;
      onLoadError(e, h.midi);
      return;
    }
    if (withIntro) {
      phase = 'prelude';
      setStatus(`前奏を演奏中（このあと${repeatTarget === 0 ? '連続で' : repeatTarget + '節'}${h.openingUrl ? '、最後にハレルヤ' : useAmen ? '、最後にアーメン' : ''}）`);
      introPlayer.currentTime = 0;
      introPlayer.start();
      beginSection(introPlayer);
    } else {
      playVerse(1);
    }
  }

  // 最終節のあと：アーメンなしなら終了。アーメンありなら0.8秒のブレスのあとアーメン
  function finishOrAmen() {
    const h = playingHymn;
    const token = playToken;
    if (h.openingUrl) {
      // ハレルヤ3唱の曲：指定の節数のあと、アーメンの設定にかかわらず自動でハレルヤ3唱
      phase = 'amen';
      setStatus('息継ぎのあと、ハレルヤを弾きます');
      breathTimer = setTimeout(async () => {
        breathTimer = null;
        if (token !== playToken) return;
        const ok = await amenReady;
        if (token !== playToken) return;
        if (!ok) {
          onSequenceEnd('演奏が終わりました。ハレルヤの音源を読み込めなかったため、ハレルヤは省きました。');
          return;
        }
        setStatus('ハレルヤを演奏中');
        playOn(amenPlayer, h.openingUrl, 'main', selectedTempoRate, true);
      }, Math.round(AMEN_BREATH_SEC * 1000));
      return;
    }
    if (!useAmen) {
      onSequenceEnd(`演奏が終わりました（${hymnLabel(h)}）`);
      return;
    }
    if (!h.amenMidi) {
      onSequenceEnd('演奏が終わりました。アーメンの音源がないため、アーメンは省きました。');
      return;
    }
    phase = 'amen';
    setStatus('息継ぎのあと、アーメンを弾きます');
    breathTimer = setTimeout(async () => {
      breathTimer = null;
      if (token !== playToken) return;
      const ok = await amenReady;
      if (token !== playToken) return;
      if (!ok) {
        onSequenceEnd('演奏が終わりました。アーメンの音源を読み込めなかったため、アーメンは省きました。');
        return;
      }
      setStatus('アーメンを演奏中');
      playOn(amenPlayer, h.amenMidi, 'main', AMEN_TEMPO_RATE);
    }, Math.round(AMEN_BREATH_SEC * 1000));
  }

  // ---- 曲の選択（A-5：演奏中は演奏を止めず、選択だけを切り替える） ----
  async function selectHymn(h) {
    const token = ++selectToken;
    selectedHymn = h;
    showResources1954(h);
    if (!isActive()) applyDefaultsFor(h);
    if (!isActive()) {
      // 待機中に別の曲を選んだら、直前の演奏曲の記録は不要
      if (playingHymn && playingHymn.id !== h.id) playingHymn = null;
      setStatus('');
    }
    showPlayerSheet();
    // MIDI の確認が終わるまで演奏ボタンは押せないようにする
    playButtons.forEach(b => { b.disabled = true; });
    stopBtn.disabled = !isActive();
    updateCompact();
    updateNextUp();
    renderList();

    if (!isActive()) {
      setStatus(idleLabel(h));
      applyDefaultsFor(h);
    }
    refreshUi();
    preloadSelected();
  }

  function startSequence(withIntro, withAmen) {
    const h = selectedHymn;
    if (!isPlayable(h)) return;
    stopPlayback(); // 演奏中なら止める（ボタンを押した＝明示的な切り替え）
    applyDefaultsFor(h); // 演奏中に別の曲を選んでいた場合は、ここでその曲の節数にする
    pauseRecording1954();
    // ユーザー操作の同期処理内で再開を要求する。MIDI読み込みを先に待たない。
    const audioReady = resumePlaybackAudio(15000, true);
    const token = playToken;
    playingHymn = h;
    useAmen = withAmen;

    phase = withIntro ? 'prelude' : 'verses';
    playCount = withIntro ? 0 : 1;
    section = null;
    setSettingsOpen(false);
    setStatus('音声を準備しています… 確認画面が出た場合は内容を確認してください。');
    refreshUi();
    kickProgress();
    syncWakeLock();
    audioReady.then(() => {
      if (token === playToken) {
        watchPlaybackAudio();
        startPerformance(h, withIntro);
      }
    }).catch(e => {
      if (token === playToken) onAudioError(e);
    });
  }

  // 演奏開始ボタン：前奏・アーメンの設定にしたがって始める（B-1）
  playBtn.onclick = () => {
    const h = selectedHymn;
    startSequence(introOn, Boolean(amenOn && h && h.amenMidi));
  };

  stopBtn.onclick = () => {
    stopPlayback();
    if (playingHymn) {
      setStatus(`停止しました（${hymnLabel(playingHymn)}）`);
    }
    applyDefaultsFor(selectedHymn);
    refreshUi();
    preloadSelected();
    syncWakeLock();
  };

  // A-7：最後まで鳴り終えたとき（detail.finished === true）だけ次へ進む。
  // stop() や音源の差し替えによる停止は finished:false なので無視される。
  function onPlayerFinished(source, e) {
    if (!e.detail || !e.detail.finished) return;
    if (!playingHymn || !isActive()) return;
    const token = playToken;
    const h = playingHymn;

    if (phase === 'prelude') {
      if (source !== introPlayer) return;
      // 前奏の最後の音を離した瞬間。ここから1拍分の無音（ブレス）を置いて1節目へ
      const timing = loaderOf(introPlayer).timing;
      const breathSec = timing ? timing.breathSec : INTRO_BREATH_SEC[0];
      playCount = 1;
      setStatus('息継ぎのあと、1節目に入ります');
      breathTimer = setTimeout(() => {
        breathTimer = null;
        if (token !== playToken) return;
        playVerse(1);
      }, Math.round(breathSec * 1000));
      return;
    }

    if (phase === 'verses') {
      if (source !== player && source !== finalPlayer) return;
      if (!isFinalVerse(playCount)) {
        // 「次の節が続く節」の版は、最後の和音を1拍早く離し、1拍の無音まで含んでいるので、すぐ次の節へ
        playVerse(playCount + 1);
      } else {
        finishOrAmen();
      }
      return;
    }

    if (phase === 'amen' && source === amenPlayer) {
      onSequenceEnd(`演奏が終わりました（${hymnLabel(h)}・${h.openingUrl ? 'ハレルヤ' : 'アーメン'}まで）`);
    }
  }

  allPlayers.forEach(el => el.addEventListener('stop', (e) => onPlayerFinished(el, e)));

  function syncClearBtn() {
    clearSearchBtn.hidden = !searchInput.value;
  }
  searchInput.addEventListener('input', () => {
    syncClearBtn();
    renderList();
  });
  clearSearchBtn.onclick = () => {
    searchInput.value = '';
    syncClearBtn();
    renderList();
    searchInput.focus();
  };
  // キーボードの切り替え：数字（番号）⇔ 文字（初行・曲名）
  function setKeyboard(mode) {
    const numeric = mode === 'numeric';
    searchInput.setAttribute('inputmode', numeric ? 'numeric' : 'text');
    kbdToggle.textContent = numeric ? 'あ' : '123';
    kbdToggle.setAttribute('aria-label', numeric ? '文字で探す（キーボードを切り替える）' : '番号で探す（キーボードを切り替える）');
  }
  kbdToggle.onclick = () => {
    setKeyboard(searchInput.getAttribute('inputmode') === 'numeric' ? 'text' : 'numeric');
    // キーボードを出し直すため、いったん外してから戻す
    searchInput.blur();
    setTimeout(() => searchInput.focus(), 30);
  };
  searchInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    const { numQ } = parseQuery();
    if (numQ) {
      openByNumber(numQ);
    } else if (lastFiltered.length === 1) {
      selectHymn(lastFiltered[0]);
      searchInput.blur();
    } else {
      searchInput.blur();
    }
  });

  document.querySelector('.filters').addEventListener('click', e => {
    const btn = e.target.closest('.filter-chip'); if (!btn) return;
    currentFilter = btn.dataset.filter;
    document.querySelectorAll('.filter-chip').forEach(b => b.classList.toggle('active', b === btn));
    renderList(); window.scrollTo({top:0});
  });

  document.getElementById('clearSetlistBtn').onclick = () => {
    pinnedNums = [];
    savePins();
    renderSetlist();
    renderList();
  };

  // 凡例モーダル制御
  const legendBackdrop = document.getElementById('legendBackdrop');
  document.getElementById('openLegendBtn').onclick = () => legendBackdrop.classList.add('open');
  document.getElementById('closeLegendBtn').onclick = () => legendBackdrop.classList.remove('open');
  legendBackdrop.onclick = (e) => {
    if (e.target === legendBackdrop) legendBackdrop.classList.remove('open');
  };

  // ---- 節数（B-3・B-4） ----
  const REPEAT_MIN = 1;
  const REPEAT_MAX = 12;

  function updateRepeatUi() {
    const loop = repeatTarget === 0;
    repValue.textContent = loop ? '連続' : `${repeatTarget}節`;
    repLoop.classList.toggle('active', loop);
    repLoop.setAttribute('aria-pressed', loop ? 'true' : 'false');
    repMinus.disabled = !loop && repeatTarget <= REPEAT_MIN;
    repPlus.disabled = !loop && repeatTarget >= REPEAT_MAX;
    const h = selectedHymn;
    if (h && h.verses) {
      repHint.textContent = `この曲は全${h.verses}節${loop ? '（「連続」は停止を押すまで繰り返します）' : ''}`;
    } else {
      repHint.textContent = loop ? '停止を押すまで繰り返します' : (h?.book==='1954' ? '節数未確認（1節を仮設定）。歌集をご確認ください。' : '節数未確認（4節を仮設定）。歌集をご確認ください。');
    }
    updateSummary();
  }

  // 選んだ曲の歌集で音色を決める。横断検索・プレイリストでも同じ。
  // 同じ歌集内では手動変更を維持し、演奏中の別曲選択だけでは変更しない。
  function applyVoiceDefaultFor(h) {
    if (!h || voiceForBook === h.book) return;
    voiceForBook = h.book;
    voice = h.book === 'K' ? 'piano' : 'organ';
    setSegActive('voiceSeg', voice);
  }

  // 曲を選んだときの既定値：節数はその曲の節数、アーメンは音源があれば「あり」
  function applyDefaultsFor(h) {
    applyVoiceDefaultFor(h);
    if (!h || repeatFor === h.id) {
      updateRepeatUi();
      return;
    }
    repeatFor = h.id;
    repeatTarget = h.verses || (h.book==='1954' ? 1 : 4);
    lastFiniteRepeat = repeatTarget;
    amenOn = true;
    setSegActive('amenSeg', amenOn ? '1' : '0');
    updateRepeatUi();
  }

  function setRepeat(n) {
    repeatTarget = n;
    if (n > 0) lastFiniteRepeat = n;
    if (playingHymn && isActive()) repeatFor = playingHymn.id;
    updateRepeatUi();
  }

  repMinus.onclick = () => setRepeat(repeatTarget === 0 ? lastFiniteRepeat : Math.max(REPEAT_MIN, repeatTarget - 1));
  repPlus.onclick = () => setRepeat(repeatTarget === 0 ? lastFiniteRepeat : Math.min(REPEAT_MAX, repeatTarget + 1));
  repLoop.onclick = () => setRepeat(repeatTarget === 0 ? lastFiniteRepeat : 0);

  // ---- 2〜3択の切り替え ----
  function setSegActive(id, val) {
    document.querySelectorAll(`#${id} button`).forEach(b => {
      const v = b.dataset.val || b.dataset.tempo || b.dataset.voice;
      b.classList.toggle('active', v === val);
    });
  }

  // 前奏あり／なし（B-1）
  document.querySelectorAll('#introSeg button').forEach(btn => {
    btn.onclick = () => {
      introOn = btn.dataset.val === '1';
      setSegActive('introSeg', btn.dataset.val);
      updateSummary();
    };
  });

  // アーメンあり／なし（B-1）。アーメン音源がない曲では欄ごと隠す（B-2）
  document.querySelectorAll('#amenSeg button').forEach(btn => {
    btn.onclick = () => {
      amenOn = btn.dataset.val === '1';
      setSegActive('amenSeg', btn.dataset.val);
      updateSummary();
    };
  });

  function updateAmenRow() {
    const show = Boolean(selectedHymn && isPlayable(selectedHymn) && selectedHymn.amenMidi);
    if (amenRow.hidden === show) {
      amenRow.hidden = !show;
      fitBodyPadding();
    }
    updateSummary();
  }

  // 音色（B-11）：演奏中は次の節から反映
  document.querySelectorAll('#voiceSeg button').forEach(btn => {
    btn.onclick = () => {
      voice = btn.dataset.voice;
      setSegActive('voiceSeg', voice);
      updateSummary();
      if (isActive()) {
        flashNote('音色は次の節から反映されます');
      } else {
        preloadSelected();
      }
    };
  });

  // ---- テンポのツマミ（50〜150%、10%刻み）----
  // 動かしている間は表示だけを変え、指を離したとき（change）に速さを切り替える。
  // 演奏中は、いま鳴っている位置を保ったまま、新しい速さの音源に差し替えて続きから鳴らす。
  // アーメンは決まった速さ（AMEN_TEMPO_RATE）のまま。
  const tempoSlider = document.getElementById('tempoSlider');
  const tempoValue = document.getElementById('tempoValue');
  let tempoSwitchSeq = 0;
  let tempoSwitching = false;

  function showTempoValue(pct) {
    tempoValue.textContent = `${pct}%`;
    tempoSlider.setAttribute('aria-valuetext', `${pct}%`);
  }

  // いま実際に音を鳴らしているプレーヤーと、その版。
  // 息継ぎ中・準備中・アーメン中は null（準備中のものは、読み込み後に新しい速さへ合わせ直す）
  function activePart() {
    if (breathTimer || !section) return null;
    let part = null;
    if (phase === 'prelude') part = { el: introPlayer, variant: 'intro' };
    else if (phase === 'verses') {
      part = isFinalVerse(playCount) ? { el: finalPlayer, variant: 'final' } : { el: player, variant: 'mid' };
    }
    return part && part.el.playing ? part : null;
  }

  // このあと使うプレーヤーを、新しい速さで先に準備しておく（いま鳴っているものには触れない）
  function preloadUpcoming(rate, busyEl) {
    if (!playingHymn) return;
    const url = playingHymn.midi;
    const ignore = () => {};
    if (busyEl !== player && repeatTarget !== 1) ensureLoaded(player, url, rate, 'mid').catch(ignore);
    if (busyEl !== finalPlayer && repeatTarget !== 0) ensureLoaded(finalPlayer, url, rate, 'final').catch(ignore);
  }

  async function switchTempoNow(oldRate, newRate) {
    if (phase === 'amen') {
      flashNote(playingHymn?.openingUrl ? 'ハレルヤは、この速さで弾きます。速度は次の演奏から変わります' : 'アーメンは決まった速度で弾きます。速度は次の演奏から変わります');
      return;
    }
    if (tempoSwitching) return;       // 切り替えの途中：終わったところで最新の速さに合わせ直す
    const part = activePart();
    if (!part) return;                // 息継ぎ中・準備中：次に鳴らす部分が新しい速さで始まる
    tempoSwitching = true;
    try {
      await doTempoSwitch(part, oldRate, newRate);
    } finally {
      tempoSwitching = false;
    }
    // 切り替えの途中でさらにツマミが動いていたら、もう一度合わせる
    if (isActive() && phase !== 'amen' && selectedTempoRate !== newRate) {
      const part2 = activePart();
      if (part2 && loaderOf(part2.el).key && loaderOf(part2.el).key.includes(`@${newRate}#`)) {
        switchTempoNow(newRate, selectedTempoRate);
      }
    }
  }

  async function doTempoSwitch(part, oldRate, newRate) {
    const token = playToken;
    const my = ++tempoSwitchSeq;
    const { el, variant } = part;
    const url = variant==='intro' ? preludeSource(playingHymn) : verseSource(playingHymn,playCount);
    // いまの位置（元の楽譜の時間）を、新しい速さでの位置に直す
    const elapsed = (playbackClockMs() - section.start) / 1000;
    const pos = (elapsed * oldRate) / newRate;
    let seq;
    let timing;
    try {
      const base = await getBaseSequence(url);
      if (token !== playToken || my !== tempoSwitchSeq) return;
      seq = scaleSequence(base, newRate);
      applyVoice(seq);
      timing = ENDING_VARIANTS[variant] ? ENDING_VARIANTS[variant](seq) : null;
    } catch (e) {
      return;
    }
    // 最後の和音や息継ぎの途中なら、この部分はそのまま終え、次の部分から新しい速さにする
    if (!(seq.notes || []).some(n => (n.startTime || 0) > pos + 0.05)) {
      preloadUpcoming(newRate, el);
      flashNote(`速度${tempoPercent(newRate)}%は次の節から変わります`);
      return;
    }
    // 続きの部分だけを取り出し、頭を 0 秒にそろえる。
    // （再生ライブラリは途中から鳴らしても「全体の長さ」ぶん待ってから終わるため、
    //   位置指定ではなく、続きだけの音源にして最初から鳴らす）
    // いま伸ばしている音は、切り替えた瞬間から残りの長さを鳴らし直す
    const fullTime = seq.totalTime || 0;
    seq.notes = seq.notes
      .filter(n => (n.endTime || 0) > pos + 0.02)
      .map(n => {
        n.startTime = Math.max(0.001, (n.startTime || 0) - pos);
        n.endTime = (n.endTime || 0) - pos;
        return n;
      });
    (seq.controlChanges || []).forEach(c => { c.time = Math.max(0, (c.time || 0) - pos); });
    seq.totalTime = Math.max(0.1, fullTime - pos);
    const st = loaderOf(el);
    const mySeq = ++st.seq;
    st.key = null;
    const loaded = waitForPlayerLoad(el, 8000);
    el.noteSequence = seq;            // 今の再生は止まる（finished:false なので次へは進まない）
    const ok = await loaded;
    if (token !== playToken || my !== tempoSwitchSeq || mySeq !== st.seq) return;
    if (!ok) {
      onLoadError(new Error('音源の準備がタイムアウトしました'), url);
      return;
    }
    // 途中から鳴らすために手を加えた版なので、次にこのプレーヤーを使うときは作り直す
    st.key = `${url}@${newRate}#${variant}#${voice}#resumed`;
    st.timing = timing;
    try { await resumePlaybackAudio(); } catch (e) {
      if (token === playToken && my === tempoSwitchSeq) onAudioError(e);
      return;
    }
    if (token !== playToken || my !== tempoSwitchSeq || mySeq !== st.seq) return;
    el.currentTime = 0;
    el.start();
    // 進み具合の表示は、節全体の中での位置のまま続ける
    section = { start: playbackClockMs() - pos * 1000, dur: Math.max(1, (fullTime || 1) * 1000) };
    preloadUpcoming(newRate, el);
  }

  tempoSlider.addEventListener('input', () => {
    showTempoValue(Number(tempoSlider.value));
  });
  tempoSlider.addEventListener('change', () => {
    const pct = Math.min(150, Math.max(50, Math.round(Number(tempoSlider.value) / 10) * 10));
    tempoSlider.value = String(pct);
    showTempoValue(pct);
    const oldRate = selectedTempoRate;
    const newRate = pct / 100;
    if (newRate === oldRate) return;
    selectedTempoRate = newRate;
    updateSummary();
    if (isActive()) {
      switchTempoNow(oldRate, newRate);
    } else {
      preloadSelected();
    }
  });

  // ---- 画面維持（B-20）：演奏中は自動でON。ボタンで「常に」に切り替えられる ----
  let wakeLock = null;
  let wakeAlways = false;
  let wakeBusy = false;
  const wakeLockBtn = document.getElementById('wakeLockBtn');
  const wakeSupported = 'wakeLock' in navigator;

  function updateWakeBtn() {
    if (!wakeSupported) {
      wakeLockBtn.textContent = '画面維持: 非対応';
      wakeLockBtn.disabled = true;
      return;
    }
    wakeLockBtn.textContent = wakeAlways ? '画面維持: 常に' : '画面維持: 演奏中';
    wakeLockBtn.classList.toggle('active', Boolean(wakeLock));
  }

  async function syncWakeLock() {
    if (!wakeSupported || wakeBusy) return;
    wakeBusy = true;
    try {
      const want = (wakeAlways || isActive()) && document.visibilityState === 'visible';
      if (want && !wakeLock) {
        const lock = await navigator.wakeLock.request('screen');
        wakeLock = lock;
        lock.addEventListener('release', () => {
          if (wakeLock === lock) wakeLock = null;
          updateWakeBtn();
        });
      } else if (!want && wakeLock) {
        const lock = wakeLock;
        wakeLock = null;
        await lock.release();
      }
    } catch (e) {
      // 省電力モードなどで拒否された場合は何もしない
    } finally {
      wakeBusy = false;
      updateWakeBtn();
    }
  }

  // Safari は画面ロックやアプリ切替で音声を中断することがある。
  // 演奏中だけ復帰を試す。失敗時は停止し、次のタップで再開できるようにする。
  let recoveringAudioToken = null;
  function recoverPlaybackAudio() {
    if (!isActive() || document.visibilityState !== 'visible' ||
        playbackContextState() === 'running' || recoveringAudioToken === playToken) return;
    const token = playToken;
    recoveringAudioToken = token;
    resumePlaybackAudio().catch(e => {
      if (token === playToken && isActive() && document.visibilityState === 'visible') onAudioError(e);
    }).finally(() => {
      if (recoveringAudioToken === token) recoveringAudioToken = null;
    });
  }
  // 電話・オーディオ出力切替など、画面遷移を伴わない中断にも対応する。
  let watchedPlaybackContext = null;
  function watchPlaybackAudio() {
    const ctx = playbackContext();
    const raw = ctx && (ctx.rawContext || ctx);
    if (!raw || raw === watchedPlaybackContext || typeof raw.addEventListener !== 'function') return;
    if (watchedPlaybackContext) watchedPlaybackContext.removeEventListener('statechange', recoverPlaybackAudio);
    watchedPlaybackContext = raw;
    raw.addEventListener('statechange', recoverPlaybackAudio);
  }
  // 別のアプリから戻ったときは、画面維持と音声の状態を確認する。
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncWakeLock();
      recoverPlaybackAudio();
    }
  });
  window.addEventListener('pageshow', recoverPlaybackAudio);

  wakeLockBtn.onclick = () => {
    wakeAlways = !wakeAlways;
    flashNote(wakeAlways ? '画面を常に点灯したままにします' : '演奏中だけ画面を点灯したままにします');
    syncWakeLock();
  };

  // ---- 番号で開く（B-15） ----
  function openByNumber(numQ) {
    numQ = normalizeNumber(numQ);
    if (!numQ) return;
    const plain = numQ.replace(/^0+(?=\d)/, '');
    const exact = scopedHymns().filter(h => h.num.toUpperCase() === plain || (!/[A-Z-]/.test(plain) && String(mainNumber(h)) === plain));
    if (exact.length === 1) {
      selectHymn(exact[0]);
      searchInput.blur();
    } else if (exact.length > 1) {
      // 枝番のある番号（例：39）は一覧から選んでもらう
      renderList();
      searchInput.blur();
    } else {
      flashNoteGlobal(`${numQ}番は見つかりませんでした`);
    }
  }
  function flashNoteGlobal(text) {
    resultCount.textContent = text;
    statusSummary.hidden = false;
  }

  // ---- PWA 第1段階：MIDI の一覧ファイル ----
  // midi/index.json（GitHub Actions で自動作成）に載っているファイルだけを「演奏可」にする。
  // 一覧が読めたときは、曲を選ぶたびにサーバーへ問い合わせる処理（HEAD）を行わない。
  // 一覧が読めない場合は安全のため再生不可。HEADによる自動承認は行わない。
  async function getJson(path) {
    const r=await fetch(new URL(path, appBase),{cache:'no-cache'}); if(!r.ok) throw Error(path+' '+r.status); return r.json();
  }
  function configureBook() {
    const b=books.find(x=>x.id===activeBook);
    SECTIONS=b?.sections||[]; PARTS={}; partsRow.replaceChildren();
    for(const [lo,hi,label] of (b?.parts||SECTIONS)) {
      let key=Object.keys(PARTS).find(k=>PARTS[k].label===label);
      if(key) { PARTS[key][1]=hi; continue; }
      key='part'+(Object.keys(PARTS).length+1); PARTS[key]=[lo,hi]; PARTS[key].label=label;
      const btn=document.createElement('button'); btn.className='filter-chip'; btn.dataset.filter=key; btn.dataset.label=label; btn.textContent=label; partsRow.append(btn);
    }
    const available = activeBook==='1954' ? scopedHymns().filter(h=>h.materials1954).length : 0;
    if(available){
      const chip=document.createElement('button');
      chip.className='filter-chip';chip.dataset.filter='resources';
      chip.innerHTML=chipHtml('資料あり',available);
      partsRow.prepend(chip);
    }
    partsRow.hidden=!SECTIONS.length && !available;
    currentFilter='all'; document.querySelectorAll('.filter-chip').forEach(x=>x.classList.toggle('active',x.dataset.filter==='all'));
    // 讃美歌21の移植注記は一覧上に表示しない。空行も詰める。
    const noteText = activeBook === '1954' ? '「演奏できる曲」で絞り込み。21版参考伴奏は調・歌割りが異なる場合があります。T2は第2旋律です。' : activeBook === '21' ? '' : (b ? (b.notes || '') : '全歌集の横断検索。番号が同じ場合は歌集名を確認してください。');
    bookNote.textContent = noteText;
    bookNote.style.display = noteText ? '' : 'none';
    updateFilterCounts(); updateMidiCounts(); syncPartsFade(); renderList();
  }
  bookSelect.addEventListener('change',()=>{ activeBook=bookSelect.value; configureBook(); window.scrollTo({top:0}); });
  let indexRequest=0;
  let catalogReady = false;
  let initialSelectionPending = true;
  bookSelect.addEventListener('change', () => { initialSelectionPending = false; });
  searchInput.addEventListener('input', () => { initialSelectionPending = false; });

  function openInitialSong() {
    if (!initialSelectionPending || selectToken) return;
    const params = new URLSearchParams(location.search);
    const booksRequested = params.getAll('book');
    const songsRequested = params.getAll('song');
    const {initialBook, initialSong} = document.body.dataset;
    if (!initialBook && !booksRequested.length && !songsRequested.length) return;
    const book = initialBook || (booksRequested.length === 1 ? booksRequested[0] : '');
    const num = initialSong || (songsRequested.length === 1 ? songsRequested[0] : '');
    const hymn = hymns.find(h => h.book === book && h.num === num);
    if (!isPlayable(hymn)) {
      const status = document.getElementById('initialSongStatus');
      status.textContent = hymn
        ? '指定曲の公開音源を利用できません。一覧から別の曲をお探しください。'
        : '指定された歌集・曲番号が見つかりません。一覧から曲をお探しください。';
      status.hidden = false;
      return;
    }
    activeBook = bookSelect.value = book;
    configureBook();
    selectHymn(hymn);
  }

  async function loadMidiIndex() {
    const request=++indexRequest;
    const previousMain=playingHymn?.midi, previousAmen=playingHymn?.amenMidi, previousOpening=playingHymn?.openingUrl;
    try {
      const data=await getJson('midi/index.json');
      if(data.version!==2 || !data.files || typeof data.files !== 'object' || Array.isArray(data.files)) throw Error('MIDI一覧形式');
      if(request!==indexRequest)return;
      hymns.forEach(h=>{
        const base=getCandidateMidiPath(h), amen=getCandidateAmenPath(h);
        const hash=data.files[base], ah=data.files[amen];
        h.approved=['pd','melody_pd','licensed'].includes(h.status) && /^[a-f0-9]{64}$/.test(hash||'');
        if (h.playbackMode === 'opening_closing_refrain') {
          const refrain = base.replace(/\.mid$/, '_h.mid');
          h.approved &&= /^[a-f0-9]{64}$/.test(data.files[refrain] || '');
          h.refrainUrl = h.approved ? refrain+'?v='+data.files[refrain] : '';
        }
        h.midi=h.approved?base+'?v='+hash:'';
        h.amenMidi=h.approved && /^[a-f0-9]{64}$/.test(ah||'')?amen+'?v='+ah:'';
        h.sharedFrom21='';h.openingUrl=h.refrainUrl||'';
        h._midiChecked=true;
      });
      // 1954年版・第二編・こどもさんびか：既存の21版音源への参照。公開承認のない音源には接続しない。
      // 自前の承認済み音源を優先。通常曲は参照元の公開承認済みアーメンも共用する。
      const by21=new Map(hymns.filter(h=>h.book==='21').map(h=>[h.num,h]));
      hymns.forEach(h=>{
        if(!['K','1954','II'].includes(h.book)||h.status==='copyrighted'||h.approved||typeof h.reuse21!=='string'||!/^[1-9][0-9]*[A-Z]?(?:-[A-Z0-9]+)?$/.test(h.reuse21)||!Array.isArray(h.related21)||!h.related21.includes(h.reuse21))return;
        const src=by21.get(h.reuse21);
        if(!src||!isPlayable(src))return;
        if(h.book==='K' && src.playbackMode==='opening_closing_refrain')return;
        if(h.book==='II'&&src.playbackMode&&!(h.num==='247'&&src.num==='328'))return;
        if(h.book==='II'&&!src.playbackMode&&h.opening21Hash)return;
        if(h.book==='1954'||h.book==='II'){
          if(h.reuse21Hash!==data.files[getCandidateMidiPath(src)])return;
          if(src.playbackMode==='opening_closing_refrain'){
            const key='midi/21/328_h.mid';
            if(!((h.book==='1954'&&h.num==='146')||(h.book==='II'&&h.num==='247'))||src.num!=='328'||!h.opening21Hash||data.files[key]!==h.opening21Hash)return;
            h.openingUrl=key+'?v='+h.opening21Hash;
          }else if(h.opening21Hash)return;
        }
        h.approved=true;h.midi=src.midi;
        const ownAmen=getCandidateAmenPath(h), ownAmenHash=data.files[ownAmen];
        h.amenMidi=src.playbackMode==='opening_closing_refrain'?'':(/^[a-f0-9]{64}$/.test(ownAmenHash||'')?ownAmen+'?v='+ownAmenHash:src.amenMidi);
        h.sharedFrom21=src.num;
      });
    } catch(e) { if(request!==indexRequest)return; console.warn('MIDI一覧を読めません',e); hymns.forEach(h=>{h.approved=false;h.midi='';h.amenMidi='';h.sharedFrom21='';h.openingUrl='';h._midiChecked=true;}); }
    if(isActive()&&playingHymn&&(previousMain!==playingHymn.midi||previousAmen!==playingHymn.amenMidi||previousOpening!==playingHymn.openingUrl)){stopPlayback();setStatus('音源の公開状態が更新されたため停止しました。');baseSeqCache.clear();syncWakeLock();}
    updateMidiCounts(); renderList(); if(selectedHymn&&!isActive()){ refreshUi(); preloadSelected(); }
  }
  async function initializeCatalog() {
    try {
      books=await getJson('data/books.json');
      const catalog=await Promise.all(books.map(async b=>(await getJson(b.data)).map(h=>({...h,book:b.id,id:b.id+'-'+h.num,midi:'',amenMidi:'',approved:false,_midiChecked:false}))));
      hymns=catalog.flat();
      hymns.sort((a,b)=>{
        const booksOrder=books.findIndex(x=>x.id===a.book)-books.findIndex(x=>x.id===b.book);
        if(booksOrder) return booksOrder;
        const num=Number.parseInt(a.num,10)-Number.parseInt(b.num,10);
        return num || String(a.num).localeCompare(String(b.num),'ja');
      });
      hymns.forEach(h=>{h._search=normalizeText([h.num,formatPaddedNum(h.num),h.title,h.tune,h.old,h.reuse21 ? "21 "+h.reuse21 : "",bookOf(h)?.name,h.id].join(' '));});
      bookSelect.replaceChildren(...books.map(b=>new Option(b.name,b.id)),new Option('全歌集（横断検索）','all'));
      activeBook=books.some(b=>b.id==='21')?'21':books[0].id; bookSelect.value=activeBook;
      pinnedNums=[...new Set(pinnedNums)].filter(id=>hymns.some(h=>h.id===id)); savePins();
      configureBook(); renderSetlist(); await loadMidiIndex();
      catalogReady = true;
      openInitialSong();
    }catch(e){console.error(e);bookNote.style.display='';bookNote.textContent='曲目データを読み込めません。HTTP(S)で開いて再読み込みしてください。';}
  }

  // ---- PWA 第1段階：ホーム画面に追加 ----
  const installBtn = document.getElementById('installBtn');   // ヘッダー右上のボタン
  const installBackdrop = document.getElementById('installBackdrop');
  let deferredInstall = null; // Android・パソコンの Chrome などが出す「インストールできます」の合図

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  }
  function isIOS() {
    const ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function updateInstallUi() {
    const legendBtn = document.getElementById('legendInstallBtn');
    if (legendBtn) legendBtn.hidden = isStandalone();
    installBtn.hidden = isStandalone();
  }

  async function startInstall() {
    if (deferredInstall) {
      // Android・パソコン：ブラウザのインストール画面をそのまま出す
      const ev = deferredInstall;
      deferredInstall = null;
      ev.prompt();
      try { await ev.userChoice; } catch (e) {}
      updateInstallUi();
      return;
    }
    // iPhone・iPad など：サイトからはインストール画面を出せないので、手順を表示する
    document.getElementById('installHelpIos').hidden = !isIOS();
    document.getElementById('installHelpOther').hidden = isIOS();
    legendBackdrop.classList.remove('open');
    installBackdrop.classList.add('open');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    updateInstallUi();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    updateInstallUi();
  });
  installBtn.onclick = startInstall;
  document.getElementById('legendInstallBtn').onclick = startInstall;
  document.getElementById('closeInstallBtn').onclick = () => installBackdrop.classList.remove('open');
  installBackdrop.onclick = (e) => {
    if (e.target === installBackdrop) installBackdrop.classList.remove('open');
  };

  // ---- PWA 第1段階：service worker の登録と更新のお知らせ ----
  const updateBar = document.getElementById('updateBar');
  const updateBtn = document.getElementById('updateBtn');
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // service worker は https（GitHub Pages など）か localhost でだけ動く
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    navigator.serviceWorker.register(new URL('sw.js', appBase), {scope: appBase.href}).then(reg => {
      const showUpdate = (worker) => {
        updateBar.hidden = false;
        updateBtn.onclick = () => {
          if (isActive()) {
            flashNote('演奏が終わってから「更新する」を押してください');
            return;
          }
          updateBtn.disabled = true;
          worker.postMessage('skipWaiting');
        };
      };
      if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdate(worker);
        });
      });
    }).catch(() => {});
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // 「更新する」を押したときだけ再読み込みする（初回の登録では再読み込みしない）
      if (reloading || !updateBtn.disabled) return;
      reloading = true;
      location.reload();
    });
  }

  updateFilterCounts();
  updateMidiCounts();
  syncHeaderHeight();
  syncPartsFade();
  updateRepeatUi();
  updateWakeBtn();
  updateInstallUi();
  registerServiceWorker();
  initializeCatalog();
  window.addEventListener('online',()=>{if(catalogReady)loadMidiIndex();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&catalogReady)loadMidiIndex();});

// Full-length recordings and score downloads are separate from the repeating MIDI player.
let pendingResources1954;
function pauseRecording1954(){
  document.querySelector('#resources1954 audio')?.pause();
}
async function showResources1954(h){
  const box=document.getElementById('resources1954');
  pendingResources1954?.abort();
  pauseRecording1954();
  box.replaceChildren();box.hidden=true;
  playerSheet.scrollTop=0;
  if(h?.book!=='1954'||!h.materials1954)return;
  const ctl=pendingResources1954=new AbortController();
  const files=h.materials1954;
  const choices=[['screen','投影PDF'],['print','印刷A4'],['slides','PowerPoint'],['text','歌詞 TXT'],['xml','MusicXML'],['mid','MIDI'],['mp3','MP3']];
  const local=location.protocol==='file:';
  const links=await Promise.all(choices.map(async ([key,label])=>{
    const url=files[key];
    if(!url?.startsWith('materials/1954/'+h.num+'/'+h.num)||url.includes('..'))return;
    try{
      if(!local){
        const res=await fetch(url,{method:'HEAD',cache:'no-store',signal:ctl.signal});
        if(!res.ok||res.headers.get('Content-Length')==='0'||res.headers.get('Content-Type')?.includes('text/html'))return;
      }
      return {key,label,url};
    }catch{return;}
  }));
  if(ctl.signal.aborted||h!==selectedHymn||!links.some(Boolean))return;
  function add(parent,tag,text,cls){
    const el=document.createElement(tag);
    if(text)el.textContent=text;
    if(cls)el.className=cls;
    parent.append(el);return el;
  }
  add(box,'h3','楽譜・歌詞・音源'.split('・').filter((_,i)=>[
    ['screen','print','slides','xml'],['text'],['mid','mp3']
  ][i].some(k=>links.some(f=>f?.key===k))).join('・'));
  const grid=add(box,'div','','files');
  for(const {key,label,url} of links.filter(Boolean)){
    const a=add(grid,'a',label);
    a.href=url;
    if(key==='screen'||key==='print'){
      a.className='score';a.target='_blank';a.rel='noopener';a.title=label+'を新しいタブで開く';
    }else a.download=url.split('?')[0].split('/').pop();
  }
  if(links.some(f=>f?.key==='text')){
    const details=add(box,'details');
    add(details,'summary','歌詞を読む');
    const body=add(details,'div');body.setAttribute('aria-live','polite');
    let loaded=false;
    details.ontoggle=async()=>{
      fitBodyPadding();
      if(!details.open||loaded)return;
      loaded=true;body.textContent='読み込み中…';
      try{
        let txt;
        if(local)txt=h.previewLyrics;
        else{
          const res=await fetch(files.text,{signal:ctl.signal,cache:'no-cache'});
          if(!res.ok||res.headers.get('Content-Type')?.includes('text/html'))throw Error();
          txt=await res.text();
        }
        if(ctl.signal.aborted)return;
        if(!txt?.trim())throw Error();
        body.replaceChildren();
        const blocks=txt.trim().replace(/\r/g,'').split(/\n\s*\n/);
        if(blocks.length>1&&blocks[0].startsWith(h.num+'　')&&!blocks[0].includes('\n'))blocks.shift();
        for(const block of blocks){
          const p=add(body,'p','','stanza');
          const match=block.match(/^(\d+)\n/);
          if(match)add(p,'b','第'+match[1]+'節');
          p.append(document.createTextNode(block.slice(match?.[0].length||0)));
        }
      }catch{loaded=false;body.textContent='歌詞を読み込めません。閉じてからもう一度お試しください。';}
      fitBodyPadding();
    };
  }
  if(links.some(f=>f?.key==='mp3')){
    const rec=add(box,'div','全節伴奏（MP3）','recording');
    const audio=add(rec,'audio');audio.controls=true;audio.preload='metadata';
    audio.setAttribute('aria-label',h.num+'番 全節伴奏');audio.src=files.mp3;
    audio.onplay=()=>{
      if(ctl.signal.aborted){audio.pause();return;}
      if(isActive()){stopPlayback();playingHymn=null;setStatus('');refreshUi();syncWakeLock();}
    };
  }
  box.hidden=false;fitBodyPadding();
}

// On a phone, release the list area when a new search begins.
function clearResourceSheet1954(){
  const box=document.getElementById('resources1954');
  const audio=box.querySelector('audio');
  if(selectedHymn?.materials1954 && !isActive() && (!audio||audio.paused) && !wideMedia.matches)hidePlayerSheet();
}
searchInput.addEventListener('input',clearResourceSheet1954);
document.querySelector('.filters').addEventListener('click',clearResourceSheet1954);
bookSelect.addEventListener('change',()=>{
  if(selectedHymn?.materials1954 && !isActive())hidePlayerSheet();
});

