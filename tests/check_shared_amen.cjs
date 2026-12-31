/* Regression test for the real index resolver; no audio or external services required. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../js/app.js'),'utf8');
const snippet=(a,b)=>{
  const i=source.indexOf(a),j=source.indexOf(b,i+a.length);
  assert.ok(i>=0&&j>i,a);return source.slice(i,j);
};
const hash='a'.repeat(64),amen='b'.repeat(64),other='c'.repeat(64);
const make=(book,num,extra={})=>({id:book+'-'+num,book,num,status:'pending',...extra});
const ref=(book,num,src,extra={})=>make(book,num,{reuse21:src,related21:[src],reuse21Hash:hash,...extra});
const h=[
  make('21','361',{status:'pd'}),make('21','536',{status:'pd'}),
  make('21','328',{status:'pd',playbackMode:'opening_closing_refrain'}),
  ref('1954','90','361'),ref('II','5','361'),ref('K','74','361'),
  ref('1954','448','536'),ref('1954','91','361',{status:'copyrighted'}),
  ref('1954','92','361',{reuse21Hash:other}),ref('1954','93','361',{related21:[]}),
  ref('1954','94','361',{status:'pd'}),ref('1954','95','361',{status:'pd'}),
  ref('1954','146','328',{opening21Hash:other}),ref('II','247','328',{opening21Hash:other}),
  ref('K','99','328'),ref('T','1','361')
];
const f={
  'midi/21/361.mid':hash,'midi/21/361_a.mid':amen,
  'midi/21/536.mid':hash,'midi/21/328.mid':hash,'midi/21/328_h.mid':other,
  'midi/1954/094.mid':other,'midi/1954/095.mid':other,'midi/1954/095_a.mid':hash
};
const index={version:2,files:f};
let stopped=0;
const ctx=vm.createContext({hymns:h,indexRequest:0,playingHymn:null,selectedHymn:null,
  getJson:async()=>index,isActive:()=>!!ctx.playingHymn,stopPlayback(){stopped++;ctx.playingHymn=null;},
  setStatus(){},baseSeqCache:new Map(),syncWakeLock(){},updateMidiCounts(){},renderList(){},refreshUi(){},preloadSelected(){},console});
vm.runInContext(snippet('  function isPlayable(h)','  function getBadgeHtml(h)')+
  snippet('  async function loadMidiIndex()','  async function initializeCatalog()'),ctx);
const get=id=>h.find(x=>x.id===id);
(async()=>{
  await ctx.loadMidiIndex();
  for(const id of ['1954-90','II-5','K-74']){
    assert.equal(get(id).midi,'midi/21/361.mid?v='+hash);
    assert.equal(get(id).amenMidi,'midi/21/361_a.mid?v='+amen);
    assert.equal(ctx.isPlayable(get(id)),true);
  }
  assert.equal(get('1954-448').amenMidi,'');
  f['midi/1954/448_a.mid']=other;
  await ctx.loadMidiIndex();
  assert.equal(get('1954-448').amenMidi,'midi/1954/448_a.mid?v='+other);
  f['midi/21/536_a.mid']=amen;
  await ctx.loadMidiIndex();
  assert.equal(get('1954-448').amenMidi,'midi/1954/448_a.mid?v='+other);
  delete f['midi/1954/448_a.mid'];
  await ctx.loadMidiIndex();
  assert.equal(get('1954-448').amenMidi,'midi/21/536_a.mid?v='+amen);
  delete f['midi/21/536.mid'];
  await ctx.loadMidiIndex();
  assert.equal(get('1954-448').amenMidi,'');
  assert.equal(get('1954-94').amenMidi,'');
  assert.equal(get('1954-94').midi,'midi/1954/094.mid?v='+other);
  assert.equal(get('1954-95').amenMidi,'midi/1954/095_a.mid?v='+hash);
  for(const id of ['1954-91','1954-92','1954-93','K-99','T-1'])assert.equal(ctx.isPlayable(get(id)),false,id);
  for(const id of ['1954-146','II-247']){
    assert.equal(get(id).openingUrl,'midi/21/328_h.mid?v='+other);
    assert.equal(get(id).amenMidi,'');
  }
  ctx.playingHymn=get('1954-90');
  delete f['midi/21/361_a.mid'];
  await ctx.loadMidiIndex();
  assert.equal(stopped,1);
  assert.equal(get('1954-90').amenMidi,'');
  assert.equal(ctx.isPlayable(get('1954-90')),true);
  f['midi/21/361_a.mid']='invalid-hash';
  await ctx.loadMidiIndex();
  assert.equal(get('1954-90').amenMidi,'');
  delete f['midi/21/361.mid'];
  await ctx.loadMidiIndex();
  assert.equal(ctx.isPlayable(get('1954-90')),false);
  assert.equal(get('1954-94').midi,'midi/1954/094.mid?v='+other);
  console.log('PASS shared Amen: three books, valid hash, absent/revoked/invalid Amen, dedicated priority, source revocation, special Hallelujah, protected entries');
})().catch(e=>{console.error(e);process.exitCode=1});

