"use strict";
/* Sprint 5 / 10 / 15 m par vidéo : les coupelles servent de cellules.
   À chaque ligne, deux coupelles (une de chaque côté du couloir) : l'utilisateur les touche sur l'image.
   Image par image, l'app isole le joueur (différence avec le fond sans joueur), repère ses pieds (donc sa
   profondeur dans le couloir) et l'avant de son corps entre 0,8 et 1,2 m de haut, comme le faisceau d'une
   cellule. Le passage est l'instant où cet avant du corps atteint la ligne, à la profondeur du joueur :
   courir un peu plus près ou plus loin du téléphone ne change pas le temps. */
(function(){
  const W = 640;                 // largeur d'analyse (paysage)
  const BAND = [0.8, 1.2];       // hauteur du « faisceau » (m), comme des cellules à hauteur de hanche
  const DIFF = 28;               // écart de couleur (sur 255) pour dire « le corps est là »
  const P = { file:null, busy:false, w:0, h:0, bg:null, taps:[], gates:[], t:[], occ:[], shots:[], runs:[], sel:-1, fpsDet:0, base:0, autoFps:0 };
  S.sprints ||= [];
  const cv=$("spcv"), cx=cv.getContext("2d");

  function setMsg(t, bad){ const m=$("spMsg"); m.textContent=t||""; m.hidden=!t; m.className= bad? "warnbox" : "note"; }
  const fx=(x,d=2)=>x.toFixed(d).replace(".",",");
  function dists(){ return [0, ...[...document.querySelectorAll("#spDist button[data-d]")].filter(b=>b.getAttribute("aria-pressed")==="true").map(b=>+b.dataset.d)]; }

  async function videoSize(file){
    const v=document.createElement("video"); v.muted=true; v.playsInline=true; v.preload="metadata";
    const url=URL.createObjectURL(file); v.src=url;
    try{ await new Promise((res,rej)=>{ v.onloadedmetadata=res; v.onerror=()=>rej(new Error("format")); setTimeout(()=>rej(new Error("délai")),30000); }); }
    finally{ URL.revokeObjectURL(url); }
    const k=W/Math.max(v.videoWidth, v.videoHeight);
    return {w:Math.round(v.videoWidth*k), h:Math.round(v.videoHeight*k)};
  }

  /* 1er passage : quelques images réparties sur toute la vidéo → fond sans joueur (médiane pixel par pixel) */
  async function background(){
    let keep=[], stride=1; const t=[];
    await decodeFile(P.file, 0, P.w, P.h, (img,ts,n)=>{
      t.push(ts);
      if(n%stride===0){ keep.push(new Uint8ClampedArray(img.data)); if(keep.length>40){ keep=keep.filter((_,i)=>i%2===0); stride*=2; } }
      if(n%10===0) $("spProg").value=Math.min(0.5, n/Math.max(1,(P.dur||10)*30)/2);
    }, ()=>!P.busy);
    const K=keep.length, N=P.w*P.h*4, bg=new Uint8ClampedArray(N), a=new Uint8Array(K);
    for(let i=0;i<N;i++){
      if((i&3)===3){ bg[i]=255; continue; }
      for(let k=0;k<K;k++){ const v=keep[k][i]; let j=k; while(j>0 && a[j-1]>v){ a[j]=a[j-1]; j--; } a[j]=v; }
      bg[i]=a[K>>1];
    }
    return {bg, t};
  }

  // géométrie des lignes : coupelle proche (plus bas dans l'image) et éloignée ; échelle px/m de chaque côté
  function buildGates(){
    const d=dists(), G=[];
    for(let i=0;i<d.length;i++){
      const p=P.taps[2*i], q=P.taps[2*i+1]; if(!p||!q) return null;
      const [a,b]= p.y>=q.y ? [p,q] : [q,p];
      G.push({d:d[i], a, b});
    }
    const f=G[0], l=G[G.length-1], D=l.d-f.d;
    const sn=Math.abs(l.a.x-f.a.x)/D, sf=Math.abs(l.b.x-f.b.x)/D;
    const yn=G.reduce((s,g)=>s+g.a.y,0)/G.length, yf=G.reduce((s,g)=>s+g.b.y,0)/G.length;
    const dir= l.a.x+l.b.x > f.a.x+f.b.x ? 1 : -1;
    const xs=G.flatMap(g=>[g.a.x,g.b.x]), m=1.6*Math.max(sn,sf);
    const roi={x0:Math.max(0,Math.floor(Math.min(...xs)-m)), x1:Math.min(P.w-1,Math.ceil(Math.max(...xs)+m)),
               y0:Math.max(0,Math.floor(Math.min(...G.map(g=>g.b.y))-2.3*sf)), y1:Math.min(P.h-1,Math.ceil(Math.max(...G.map(g=>g.a.y))+0.6*sn))};
    const scaleAt=y=> Math.abs(yn-yf)<2 ? (sn+sf)/2 : Math.max(Math.min(sn,sf)*0.7, sf+(sn-sf)*(y-yf)/(yn-yf));
    const gateX=(g,y)=> Math.abs(g.a.y-g.b.y)<3 ? (g.a.x+g.b.x)/2 : g.a.x+(g.b.x-g.a.x)*(y-g.a.y)/(g.b.y-g.a.y);
    return {G, sn, sf, dir, roi, scaleAt, gateX};
  }

  /* le joueur sur une image : pieds (profondeur) et avant du corps à hauteur de hanche */
  function runnerOf(d, geo, prev){
    const {roi, dir, scaleAt}=geo, bg=P.bg, Wd=P.w, st=2;
    const nx=Math.floor((roi.x1-roi.x0)/st)+1, cnt=new Uint16Array(nx), low=new Int16Array(nx).fill(-1);
    const fg=(x,y)=>{ const k=(y*Wd+x)*4; return (Math.abs(d[k]-bg[k])+Math.abs(d[k+1]-bg[k+1])+Math.abs(d[k+2]-bg[k+2]))/3>DIFF; };
    for(let y=roi.y0;y<=roi.y1;y+=st) for(let c=0;c<nx;c++){ const x=roi.x0+c*st; if(fg(x,y)){ cnt[c]++; low[c]=y; } }
    // groupes de colonnes occupées (trous de 2 colonnes tolérés)
    const blobs=[]; let cur=null, gap=0;
    for(let c=0;c<nx;c++){
      if(cnt[c]>=2){ if(!cur){ cur={c0:c,c1:c,m:0}; } cur.c1=c; cur.m+=cnt[c]; gap=0; }
      else if(cur && ++gap>2){ blobs.push(cur); cur=null; gap=0; }
    }
    if(cur) blobs.push(cur);
    const minM=0.12*geo.sf*geo.sf/(st*st);
    let cand=blobs.filter(b=>b.m>=minM); if(!cand.length) return null;
    const cx=b=>roi.x0+st*(b.c0+b.c1)/2;
    let best=cand.reduce((a,b)=>b.m>a.m?b:a);
    if(prev){ const near=cand.filter(b=>Math.abs(cx(b)-prev.x)<1.5*geo.sn); if(near.length) best=near.reduce((a,b)=>b.m>a.m?b:a); }
    const lows=[]; for(let c=best.c0;c<=best.c1;c++) if(low[c]>=0) lows.push(low[c]);
    lows.sort((a,b)=>a-b); const feet=lows[Math.floor(lows.length*0.9)]||lows[lows.length-1];
    const sc=scaleAt(feet), ya=Math.round(feet-BAND[1]*sc), yb=Math.round(feet-BAND[0]*sc);
    // avant du corps au dixième de pixel : sur chaque ligne de la bande, premier pixel « joueur » en venant de l'avant,
    // affiné entre ce pixel et son voisin extérieur selon l'écart au fond
    const dif=(x,y)=>{ const k=(y*Wd+x)*4; return (Math.abs(d[k]-bg[k])+Math.abs(d[k+1]-bg[k+1])+Math.abs(d[k+2]-bg[k+2]))/3; };
    let front=NaN;
    const xa=Math.max(1,roi.x0+st*best.c0-3), xb=Math.min(Wd-2,roi.x0+st*best.c1+3);
    for(let y=Math.max(0,ya);y<=Math.min(P.h-1,yb);y++){
      for(let s=0;s<=xb-xa;s++){
        const x= dir>0? xb-s : xa+s, v=dif(x,y);
        if(v>DIFF){ const o=dif(x+dir,y), u= v>o? Math.min(1,Math.max(0,(v-DIFF)/(v-o))) : 0, fx=x+dir*u;
          if(!isFinite(front) || dir*(fx-front)>0) front=fx; break; }
      }
    }
    if(!isFinite(front)) return null;
    return {x:cx(best), feet, sc, front, ya, yb};
  }

  function draw(img){
    if(img instanceof ImageData) cx.putImageData(img,0,0); else if(img) cx.drawImage(img,0,0,cv.width,cv.height);
    const d=dists(), lw=Math.max(1.5, cv.width/320);
    cx.lineWidth=lw; cx.font=`700 ${Math.round(cv.width/34)}px Montserrat, system-ui, sans-serif`;
    for(let i=0;i<d.length;i++){
      const p=P.taps[2*i], q=P.taps[2*i+1];
      for(const r of [p,q]) if(r){ cx.fillStyle="#2E7CF6"; cx.beginPath(); cx.arc(r.x,r.y,lw*3,0,7); cx.fill(); cx.strokeStyle="#fff"; cx.stroke(); }
      if(p&&q){ cx.strokeStyle="rgba(46,124,246,.9)"; cx.beginPath(); cx.moveTo(p.x,p.y); cx.lineTo(q.x,q.y); cx.stroke();
        cx.fillStyle="#fff"; cx.fillText(`${d[i]} m`, Math.max(p.x,q.x)+6, Math.max(p.y,q.y)); }
    }
  }
  /* le doigt n'est pas précis au pixel : on recale le point sur la base de la coupelle la plus proche
     (tache de couleur différente du terrain autour du point touché) */
  function snapCone(x0, y0){
    const R=Math.round(P.w/32), d=P.bg, Wd=P.w, xs=[], ys=[];
    const xa=Math.max(0,Math.round(x0-R)), xb=Math.min(Wd-1,Math.round(x0+R)), ya=Math.max(0,Math.round(y0-R)), yb=Math.min(P.h-1,Math.round(y0+R));
    const med=c=>{ const v=[]; for(let y=ya;y<=yb;y+=2) for(let x=xa;x<=xb;x+=2) v.push(d[(y*Wd+x)*4+c]); v.sort((a,b)=>a-b); return v[v.length>>1]; };
    const m=[med(0),med(1),med(2)], on=new Uint8Array((xb-xa+1)*(yb-ya+1));
    for(let y=ya;y<=yb;y++) for(let x=xa;x<=xb;x++){ const k=(y*Wd+x)*4; if(Math.abs(d[k]-m[0])+Math.abs(d[k+1]-m[1])+Math.abs(d[k+2]-m[2])>90) on[(y-ya)*(xb-xa+1)+(x-xa)]=1; }
    // tache reliée au pixel « coupelle » le plus proche du doigt
    let best=-1, bd=1e9; on.forEach((v,i)=>{ if(v){ const x=xa+i%(xb-xa+1), y=ya+Math.floor(i/(xb-xa+1)), dd=(x-x0)**2+(y-y0)**2; if(dd<bd){ bd=dd; best=i; } } });
    if(best<0) return {x:x0, y:y0, snap:false};
    const w=xb-xa+1, seen=new Uint8Array(on.length), st=[best]; seen[best]=1;
    while(st.length){ const i=st.pop(), x=i%w, y=(i/w)|0; xs.push(x); ys.push(y);
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){ const X=x+dx, Y=y+dy, j=Y*w+X; if(X>=0&&Y>=0&&X<w&&Y<on.length/w && on[j] && !seen[j]){ seen[j]=1; st.push(j); } } }
    if(xs.length<4 || xs.length>on.length*0.5) return {x:x0, y:y0, snap:false};
    const ymax=Math.max(...ys), base=xs.filter((_,i)=>ys[i]>=ymax-1);
    return {x:xa+base.reduce((a,b)=>a+b,0)/base.length, y:ya+ymax, snap:true};
  }
  function bgImage(){ return new ImageData(new Uint8ClampedArray(P.bg), P.w, P.h); }
  function tapPrompt(){
    const d=dists(), k=P.taps.length;
    $("spTapRow").hidden=false; $("spUndo").disabled=!k;
    if(k<2*d.length){ $("spGo").hidden=true; setMsg(`Touchez la ${k%2? "2e":"1re"} coupelle de la ligne ${d[k>>1]} m.`); }
    else { $("spGo").hidden=false; setMsg("Vérifiez que chaque trait bleu relie bien les deux coupelles de sa ligne, puis touchez « Mesurer le sprint »."); }
  }
  cv.addEventListener("click", e=>{
    if(!P.bg || P.busy || P.runs.length || P.taps.length>=2*dists().length) return;
    const r=cv.getBoundingClientRect();
    P.taps.push(snapCone((e.clientX-r.left)*cv.width/r.width, (e.clientY-r.top)*cv.height/r.height));
    draw(bgImage()); tapPrompt();
  });
  $("spUndo").onclick=()=>{ if(P.runs.length){ P.runs=[]; $("spRes").innerHTML=""; $("spSave").hidden=true; } P.taps.pop(); draw(bgImage()); tapPrompt(); };

  /* 2e passage : pour chaque image, distance (m) entre l'avant du corps et chaque ligne, à la profondeur du joueur */
  async function measure(){
    const geo=buildGates(); if(!geo) return;
    P.busy=true; $("spProg").hidden=false; $("spGo").hidden=true; setMsg("Mesure image par image…"); holdWake?.();
    const G=geo.G, t=[], sd=G.map(()=>[]), shots=[], feats=[];
    const tmp=document.createElement("canvas"); tmp.width=P.w; tmp.height=P.h; const tx=tmp.getContext("2d");
    let prev=null;
    try{
      await decodeFile(P.file, 0, P.w, P.h, (img,ts,n)=>{
        t.push(ts);
        const r=runnerOf(img.data, geo, prev); if(r) prev=r; feats.push(r);
        G.forEach((g,i)=>{
          const v= r? geo.dir*(r.front-geo.gateX(g,r.feet))/r.sc : NaN;
          const a=sd[i][sd[i].length-1]; sd[i].push(v);
          // image gardée au passage de la ligne (pour vérifier à l'œil)
          if(isFinite(v) && isFinite(a) && a<0 && v>=0 && shots.length<80){
            tx.putImageData(img,0,0);
            tx.strokeStyle="#FF6B35"; tx.lineWidth=2; tx.beginPath(); tx.moveTo(r.front,r.ya); tx.lineTo(r.front,r.yb); tx.stroke();
            tx.strokeStyle="#2E7CF6"; tx.beginPath(); tx.moveTo(g.a.x,g.a.y); tx.lineTo(g.b.x,g.b.y); tx.stroke();
            const rec={g:i, n, blob:null}; shots.push(rec); tmp.toBlob(b=>rec.blob=b, "image/jpeg", 0.85); }
        });
        if(n%10===0) $("spProg").value=0.5+Math.min(0.5, ts/Math.max(1,P.dur||10)/2);
      }, ()=>!P.busy);
    } finally { releaseWake?.(); }
    P.t=t; P.sd=sd; P.shots=shots; P.G=G; P.feats=feats;
    const dt=t.slice(1).map((x,i)=>x-t[i]).filter(v=>v>1e-4).sort((a,b)=>a-b);
    P.fpsDet=(t.length-1)/Math.max(1e-3,t[t.length-1]-t[0]); P.base= dt.length? 1/dt[dt.length>>1] : P.fpsDet;
    P.runs=findRuns();
  }

  // passages d'une ligne : l'avant du corps passe de derrière (<0) à devant (≥0), interpolé entre deux images
  function crossings(v){
    const out=[];
    for(let i=1;i<v.length;i++){
      const a=v[i-1], b=v[i];
      if(isFinite(a)&&isFinite(b)&&a<0&&b>=0&&a>-1.2&&b<1.2){
        // le joueur doit vraiment continuer : encore devant la ligne quelques images plus tard
        let k=i, ok=0, n=0; while(k<v.length && n<6){ if(isFinite(v[k])){ n++; if(v[k]>=-0.05) ok++; } k++; }
        if(ok>=Math.min(4,n)) out.push({i, f:i-1+(-a)/(b-a)});
      }
    }
    return out;
  }
  const tAt=f=>{ const i=Math.floor(f), u=f-i; return P.t[i]+(P.t[Math.min(P.t.length-1,i+1)]-P.t[i])*u; };
  function findRuns(){
    const E=P.sd.map(crossings), runs=[];
    for(const e0 of E[0]){
      const r=[e0]; let ok=true;
      for(let g=1; g<E.length; g++){ const e=E[g].find(x=>x.f>r[g-1].f); if(!e){ ok=false; break; } r.push(e); }
      if(ok && !runs.some(x=>x[x.length-1].f>=r[0].f)) runs.push(r);
    }
    return runs.map(r=>r.map(e=>({f:e.f, i:e.i, t:tAt(e.f)})));
  }
  function captureFps(){ const s=$("spFps").value; return s!=="auto"? +s : (P.autoFps||P.fpsDet); }
  const real=(dt,fps)=> fps>1.5*P.fpsDet ? dt*P.base/fps : dt;
  function guessFps(run){
    if(P.fpsDet>=90) return P.fpsDet;
    const D=P.G[P.G.length-1].d, T=run[run.length-1].t-run[0].t, v=D/T;
    if(v>=3) return P.fpsDet;                                 // vitesse plausible en temps réel
    const target= D<=5? 4.3 : D<=10? 5.6 : 6.2;
    return [120,240].reduce((b,f)=>Math.abs(Math.log(D/real(T,f)/target))<Math.abs(Math.log(D/real(T,b)/target))? f : b);
  }
  function times(run){
    const fps=captureFps(), t0=run[0].t;
    return run.map(e=>real(e.t-t0, fps));
  }

  function renderRes(){
    const box=$("spRes");
    if(!P.runs.length){ box.innerHTML=`<p class="warnbox">Aucun passage complet trouvé sur toutes les lignes. Vérifiez que chaque trait bleu relie les deux coupelles de sa ligne, que le joueur traverse tout le parcours en restant dans l'image (pieds compris) et que le téléphone ne bouge pas.</p>`; $("spSave").hidden=true; return; }
    const run=P.runs[P.sel], T=times(run), fps=captureFps(), slow=$("spFps").value==="auto" && P.autoFps!==P.fpsDet;
    const rows=P.G.map((g,i)=>{ if(!i) return ""; const seg=T[i]-T[i-1], dd=g.d-P.G[i-1].d;
      return `<tr><td><b>${g.d} m</b></td><td><b>${fx(T[i])} s</b></td><td>${fx(seg)} s</td><td>${fx(dd/seg*3.6,1)} km/h</td></tr>`; }).join("");
    const chips= P.runs.length>1 ? `<div class="seg" style="flex-wrap:wrap;margin-bottom:8px">${P.runs.map((r,i)=>`<button type="button" data-run="${i}" aria-pressed="${i===P.sel}">Sprint ${i+1} : ${fx(times(r)[r.length-1])} s</button>`).join("")}</div>` : "";
    const big=P.G.slice(1).map((g,i)=>`<div class="stat"><b>${fx(T[i+1])} s</b><span>0–${g.d} m</span></div>`).join("");
    box.innerHTML=chips+`<div class="sum" style="grid-template-columns:repeat(${Math.min(3,P.G.length-1)},1fr)">${big}</div>
      <table class="ptab" style="width:100%;margin-top:10px;font-size:13px"><tr><th>Ligne</th><th>Temps</th><th>Depuis la ligne d'avant</th><th>Vitesse</th></tr>${rows}</table>
      <p class="note" style="margin-top:8px">Cadence ${Math.round(fps)} i/s${slow?" (ralenti détecté)":""} · précision d'environ ±${fx(Math.max(0.01,1/fps),2)} s par ligne.</p>
      ${slow? `<div class="warnbox">Ralenti exporté par l'iPhone : la cadence réelle n'est plus dans le fichier. L'app a choisi <b>${P.autoFps} i/s</b> d'après la vitesse de course. Si les temps vous paraissent faux, changez :
        <div class="seg" style="margin-top:8px">${[120,240].map(f=>`<button type="button" data-slo="${f}" aria-pressed="${P.autoFps===f}">${f} i/s</button>`).join("")}</div></div>` : ""}
      ${fps<100? `<p class="warnbox">Vidéo à ${Math.round(fps)} images/s : filmez en ralenti (240 i/s) pour une précision proche des cellules.</p>`:""}
      <div class="lbl" style="margin-top:10px">Vérifier un passage</div>
      <div class="seg" style="flex-wrap:wrap">${P.G.map((g,i)=>`<button type="button" data-shot="${i}">${g.d} m</button>`).join("")}</div>`;
    $("spSave").hidden=false;
    box.querySelectorAll("[data-run]").forEach(b=>b.onclick=()=>{ P.sel=+b.dataset.run; renderRes(); });
    box.querySelectorAll("[data-slo]").forEach(b=>b.onclick=()=>{ P.autoFps=+b.dataset.slo; renderRes(); });
    box.querySelectorAll("[data-shot]").forEach(b=>b.onclick=()=>showShot(+b.dataset.shot));
  }
  async function showShot(g){
    const e=P.runs[P.sel][g], s=P.shots.filter(x=>x.g===g && x.blob).sort((a,b)=>Math.abs(a.n-e.i)-Math.abs(b.n-e.i))[0];
    if(!s){ draw(bgImage()); return; }
    const bm=await createImageBitmap(s.blob); draw(bm); bm.close?.();
    cv.scrollIntoView({behavior:"smooth",block:"center"});
  }

  async function analyze(file){
    if(!file) return;
    P.busy=false; await new Promise(r=>setTimeout(r,30));
    Object.assign(P,{file, busy:true, taps:[], runs:[], sel:-1, shots:[], bg:null, autoFps:0});
    $("spWork").hidden=false; $("spRes").innerHTML=""; $("spSave").hidden=true; $("spTapRow").hidden=true; $("spProg").hidden=false; $("spProg").value=0;
    $("spWork").scrollIntoView({behavior:"smooth",block:"start"});
    try{
      setMsg("Chargement de la vidéo…");
      const sz=await videoSize(file); P.w=sz.w; P.h=sz.h; cv.width=P.w; cv.height=P.h;
      setMsg("Préparation de l'image du terrain (sans joueur)…"); holdWake?.();
      const r=await background(); releaseWake?.(); if(!P.busy) return;
      P.bg=r.bg; P.dur=r.t.length? r.t[r.t.length-1] : 0;
      if(r.t.length<20){ setMsg("Vidéo trop courte ou illisible.", true); return; }
      $("spProg").hidden=true; P.busy=false;
      draw(bgImage()); tapPrompt();
    }catch(e){ console.warn(e); P.busy=false; setMsg("Lecture impossible : "+(e.message||e)+". Essayez avec Chrome ou Safari à jour.", true); reportErr?.(e); }
  }
  $("spGo").onclick=async()=>{
    try{
      await measure(); P.busy=false; $("spProg").hidden=true;
      if(P.runs.length){ P.sel=P.runs.length-1; P.autoFps=guessFps(P.runs[P.sel]); }
      $("spFpsAuto").textContent= P.autoFps? `Auto (${Math.round(P.autoFps)} i/s${P.autoFps!==P.fpsDet?", ralenti":""})` : "Auto";
      setMsg(P.runs.length? "Touchez une distance sous « Vérifier un passage » pour voir l'image où l'avant du corps (trait orange) atteint la ligne." : "", false);
      renderRes(); draw(bgImage());
      if(P.runs.length){ const T=times(P.runs[P.sel]); say(P.G.slice(1).map((g,i)=>`${g.d} mètres : ${fx(T[i+1]).replace(","," virgule ")}`).join(". ")+".", true); }
    }catch(e){ console.warn(e); P.busy=false; $("spProg").hidden=true; setMsg("Mesure impossible : "+(e.message||e), true); reportErr?.(e); }
  };

  function renderList(){
    const list=S.sprints||[], box=$("spList"); $("spHistWrap").hidden=!list.length; box.textContent="";
    list.forEach(s=>{
      const w=document.createElement("div"); w.className="hwrap";
      const r=document.createElement("div"); r.className="hrow"; r.style.cursor="default";
      r.innerHTML=`<span><b>${s.dists.slice(1).map((d,i)=>`${d} m ${fx(s.times[i+1])} s`).join(" · ")}</b><br><span class="sub">${fmtDate(s.date)} · ${Math.round(s.fps)} i/s</span></span><span></span>`;
      const x=document.createElement("button"); x.type="button"; x.className="hx"; x.textContent="✕"; x.setAttribute("aria-label","Supprimer ce sprint");
      x.onclick=()=>{ if(!x.classList.contains("arm")){ x.classList.add("arm"); x.textContent="Supprimer"; setTimeout(()=>{ x.classList.remove("arm"); x.textContent="✕"; },3500); return; }
        S.sprints=S.sprints.filter(y=>y.id!==s.id); save(); renderList(); };
      w.appendChild(r); w.appendChild(x); box.appendChild(w);
    });
  }
  $("spSave").onclick=()=>{
    const run=P.runs[P.sel]; if(!run) return;
    const s={id:"sp"+Date.now(), date:Date.now(), dists:P.G.map(g=>g.d), times:times(run).map(x=>+x.toFixed(3)), fps:captureFps()};
    S.sprints.unshift(s); S.sprints=S.sprints.slice(0,300); save(); renderList();
    $("spSave").hidden=true; say("Sprint enregistré.", true);
  };
  document.querySelectorAll("#spDist button[data-d]").forEach(b=>b.onclick=()=>{
    if(P.taps.length && P.bg){ setMsg("Changez les distances avant d'importer la vidéo, ou réimportez-la.", true); return; }
    const on=b.getAttribute("aria-pressed")!=="true"; if(!on && dists().length<=2) return;
    b.setAttribute("aria-pressed", String(on));
  });
  $("spFps").onchange=()=>{ if(P.runs.length) renderRes(); };
  $("spLib").addEventListener("change", e=>{ const f=e.target.files[0]; e.target.value=""; analyze(f); });
  $("spCam").addEventListener("change", e=>{ const f=e.target.files[0]; e.target.value=""; analyze(f); });
  window.sprintEnter=()=>renderList();
  window.sprintLeave=()=>{ P.busy=false; };
  window.__sprint=P;
  renderList();
})();
