"use strict";
/* Saut en longueur sans élan et bonds enchaînés, par vidéo (de profil).
   Deux repères au sol dans l'axe du saut (ligne de départ + repère à distance connue) donnent l'échelle.
   Image par image, l'app isole le joueur (différence avec le terrain vide) et regarde ce qui touche le sol
   devant la ligne. Pour chaque réception, la distance est prise à la marque la plus proche de la ligne
   (talon, main ou fesses qui se posent en arrière), comme le règlement. */
(function(){
  const W = 640;
  const DIFF = 30;
  const P = { file:null, busy:false, w:0, h:0, bg:null, bgEarly:null, taps:[], rear:[], gc:[], t:[], marks:[], adj:[], jpg:{}, type:1, sel:-1 };
  S.broads ||= [];
  const cv=$("brcv"), cx=cv.getContext("2d");
  const fx=(x,d=2)=>x.toFixed(d).replace(".",",");
  function setMsg(t, bad){ const m=$("brMsg"); m.textContent=t||""; m.hidden=!t; m.className= bad? "warnbox" : "note"; }

  async function videoSize(file){
    const v=document.createElement("video"); v.muted=true; v.playsInline=true; v.preload="metadata";
    const url=URL.createObjectURL(file); v.src=url;
    try{ await new Promise((res,rej)=>{ v.onloadedmetadata=res; v.onerror=()=>rej(new Error("format")); setTimeout(()=>rej(new Error("délai")),30000); }); }
    finally{ URL.revokeObjectURL(url); }
    const k=W/Math.max(v.videoWidth, v.videoHeight);
    return {w:Math.round(v.videoWidth*k), h:Math.round(v.videoHeight*k)};
  }
  function median(frames, N){
    const K=frames.length, bg=new Uint8ClampedArray(N), a=new Uint8Array(K);
    for(let i=0;i<N;i++){
      if((i&3)===3){ bg[i]=255; continue; }
      for(let k=0;k<K;k++){ const v=frames[k][i]; let j=k; while(j>0 && a[j-1]>v){ a[j]=a[j-1]; j--; } a[j]=v; }
      bg[i]=a[K>>1];
    }
    return bg;
  }
  /* 1er passage : terrain vide. Deux versions : toute la vidéo (pour toucher les repères) et le début seul
     (le joueur est encore derrière la ligne : la zone de réception y est vide, même s'il y reste longtemps à la fin) */
  async function background(){
    let keep=[], stride=1, total=0;
    await decodeFile(P.file, 0, P.w, P.h, (img,ts,n)=>{
      total=n+1; P.t0Last=ts;
      if(n%stride===0){ keep.push({n, d:new Uint8ClampedArray(img.data)}); if(keep.length>48){ keep=keep.filter((_,i)=>i%2===0); stride*=2; } }
      if(n%10===0) $("brProg").value=Math.min(0.45, n/Math.max(1,(P.dur||10)*30)/2);
    }, ()=>!P.busy);
    const N=P.w*P.h*4;
    const early=keep.filter(k=>k.n<0.35*total);
    return {all:median(keep.map(k=>k.d),N), early: early.length>=5? median(early.map(k=>k.d),N) : null, total};
  }

  function snapCone(x0, y0){
    const R=Math.round(P.w/32), d=P.bg, Wd=P.w, xs=[], ys=[];
    const xa=Math.max(0,Math.round(x0-R)), xb=Math.min(Wd-1,Math.round(x0+R)), ya=Math.max(0,Math.round(y0-R)), yb=Math.min(P.h-1,Math.round(y0+R));
    const med=c=>{ const v=[]; for(let y=ya;y<=yb;y+=2) for(let x=xa;x<=xb;x+=2) v.push(d[(y*Wd+x)*4+c]); v.sort((a,b)=>a-b); return v[v.length>>1]; };
    const m=[med(0),med(1),med(2)], w=xb-xa+1, on=new Uint8Array(w*(yb-ya+1));
    for(let y=ya;y<=yb;y++) for(let x=xa;x<=xb;x++){ const k=(y*Wd+x)*4; if(Math.abs(d[k]-m[0])+Math.abs(d[k+1]-m[1])+Math.abs(d[k+2]-m[2])>90) on[(y-ya)*w+(x-xa)]=1; }
    let best=-1, bd=1e9; on.forEach((v,i)=>{ if(v){ const x=xa+i%w, y=ya+Math.floor(i/w), dd=(x-x0)**2+(y-y0)**2; if(dd<bd){ bd=dd; best=i; } } });
    if(best<0) return {x:x0, y:y0};
    const seen=new Uint8Array(on.length), st=[best]; seen[best]=1;
    while(st.length){ const i=st.pop(), x=i%w, y=(i/w)|0; xs.push(x); ys.push(y);
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){ const X=x+dx, Y=y+dy, j=Y*w+X; if(X>=0&&Y>=0&&X<w&&Y<on.length/w && on[j] && !seen[j]){ seen[j]=1; st.push(j); } } }
    if(xs.length<4 || xs.length>on.length*0.5) return {x:x0, y:y0};
    const ymax=Math.max(...ys), base=xs.filter((_,i)=>ys[i]>=ymax-1);
    return {x:xa+base.reduce((a,b)=>a+b,0)/base.length, y:ya+ymax};
  }

  function geom(){
    const [a,b]=P.taps; if(!a||!b) return null;
    const ref=pf($("brRef").value)||3, sc=Math.hypot(b.x-a.x,b.y-a.y)/ref, dir= b.x>=a.x? 1 : -1;
    const gy=x=>a.y+(b.y-a.y)*(x-a.x)/((b.x-a.x)||1);
    return {a, b, ref, sc, dir, gy};
  }
  function draw(img, extra){
    if(img instanceof ImageData) cx.putImageData(img,0,0); else if(img) cx.drawImage(img,0,0,cv.width,cv.height);
    const lw=Math.max(1.5, cv.width/320); cx.lineWidth=lw; cx.font=`700 ${Math.round(cv.width/34)}px Montserrat, system-ui, sans-serif`;
    P.taps.forEach((r,i)=>{ cx.fillStyle="#2E7CF6"; cx.beginPath(); cx.arc(r.x,r.y,lw*3,0,7); cx.fill(); cx.strokeStyle="#fff"; cx.stroke();
      cx.fillStyle="#fff"; cx.fillText(i? `${fx(pf($("brRef").value)||3,1)} m` : "départ", r.x-12, r.y+lw*9); });
    const g=geom();
    if(g){ cx.strokeStyle="rgba(46,124,246,.7)"; cx.beginPath(); cx.moveTo(0,g.gy(0)); cx.lineTo(cv.width,g.gy(cv.width)); cx.stroke(); }
    if(g && extra!=null){ const x=extra; cx.strokeStyle="#FF6B35"; cx.lineWidth=lw*1.3; cx.beginPath(); cx.moveTo(x,g.gy(x)-0.6*g.sc); cx.lineTo(x,g.gy(x)+0.1*g.sc); cx.stroke(); }
  }
  const bgImage=()=>new ImageData(new Uint8ClampedArray(P.bg), P.w, P.h);
  function tapPrompt(){
    const k=P.taps.length; $("brTapRow").hidden=false; $("brUndo").disabled=!k;
    if(k<2){ $("brGo").hidden=true; setMsg(k? `Touchez le repère à ${fx(pf($("brRef").value)||3,1)} m, au sol.` : "Touchez le repère de la ligne de départ, au sol."); }
    else { $("brGo").hidden=false; setMsg("Le trait bleu doit suivre le sol sous le joueur. Touchez « Mesurer le saut »."); }
  }
  cv.addEventListener("click", e=>{
    if(!P.bg || P.busy || P.marks.length || P.taps.length>=2) return;
    const r=cv.getBoundingClientRect();
    P.taps.push(snapCone((e.clientX-r.left)*cv.width/r.width, (e.clientY-r.top)*cv.height/r.height));
    draw(bgImage()); tapPrompt();
  });
  $("brUndo").onclick=()=>{ if(P.marks.length){ P.marks=[]; $("brRes").innerHTML=""; $("brSave").hidden=true; } P.taps.pop(); draw(bgImage()); tapPrompt(); };

  /* 2e passage : sur chaque image, ce qui touche le sol devant la ligne (bande de 7 cm au-dessus du sol),
     en écartant les ombres (plus sombres que le terrain, même couleur) */
  async function measure(){
    const g=geom(); if(!g) return;
    P.busy=true; $("brProg").hidden=false; $("brGo").hidden=true; setMsg("Mesure image par image…"); holdWake?.();
    const bg=P.bgEarly||P.bg, Wd=P.w, rear=[], gc=[], t=[];
    const xStart=g.a.x+g.dir*0.12*g.sc, xs=[]; for(let x=Math.round(xStart); g.dir>0? x<Wd : x>=0; x+=g.dir) xs.push(x);
    const up=Math.round(0.07*g.sc), up2=Math.max(2,Math.round(0.05*g.sc)), dn=Math.max(2,Math.round(0.03*g.sc));
    const isFg=(d,k)=>{
      const r=d[k],gg=d[k+1],b=d[k+2], R=bg[k],G=bg[k+1],B=bg[k+2];
      if((Math.abs(r-R)+Math.abs(gg-G)+Math.abs(b-B))/3<=DIFF) return false;
      const F=r+gg+b+1, Bs=R+G+B+1, q=F/Bs;
      if(q<0.95 && q>0.25 && Math.abs(r/F-R/Bs)+Math.abs(gg/F-G/Bs)+Math.abs(b/F-B/Bs)<0.1) return false;   // ombre
      return true;
    };
    try{
      await decodeFile(P.file, 0, P.w, P.h, (img,ts,n)=>{
        const d=img.data; t.push(ts); let c=0, rr=NaN;
        for(const x of xs){ const y0=Math.round(g.gy(x)); let hit=0, above=0;
          for(let y=Math.max(0,y0-up); y<=Math.min(P.h-1,y0+dn); y++) if(isFg(d,(y*Wd+x)*4)){ hit++; if(hit>=2) break; }
          // un pied (ou une main) au sol monte au-dessus de la bande ; une ombre reste à plat
          if(hit>=2) for(let y=Math.max(0,y0-up-up2); y<y0-up; y++) if(isFg(d,(y*Wd+x)*4)){ above=1; break; }
          if(hit>=2 && above){ c++; if(!isFinite(rr)) rr=x; } }
        rear.push(rr); gc.push(c);
        if(n%10===0) $("brProg").value=0.5+Math.min(0.5, ts/Math.max(1,P.dur||10)/2);
      }, ()=>!P.busy);
    } finally { releaseWake?.(); }
    P.rear=rear; P.gc=gc; P.t=t; P.g=g;
    const dts=t.slice(1).map((x,i)=>x-t[i]).filter(v=>v>1e-4).sort((a,b)=>a-b); P.fps= dts.length? 1/dts[dts.length>>1] : 30;
    P.marks=findMarks(); P.adj=P.marks.map(()=>0);
  }
  // réceptions : suites d'images avec contact au sol devant la ligne ; marque = point le plus en arrière pendant l'appui
  function findMarks(){
    const g=P.g, n=P.gc.length, minC=Math.max(2,Math.round(0.03*g.sc)), on=P.gc.map(c=>c>=minC), runs=[];
    for(let i=0;i<n;i++){ if(!on[i]) continue; let j=i; while(j+1<n && (on[j+1] || (j+2<n && on[j+2]))) j++; if(j-i>=2) runs.push([i,j]); i=j; }
    const out=[];
    runs.forEach(([s,e],k)=>{
      const last=k===runs.length-1, end=Math.min(e, s+Math.round((last? 0.8 : 0.4)*P.fps));
      let bi=-1, bx=NaN;
      for(let i=s;i<=end;i++){ const x=P.rear[i]; if(isFinite(x) && (!isFinite(bx) || g.dir*(x-bx)<0)){ bx=x; bi=i; } }
      if(bi>=0) out.push({s, e, i:bi, x:bx});
    });
    return out;
  }
  const distOf=(m,k)=> P.g.dir*(m.x-P.g.a.x)/P.g.sc + (P.adj[k]||0);
  function used(){ return P.type===1 ? P.marks.slice(0,1) : P.marks.slice(0,5); }

  async function cacheFrames(){
    P.jpg={}; const want=new Set(P.marks.map(m=>m.i)); if(!want.size) return;
    const last=Math.max(...want), c=document.createElement("canvas"); c.width=P.w; c.height=P.h; const x=c.getContext("2d"); let n=0;
    try{ await decodeFile(P.file, 0, P.w, P.h, img=>{ if(want.has(n)){ const k=n; x.putImageData(img,0,0); c.toBlob(b=>P.jpg[k]=b,"image/jpeg",0.85); } n++; }, ()=>n>last); }catch(e){}
  }
  async function showMark(k){
    const m=used()[k]; if(!m) return; P.sel=k;
    const b=P.jpg[m.i]; const px=m.x+P.g.dir*(P.adj[k]||0)*P.g.sc;
    if(b){ const bm=await createImageBitmap(b); draw(bm, px); bm.close?.(); } else draw(bgImage(), px);
    // loupe ×3 autour de la marque, en haut à gauche, pour bien voir le talon
    const r=Math.round(0.35*P.g.sc), sx=Math.max(0,Math.min(cv.width-2*r,px-r)), sy=Math.max(0,Math.min(cv.height-2*r,P.g.gy(px)-1.4*r)), Z=Math.min(3, cv.height*0.55/(2*r));
    const tmp=document.createElement("canvas"); tmp.width=2*r; tmp.height=2*r; tmp.getContext("2d").drawImage(cv,sx,sy,2*r,2*r,0,0,2*r,2*r);
    const ox=P.g.dir>0? 6 : cv.width-6-2*r*Z;
    cx.imageSmoothingEnabled=false; cx.drawImage(tmp,0,0,2*r,2*r,ox,6,2*r*Z,2*r*Z); cx.imageSmoothingEnabled=true;
    cx.strokeStyle="#fff"; cx.lineWidth=2; cx.strokeRect(ox,6,2*r*Z,2*r*Z);
    cv.scrollIntoView({behavior:"smooth",block:"center"});
  }
  function renderRes(){
    P.g=geom()||P.g;
    const box=$("brRes"), M=used();
    if(!M.length){ box.innerHTML=`<p class="warnbox">Aucune réception trouvée devant la ligne. Vérifiez que le trait bleu suit le sol, que les pieds restent dans l'image et que le téléphone ne bouge pas.</p>`; $("brSave").hidden=true; return; }
    const D=M.map((m,k)=>distOf(m,k)), tot=D[D.length-1];
    const rows= M.length>1 ? `<table class="ptab" style="width:100%;margin-top:10px;font-size:13px"><tr><th>Bond</th><th>Marque</th><th>Longueur du bond</th><th></th></tr>${M.map((m,k)=>`<tr><td><b>${k+1}</b></td><td>${fx(D[k])} m</td><td><b>${fx(D[k]-(k?D[k-1]:0))} m</b></td><td><button type="button" class="small" data-see="${k}">Voir</button></td></tr>`).join("")}</table>` : "";
    const k=P.sel>=0 && P.sel<M.length ? P.sel : M.length-1;
    box.innerHTML=`<div class="sum" style="grid-template-columns:repeat(2,1fr)"><div class="stat"><b>${fx(tot)} m</b><span>${M.length>1? "Distance totale ("+M.length+" bonds)" : "Distance"}</span></div>
      <div class="stat"><b>${Math.round(P.fps)} i/s</b><span>Cadence</span></div></div>${rows}
      ${P.type===3 && P.marks.length<3? `<p class="warnbox">Seulement ${P.marks.length} réception${P.marks.length>1?"s":""} trouvée${P.marks.length>1?"s":""} : vérifiez que tous les bonds sont dans l'image.</p>`:""}
      <div class="lbl" style="margin-top:10px">Marque ${M.length>1? "du bond "+(k+1) : "de réception"} (trait orange)</div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="small" data-nudge="-0.01">◂ 1 cm</button><button type="button" class="small" data-nudge="0.01">1 cm ▸</button>
        ${M.length===1? `<button type="button" class="small" data-see="0">Voir la réception</button>`:""}</div>
      <p class="note">Le trait orange doit toucher l'arrière du talon (ou la main / les fesses si elles se posent derrière). Déplacez-le si besoin.</p>`;
    $("brSave").hidden=false;
    box.querySelectorAll("[data-see]").forEach(b=>b.onclick=()=>{ P.sel=+b.dataset.see; renderRes(); showMark(P.sel); });
    box.querySelectorAll("[data-nudge]").forEach(b=>b.onclick=()=>{ P.adj[k]=(P.adj[k]||0)+(+b.dataset.nudge)*P.g.dir; renderRes(); showMark(k); });
  }

  async function analyze(file){
    if(!file) return;
    P.busy=false; await new Promise(r=>setTimeout(r,30));
    Object.assign(P,{file, busy:true, taps:[], marks:[], adj:[], jpg:{}, bg:null, bgEarly:null, sel:-1});
    $("brWork").hidden=false; $("brRes").innerHTML=""; $("brSave").hidden=true; $("brTapRow").hidden=true; $("brProg").hidden=false; $("brProg").value=0;
    $("brWork").scrollIntoView({behavior:"smooth",block:"start"});
    try{
      setMsg("Chargement de la vidéo…");
      const sz=await videoSize(file); P.w=sz.w; P.h=sz.h; cv.width=P.w; cv.height=P.h;
      setMsg("Préparation de l'image du terrain…"); holdWake?.();
      const r=await background(); releaseWake?.(); if(!P.busy) return;
      P.bg=r.all; P.bgEarly=r.early; P.dur=P.t0Last||0;
      if(r.total<15){ setMsg("Vidéo trop courte ou illisible.", true); return; }
      $("brProg").hidden=true; P.busy=false;
      draw(bgImage()); tapPrompt();
    }catch(e){ console.warn(e); P.busy=false; setMsg("Lecture impossible : "+(e.message||e)+". Essayez avec Chrome ou Safari à jour.", true); reportErr?.(e); }
  }
  $("brGo").onclick=async()=>{
    try{
      await measure(); setMsg("Préparation des images de réception…"); await cacheFrames(); P.busy=false; $("brProg").hidden=true;
      const M=used(); P.sel=M.length-1;
      setMsg(M.length? "Vérifiez la marque sur l'image de réception." : "", false);
      renderRes(); if(M.length){ await new Promise(r=>setTimeout(r,200)); showMark(P.sel); const D=distOf(M[M.length-1],M.length-1); say(`${M.length>1? "Distance totale" : "Saut"} : ${fx(D).replace(","," mètres ")}.`, true); }
    }catch(e){ console.warn(e); P.busy=false; $("brProg").hidden=true; setMsg("Mesure impossible : "+(e.message||e), true); reportErr?.(e); }
  };

  function renderList(){
    const list=S.broads||[], box=$("brList"); $("brHistWrap").hidden=!list.length; box.textContent="";
    list.forEach(s=>{
      const w=document.createElement("div"); w.className="hwrap";
      const r=document.createElement("div"); r.className="hrow"; r.style.cursor="default";
      r.innerHTML=`<span><b>${fx(s.total)} m</b> · ${s.bonds.length>1? s.bonds.length+" bonds ("+s.bonds.map(b=>fx(b)).join(" + ")+")" : "saut"}<br><span class="sub">${fmtDate(s.date)}</span></span><span></span>`;
      const x=document.createElement("button"); x.type="button"; x.className="hx"; x.textContent="✕"; x.setAttribute("aria-label","Supprimer");
      x.onclick=()=>{ if(!x.classList.contains("arm")){ x.classList.add("arm"); x.textContent="Supprimer"; setTimeout(()=>{ x.classList.remove("arm"); x.textContent="✕"; },3500); return; }
        S.broads=S.broads.filter(y=>y.id!==s.id); save(); renderList(); };
      w.appendChild(r); w.appendChild(x); box.appendChild(w);
    });
  }
  $("brSave").onclick=()=>{
    const M=used(); if(!M.length) return;
    const D=M.map((m,k)=>distOf(m,k)), s={id:"br"+Date.now(), date:Date.now(), total:+D[D.length-1].toFixed(3), bonds:D.map((d,k)=>+(d-(k?D[k-1]:0)).toFixed(3))};
    S.broads.unshift(s); S.broads=S.broads.slice(0,300); save(); renderList();
    $("brSave").hidden=true; say("Saut enregistré.", true);
  };
  document.querySelectorAll("#brType button").forEach(b=>b.onclick=()=>{ P.type=+b.dataset.t; document.querySelectorAll("#brType button").forEach(x=>x.setAttribute("aria-pressed", String(x===b))); if(P.marks.length){ P.sel=-1; renderRes(); } });
  $("brRef").addEventListener("input", ()=>{ if(P.bg){ draw(bgImage()); if(P.marks.length) renderRes(); } });
  $("brLib").addEventListener("change", e=>{ const f=e.target.files[0]; e.target.value=""; analyze(f); });
  $("brCam").addEventListener("change", e=>{ const f=e.target.files[0]; e.target.value=""; analyze(f); });
  window.broadEnter=()=>renderList();
  window.broadLeave=()=>{ P.busy=false; };
  window.__broad=P;
  renderList();
})();
