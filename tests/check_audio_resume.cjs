/* Regression tests for Web Audio startup/recovery; no sound or MIDI is needed. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../js/app.js'),'utf8');
const snippet = (start,end) => {
  const i=source.indexOf(start),j=source.indexOf(end,i+start.length);
  assert.ok(i>=0&&j>i,start); return source.slice(i,j);
};
const flush=()=>new Promise(r=>setImmediate(r));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const events=[], listeners=new Map();
  let toneResolve,toneReject,rawResolve,rawReject;
  const raw={state:'suspended',currentTime:12,sampleRate:48000,destination:{},
    addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:n=>listeners.delete(n),
    resume(){events.push('raw');return new Promise((r,j)=>{rawResolve=r;rawReject=j;});},
    createBuffer(ch,n,sr){assert.equal(n,1);return {zero:true};},
    createBufferSource(){return {connect(){},disconnect(){},start(){assert.ok(this.buffer.zero);events.push('silent');}};}
  };
  const tone={getContext:()=>({rawContext:raw}),start(){
    events.push('tone');return new Promise((r,j)=>{toneResolve=r;toneReject=j;});
  }};
  const ctx=vm.createContext({
    window:{Tone:tone,addEventListener(){}},document:{visibilityState:'visible',addEventListener(){}},
    performance:{now:()=>20},setTimeout:(f,ms)=>setTimeout(f,Math.min(ms,45)),clearTimeout,
    setInterval:(f,ms)=>setInterval(f,Math.min(ms,3)),clearInterval,console,Promise,isIOS:()=>true,
    setPlaybackAudioSession(){events.push('session');},isPlayable:()=>true,
    selectedHymn:{midi:'test',amenMidi:'test-amen'},playToken:0,
    stopPlayback(){ctx.playToken++;ctx.phase='idle';},applyDefaultsFor(){},pauseRecording1954(){},
    playingHymn:null,useAmen:false,phase:'idle',playCount:0,section:null,setSettingsOpen(){},setStatus(){},
    refreshUi(){},kickProgress(){},syncWakeLock(){},isActive:()=>ctx.phase!=='idle',
    startPerformance(h,intro){events.push('performance:'+intro);},
    onAudioError(e){events.push('error:'+e.code);ctx.stopPlayback();}
  });
  vm.runInContext(snippet('  // BEGIN playback audio compatibility','  // END playback audio compatibility')+
    snippet('  function startSequence(withIntro, withAmen)','  // 演奏開始ボタン')+
    snippet('  let recoveringAudioToken = null;','  // 別のアプリから戻ったときは、画面維持と音声の状態を確認する。'),ctx);
  const startCount=()=>events.filter(x=>x.startsWith('performance:')).length;
  // The initial tap synchronously triggers both resume paths and a silent iOS warm-up.
  ctx.startSequence(true,true);
  assert.deepEqual(events,['session','tone','raw','silent']);
  toneResolve(); await flush(); assert.equal(startCount(),0);
  raw.state='running'; rawResolve(); await flush(); assert.equal(startCount(),1);
  assert.equal(ctx.playbackClockMs(),12000); assert.ok(listeners.has('statechange'));
  // No background recovery, but use the raw context for interrupted state on return.
  raw.state='interrupted'; ctx.document.visibilityState='hidden';
  const prior=events.length;ctx.recoverPlaybackAudio();assert.equal(events.length,prior);
  ctx.document.visibilityState='visible';ctx.recoverPlaybackAudio();
  assert.deepEqual(events.slice(-2),['tone','raw']);
  toneReject(new Error('NotAllowedError')); raw.state='running';rawResolve();await flush();
  assert.equal(startCount(),1);
  // Even if both promises resolve before the state change, wait for it.
  raw.state='suspended';ctx.startSequence(false,false);toneResolve();rawResolve();await flush();
  assert.equal(startCount(),1);raw.state='running';await sleep(8); assert.equal(startCount(),2);
  // Cancellation invalidates pending work.
  raw.state='suspended';ctx.startSequence(false,false);ctx.stopPlayback();
  raw.state='running';toneResolve();rawResolve();await flush();assert.equal(startCount(),2);
  // Both failure and stuck promises have a bounded wait and diagnostic code.
  raw.state='interrupted';ctx.startSequence(false,false);toneReject(new Error('denied'));rawReject(new Error('denied'));
  await sleep(60);assert.equal(events.at(-1),'error:A04');assert.equal(ctx.phase,'idle');
  raw.state='suspended';await assert.rejects(ctx.resumePlaybackAudio(10),e=>e.code==='A03');
  ctx.startSequence(false,false);raw.state='running';rawResolve();await flush();assert.equal(startCount(),3);
  // No new audio context or security-settings change on retry.
  raw.state='closed';await assert.rejects(ctx.resumePlaybackAudio(),e=>e.code==='A02');
  ctx.window.Tone=undefined;await assert.rejects(ctx.resumePlaybackAudio(),e=>e.code==='A01');
  console.log('OK: synchronous gesture, raw-context fallback, delayed state changes, interruption, cancellation, timeout, retry, diagnostics');
})().catch(e=>{console.error(e);process.exitCode=1;});
