/* Regression tests for Web Audio startup/recovery; no sound or MIDI is needed. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');
const snippet = (start, end) => {
  const i = source.indexOf(start), j = source.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, start);
  return source.slice(i, j);
};
const flush = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  const events = [];
  const listeners = new Map();
  const raw = {state:'suspended', currentTime:12, addEventListener:(n,f)=>listeners.set(n,f), removeEventListener:n=>listeners.delete(n)};
  let complete, rejectStart;
  const tone = {getContext:()=>({rawContext:raw}), start:()=>{
    events.push('unlock');
    return new Promise((resolve,reject)=>{complete=()=>{raw.state='running';resolve();};rejectStart=reject;});
  }};
  const context = vm.createContext({
    window:{Tone:tone,addEventListener(){}}, document:{visibilityState:'visible',addEventListener(){}},
    performance:{now:()=>20}, setTimeout, clearTimeout, console, Promise,
    setPlaybackAudioSession(){events.push('session');},
    isPlayable:()=>true, selectedHymn:{midi:'test',amenMidi:'test-amen'}, playToken:0,
    stopPlayback(){context.playToken++;context.phase='idle';}, applyDefaultsFor(){},pauseRecording1954(){},
    playingHymn:null,useAmen:false,phase:'idle',playCount:0,section:null,setSettingsOpen(){},setStatus(){},
    refreshUi(){},kickProgress(){},syncWakeLock(){},isActive:()=>context.phase!=='idle',
    startPerformance(h,intro){events.push('performance:'+intro);},
    onAudioError(e){events.push('error');context.stopPlayback();}
  });
  vm.runInContext(snippet('  // BEGIN playback audio compatibility','  // END playback audio compatibility')+
    snippet('  function startSequence(withIntro, withAmen)','  // 演奏開始ボタン')+
    snippet('  let recoveringAudioToken = null;','  // 別のアプリから戻ったときは、画面維持と音声の状態を確認する。'),context);

  // Unlock request must happen synchronously on the click, before starting playback.
  context.startSequence(true,true);
  assert.deepEqual(events,['session','unlock']);
  complete(); await flush();
  assert.deepEqual(events,['session','unlock','performance:true']);
  assert.equal(context.playbackClockMs(),12000);
  assert.ok(listeners.has('statechange'));

  // Return from a lock/interruption: resume only active, visible sessions.
  raw.state='interrupted'; context.document.visibilityState='hidden';
  context.recoverPlaybackAudio(); assert.equal(events.length,3);
  context.document.visibilityState='visible'; context.recoverPlaybackAudio();
  assert.equal(events.at(-1),'unlock');
  complete(); await flush(); assert.equal(raw.state,'running');
  assert.equal(events.filter(x=>x.startsWith('performance')).length,1);

  // Cancel while unlock is awaiting permission; old async work cannot start music.
  raw.state='suspended'; context.startSequence(false,false); context.stopPlayback();
  complete(); await flush(); assert.equal(events.filter(x=>x.startsWith('performance')).length,1);

  // Rejected and stuck resume promises must be handled; retry works.
  raw.state='suspended'; context.startSequence(false,false);
  rejectStart(new Error('NotAllowedError')); await flush(); assert.equal(events.at(-1),'error');
  assert.equal(context.phase,'idle');
  await assert.rejects(context.resumePlaybackAudio(10), /タイムアウト/);
  context.startSequence(false,false); complete(); await flush();
  assert.equal(events.at(-1),'performance:false');
  raw.state='interrupted'; listeners.get('statechange')(); rejectStart(new Error('interrupted')); await flush();
  assert.equal(context.phase,'idle');
  // Missing CDN dependency is reported, not treated as a successful unlock.
  context.window.Tone=undefined;
  await assert.rejects(context.resumePlaybackAudio(), /音声ライブラリ/);
  console.log('OK: synchronous unlock, interruption recovery, stop cancellation, timeout, retry, missing library');
})().catch(e=>{console.error(e);process.exitCode=1;});
