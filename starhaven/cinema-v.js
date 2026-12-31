(() => {
  const byId = id => document.getElementById(id);
  const film = byId('film');
  const versions = [byId('clean'), byId('subs')];
  const files = ['Starhaven-V-Clean.mp4','Starhaven-V-ZH.mp4'];
  const posterPlay=byId('startFilm'), notice=byId('filmStatus'), help=byId('filmHelp');
  let selected=0, seek=0, resume=false, pending=false, loading=false, current=0, begun=false;
  const blobs = [];
  // The static host returns full MP4 responses. WebKit can seek in an in-memory object URL.
  let local = /iPhone|iPod|iPad|Version\/[0-9.]+.*Safari/.test(navigator.userAgent) && !!URL.createObjectURL;
  function poster(){
    film.removeAttribute('src');film.controls=false;film.load();
    posterPlay.disabled=false;posterPlay.hidden=false;
    notice.textContent='轻点播放，按需载入所选版本，约 24 MB。';
  }
  if (local) poster();
  async function play(){
    try {await film.play();notice.textContent='';}
    catch(e){if(e.name==='NotAllowedError')notice.textContent='影片已就绪。轻点播放器继续。';}
  }
  async function prepare(){
    const ticket=++current, next=selected;
    begun=true;pending=true;loading=true;
    film.pause();help.hidden=true;
    try{
      let src=files[next];
      if (local){
        posterPlay.hidden=false;posterPlay.disabled=true;film.controls=false;
        notice.textContent='正在载入'+(next?'中文字幕版':'无字幕版')+'…';
        if (!blobs[next]){
          const response=await fetch(src);
          if (!response.ok) throw Error('load');
          const b=await response.blob();
          if (!b.size) throw Error('empty');
          if(!blobs[next])blobs[next]=URL.createObjectURL(b);
        }
        src=blobs[next];
      }
      if(ticket!==current)return;
      film.onloadedmetadata=()=>{
        if(ticket!==current)return;
        if(seek>0)film.currentTime=Math.max(0,Math.min(seek,film.duration-.08));
        pending=false;
      };
      film.src=src;film.load();film.controls=true;
      loading=false;posterPlay.hidden=true;notice.textContent='';
      if(resume)play();
    }catch(e){
      if(ticket!==current)return;
      pending=false;loading=false;begun=false;help.hidden=false;
      if(local)poster();
    }
  }
  posterPlay.addEventListener('click',()=>{resume=true;prepare();});
  function selectCut(next) {
    if (next===selected) return;
    if (!pending){
      seek=film.ended?0:(film.currentTime||0);
      resume=!film.paused&&!film.ended;
    }
    selected=next;
    versions.forEach((b,i)=>b.setAttribute('aria-pressed',String(next===i)));
    film.setAttribute('aria-label',next?'晴雪钟庭短片，中文字幕版':'晴雪钟庭短片，无字幕版');
    if(!local||begun)prepare();
  }
  versions.forEach((b,i)=>b.addEventListener('click',()=>selectCut(i)));
  film.addEventListener('error',()=>{
    if(loading||!film.getAttribute('src'))return;
    pending=false;
    if(!local&&URL.createObjectURL){local=true;begun=false;poster();}
    else{help.hidden=false;notice.textContent='';}
  });
  film.addEventListener('canplay',()=>{help.hidden=true;});
  film.addEventListener('play',()=>{notice.textContent='';});
  document.querySelectorAll('.chapter').forEach(btn=>btn.addEventListener('click',()=>{
    seek=Number(btn.dataset.time);resume=true;
    if(loading)return;
    if(local&&!begun){prepare();return;}
    if(film.readyState>=1)film.currentTime=seek;
    else if(!pending)prepare();
    play();
  }));
  const stills = [
    ['workshop','钟盘背面','侧后方可以看见收拢的铜环。二十四道弧肋跨过钟盘和机芯之间的空隙，七组齿轮落在不同的深度。'],
    ['rose','圣咏长殿','旧管塔前多了一座玫瑰窗门廊。沿红毯走进柱间，穿过三盏吊灯，抬头看后殿的拱顶。'],
    ['lodge','鹿角旅店','门廊向街面伸出，凸窗、托架和垂灯各占一层。沿屋檐转过去，能看见新加的侧塔。']
  ];
  const targets = Array.from(document.querySelectorAll('.angle'));
  const eras = [byId('now'),byId('previous')];
  let point=0,prior=0;
  function paint(){
    const [src,title,copy] = stills[point];
    const url='v-'+(prior?'prior':'')+src+'.jpg';
    byId('revisionPhoto').src=byId('fullRevision').href=url;
    byId('revisionPhoto').alt=title+' · 第'+(prior?'四':'五')+'版';
    byId('revisionText').textContent=copy;
    targets.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===point)));
    eras.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===prior)));
  }
  targets.forEach((b,i)=>b.addEventListener('click',()=>{point=i;paint();}));
  eras.forEach((b,i)=>b.addEventListener('click',()=>{prior=i;paint();}));
  paint();
})();
