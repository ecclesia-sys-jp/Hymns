/* ポケット奏楽 統合版。キャッシュは登録スコープで分離。 */
const VERSION = '__BUILD_VERSION__';
const PREFIX = 'pocket-sogaku:' + self.registration.scope + ':';
const SHELL = PREFIX+'shell-'+VERSION;
const LIB = PREFIX+'lib-v1';
const MIDI = PREFIX+'midi-v1';
const KEEP = new Set([SHELL,LIB,MIDI]);
const BASE = new URL(self.registration.scope);
const INDEX = new URL('midi/index.json',BASE).href;
const SHELL_FILES = ['index.html','manifest.webmanifest','css/style.css','js/app.js','js/app.js?v=audio-20261229b','icons/icon-192.png','icons/icon-512.png','icons/maskable-512.png','icons/apple-touch-icon.png','data/books.json','midi/index.json'];
const LIB_URL = 'https://cdn.jsdelivr.net/combine/npm/tone@14.7.58,npm/@magenta/music@1.23.1/es6/core.js,npm/focus-visible@5,npm/html-midi-player@1.5.0';
const LIB_HOSTS = ['cdn.jsdelivr.net','storage.googleapis.com','fonts.googleapis.com','fonts.gstatic.com'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const c=await caches.open(SHELL);
  await c.addAll(SHELL_FILES.map(p=>new Request(new URL(p,BASE),{cache:'reload'})));
  const b=await (await c.match(new URL('data/books.json',BASE))).json();
  await c.addAll(b.map(x=>new Request(new URL(x.data,BASE),{cache:'reload'})));
  try { const r=await fetch(LIB_URL,{mode:'cors'}); if(r.ok) await (await caches.open(LIB)).put(LIB_URL,r); } catch(e){}
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys()) if(name.startsWith(PREFIX)&&!KEEP.has(name)) await caches.delete(name);
  await purgeMIDI(await cachedIndex());
  await self.clients.claim();
})()));
self.addEventListener('message',e=>{if(e.data==='skipWaiting') self.skipWaiting();});
async function cachedIndex(){
  try {const r=await (await caches.open(SHELL)).match(INDEX); return r?await r.json():null;} catch{return null;}
}
function approved(index,url){
  const p=url.pathname.slice(BASE.pathname.length);
  const hash=index?.files?.[p];return /^[a-f0-9]{64}$/.test(hash||'')&&url.searchParams.get('v')===hash;
}
async function purgeMIDI(index){
  const c=await caches.open(MIDI); for(const req of await c.keys()) if(!approved(index,new URL(req.url))) await c.delete(req);
}
async function networkFirst(req, fallback){
  const c = await caches.open(SHELL);
  const isIndex = new URL(req.url).pathname === new URL(INDEX).pathname;
  const key = isIndex ? INDEX : req;
  let response;
  try {
    response = await fetch(isIndex ? new Request(INDEX) : req, {cache:'no-cache'});
  } catch {
    return await c.match(key) || (fallback && await c.match(new URL(fallback, BASE)))
      || new Response('オフライン：このページは保存されていません。接続後に開き直してください。', {
        status: 503, headers: {'Content-Type': 'text/plain; charset=UTF-8'}
      });
  }
  if (isIndex) {
    let index;
    try {
      if (response.ok) index = await response.clone().json();
    } catch {}
    if (index?.version !== 2 || !index.files || typeof index.files !== 'object' || Array.isArray(index.files)) {
      await c.delete(key);
      await purgeMIDI(null);
      return response.ok ? new Response('MIDI一覧形式が不正です。', {status: 502}) : response;
    }
    await c.put(key, response.clone());
    await purgeMIDI(index);
  } else if (response.ok) {
    await c.put(key, response.clone());
  } else if (response.status === 404 || response.status === 410) {
    await c.delete(key);
  }
  return response;
}
async function midiResponse(req){
  const c=await caches.open(MIDI);
  // オンラインでは承認一覧を更新してから許可する。圏外では最後に確認した版のみ。
  const r=await networkFirst(new Request(INDEX));
  let index=null;try{if(r.ok)index=await r.json();}catch{}
  if(!approved(index,new URL(req.url)))return new Response('未承認または更新済み',{status:403});
  try{
    const response=await fetch(req,{cache:'no-cache'});
    if(!response.ok){await c.delete(req);return response;}
    // ハッシュ照合により承認後の置換・古い版の取り違えを防ぐ
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await response.clone().arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
    if(hash!==new URL(req.url).searchParams.get('v'))return new Response('音源版不一致',{status:409});
    await c.put(req,response.clone()); return response;
  }catch(e){return await c.match(req)||new Response('未保存',{status:503});}
}
async function cacheFirst(req){
  const c=await caches.open(LIB);const hit=await c.match(req);if(hit)return hit;const r=await fetch(req);if(r.ok||r.type==='opaque')await c.put(req,r.clone());return r;
}
self.addEventListener('fetch',event=>{
  const req=event.request;if(req.method!=='GET')return;const u=new URL(req.url);
  if(u.origin===BASE.origin&&u.pathname.startsWith(BASE.pathname)){
    const p=u.pathname.slice(BASE.pathname.length);
    if(/^midi\/[^/]+\/[^/]+\.mid$/i.test(p)){event.respondWith(midiResponse(req));return;}
    event.respondWith(networkFirst(req,req.mode==='navigate' && !p.startsWith('songs/') ? 'index.html' : null));return;
  }
  if(LIB_HOSTS.includes(u.hostname))event.respondWith(cacheFirst(req));
});
