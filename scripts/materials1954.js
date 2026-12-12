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
