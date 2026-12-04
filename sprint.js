"use strict";
/* Sprint 5 / 10 / 15 m par vidéo : les jalons servent de cellules.
   1. Fond sans joueur (médiane d'images réparties sur la vidéo).
   2. Portes trouvées toutes seules : jalons de couleur vive (jaune, orange/rouge, bleu), regroupés par porte.
      Une porte = la verticale au milieu de ses jalons (téléphone loin et face au parcours).
   3. Image par image : le joueur (différence avec le fond), ses pieds, et l'avant de son buste entre 0,8 et
      1,2 m de haut (comme une cellule à hauteur de hanche ; une main seule ne déclenche pas).
   4. Passage = l'avant du buste atteint la porte, interpolé entre deux images. Le sprint retenu est la suite
      de passages la plus rapide qui franchit toutes les portes dans l'ordre (la marche avant le départ est écartée). */
(function(){
  const W = 960;                 // largeur d'analyse
  const BAND = [0.8, 1.2];       // hauteur du « faisceau » (m)
  const DIFF = 30;
  const P = { file:null, busy:false, w:0, h:0, bg:null, gates:[], manual:false, feats:[], t:[], runs:[], sel:-1, fpsDet:0, base:0, autoFps:0, photos:[] };
  S.sprints ||= [];
  const cv=$("spcv"), cx=cv.getContext("2d");
  const fx=(x,d=2)=>x.toFixed(d).replace(".",",");
  function setMsg(t, bad){ const m=$("spMsg"); m.textContent=t||""; m.hidden=!t; m.className= bad? "warnbox" : "note"; }
  function dists(){ return [0, ...[...document.querySelectorAll("#spDist button[data-d]")].filter(b=>b.getAttribute("aria-pressed")==="true").map(b=>+b.dataset.d)]; }

  async function videoSize(file){
    const v=document.createElement("video"); v.muted=true; v.playsInline=true; v.preload="metadata";
    const url=URL.createObjectURL(file); v.src=url;
    try{ await new Promise((res,rej)=>{ v.onloadedmetadata=res; v.onerror=()=>rej(new Error("format")); setTimeout(()=>rej(new Error("délai")),30000); }); }
    finally{ URL.revokeObjectURL(url); }
    const k=Math.min(1, W/Math.max(v.videoWidth, v.videoHeight));
    return {w:Math.round(v.videoWidth*k), h:Math.round(v.videoHeight*k)};
  }

  /* ---------- 1. fond ---------- */
  async function background(){
    let keep=[], stride=1; const t=[];
    await decodeFile(P.file, 0, P.w, P.h, (img,ts,n)=>{
      t.push(ts);
      if(n%stride===0){ keep.push(new Uint8ClampedArray(img.data)); if(keep.length>36){ keep=keep.filter((_,i)=>i%2===0); stride*=2; } }
      if(n%10===0) $("spProg").value=Math.min(0.3, n/Math.max(1,(P.dur||10)*30)/3);
    }, ()=>!P.busy);
    const K=keep.length, N=P.w*P.h*4, bg=new Uint8ClampedArray(N), a=new Uint8Array(K);
    for(let i=0;i<N;i++){
      if((i&3)===3){ bg[i]=255; continue; }
      for(let k=0;k<K;k++){ const v=keep[k][i]; let j=k; while(j>0 && a[j-1]>v){ a[j]=a[j-1]; j--; } a[j]=v; }
      bg[i]=a[K>>1];
    }
    return {bg, t};
  }

  /* ---------- 2. jalons et portes ---------- */
  function poleMask(d, k){
    const r=d[k], g=d[k+1], b=d[k+2];
    return (r>185 && g>195 && g-b>55 && r-b>40) ||          // jaune fluo
           (r>170 && r-g>70 && r-b>70) ||                    // orange / rouge
           (b>140 && b-r>60 && b-g>25);                      // bleu
  }
  function findPoles(){
    const d=P.bg, Wd=P.w, Hd=P.h, minRun=Math.round(22*Wd/960), cols=new Uint16Array(Wd);
    const m=new Uint8Array(Wd*Hd);
    for(let y=0;y<Hd;y++) for(let x=0;x<Wd;x++) if(poleMask(d,(y*Wd+x)*4)){ m[y*Wd+x]=1; cols[x]++; }
    const groups=[]; let cur=null;
    for(let x=0;x<Wd;x++){ if(cols[x]>=minRun*0.5){ if(cur && x-cur.x1<=2) cur.x1=x; else { cur={x0:x,x1:x}; groups.push(cur); } } }
    const poles=[];
    for(const g of groups){
      if(g.x1-g.x0>Math.max(10, 14*Wd/960)) continue;            // trop large : pas un jalon
      let best=[0,0,0], s=-1, e=-1, gap=0;
      for(let y=0;y<Hd;y++){
        let on=0; for(let x=g.x0;x<=g.x1;x++) if(m[y*Wd+x]){ on=1; break; }
        if(on){ if(s<0) s=y; e=y; gap=0; }
        else if(s>=0 && ++gap>3){ if(e-s>best[0]) best=[e-s,s,e]; s=-1; gap=0; }
      }
      if(s>=0 && e-s>best[0]) best=[e-s,s,e];
      if(best[0]>=minRun) poles.push({x:(g.x0+g.x1)/2, top:best[1], base:best[2]});
    }
    return poles;
  }
  // N portes : on coupe la suite des jalons (triés de gauche à droite) aux N−1 plus grands écarts
  function groupGates(poles, N){
    if(poles.length<N) return null;
    const ps=[...poles].sort((a,b)=>a.x-b.x), gaps=ps.slice(1).map((p,i)=>({i, d:p.x-ps[i].x}));
    const cut=new Set(gaps.sort((a,b)=>b.d-a.d).slice(0,N-1).map(g=>g.i));
    const out=[]; let cur=[];
    ps.forEach((p,i)=>{ cur.push(p); if(cut.has(i) || i===ps.length-1){ out.push(cur); cur=[]; } });
    if(out.length!==N || out.some(g=>g.length>3)) return null;
    // une porte doit être nettement plus étroite que l'écart entre deux portes
    const widths=out.map(g=>g[g.length-1].x-g[0].x), minGap=Math.min(...out.slice(1).map((g,i)=>g[0].x-out[i][out[i].length-1].x));
    if(Math.max(...widths)>0.6*minGap) return null;
    return out.map(g=>mkGate(g));
  }
  function mkGate(ps){ return {x:ps.reduce((s,p)=>s+p.x,0)/ps.length, top:Math.min(...ps.map(p=>p.top)), base:Math.max(...ps.map(p=>p.base)), poles:ps}; }
  // toucher une porte à la main : on se cale sur le jalon le plus proche s'il y en a un
  function tapGate(x, y){
    const near=(P.poles||[]).filter(p=>Math.abs(p.x-x)<P.w/40).sort((a,b)=>Math.abs(a.x-x)-Math.abs(b.x-x));
    if(near.length){ const p=near[0], mates=(P.poles||[]).filter(q=>q!==p && Math.abs(q.x-p.x)<P.w/22); return mkGate([p,...mates]); }
    const h=P.h*0.12; return {x, top:y-h, base:y+h*0.2, poles:[]};
  }
  const pxPerM=()=>{ const g=P.gates, d=dists(); return g.length>1? Math.abs(g[g.length-1].x-g[0].x)/(d[d.length-1]-d[0]) : P.w/20; };

  // porte dessinée comme une vraie porte : les deux repères reliés au sol (le calcul, lui, garde la ligne au milieu des repères)
  function drawGate(c, g, col, lw, X=v=>v, Y=v=>v){
    const ps=(g.poles&&g.poles.length? g.poles : [{x:g.x, top:g.top, base:g.base}]).slice().sort((a,b)=>a.x-b.x);
    const a=ps[0], b=ps[ps.length-1], half=ps.length>1? 0 : 0.25*(P.sc||pxPerM());
    c.save(); c.lineCap="round"; c.strokeStyle=col;
    c.lineWidth=lw*1.6; c.beginPath(); c.moveTo(X(a.x-half), Y(a.base)); c.lineTo(X(b.x+half), Y(b.base)); c.stroke();
    c.lineWidth=lw; c.globalAlpha=0.9; for(const q of ps){ c.beginPath(); c.moveTo(X(q.x), Y(q.top)); c.lineTo(X(q.x), Y(q.base)); c.stroke(); }
    c.globalAlpha=1; c.fillStyle=col; for(const q of [a,b]){ c.beginPath(); c.arc(X(q.x), Y(q.base), lw*1.8, 0, 7); c.fill(); }
    c.restore();
  }
  function draw(img, opt={}){
    if(img instanceof ImageData) cx.putImageData(img,0,0); else if(img) cx.drawImage(img,0,0,cv.width,cv.height);
    const lw=Math.max(1.5, cv.width/400), lab=P.gateLab;
    cx.font=`700 ${Math.round(cv.width/40)}px Montserrat, system-ui, sans-serif`; cx.textAlign="center";
    P.gates.forEach((g,i)=>{
      const hot=opt.hot===i;
      cx.strokeStyle= hot? "#FF6B35" : "rgba(46,124,246,.95)"; cx.lineWidth= hot? lw*2 : lw;
      drawGate(cx, g, cx.strokeStyle, cx.lineWidth);
      const txt= lab? `${lab[i]} m` : `porte ${i+1}`;
      cx.fillStyle="rgba(11,18,32,.75)"; const tw=cx.measureText(txt).width+10; cx.fillRect(g.x-tw/2, g.base+10, tw, cv.width/32);
      cx.fillStyle="#fff"; cx.fillText(txt, g.x, g.base+10+cv.width/44);
    });
    cx.textAlign="left";
  }
  const bgImage=()=>new ImageData(new Uint8ClampedArray(P.bg), P.w, P.h);
  function gatePrompt(){
    const N=dists().length; $("spTapRow").hidden=false;
    $("spUndo").textContent= P.manual? "Recommencer les portes" : "Placer les portes à la main";
    if(P.manual && P.gates.length<N){ $("spGo").hidden=true; setMsg(`Touchez la porte ${P.gates.length+1} sur ${N} (au pied du jalon ou au milieu de la porte), dans n'importe quel ordre.`); return; }
    $("spGo").hidden=false;
    setMsg(P.manual? "Portes placées. Touchez « Mesurer le sprint »." : `${N} portes trouvées automatiquement (traits bleus). Si un trait n'est pas sur une porte, touchez « Placer les portes à la main ».`);
  }
  cv.addEventListener("click", e=>{
    if(!P.bg || P.busy || !P.manual || P.gates.length>=dists().length) return;
    const r=cv.getBoundingClientRect(), x=(e.clientX-r.left)*cv.width/r.width, y=(e.clientY-r.top)*cv.height/r.height;
    P.gates.push(tapGate(x,y)); P.gates.sort((a,b)=>a.x-b.x); P.gateLab=null; draw(bgImage()); gatePrompt();
  });
  $("spUndo").onclick=()=>{ P.manual=true; P.gates=[]; P.gateLab=null; P.runs=[]; $("spRes").innerHTML=""; $("spSave").hidden=true; draw(bgImage()); gatePrompt(); };

  /* ---------- 3. le joueur sur chaque image ---------- */
  function runnerOf(d, roi, sc, prev){
    const bg=P.bg, Wd=P.w, st=2;
    const dif=(x,y)=>{ const k=(y*Wd+x)*4; return (Math.abs(d[k]-bg[k])+Math.abs(d[k+1]-bg[k+1])+Math.abs(d[k+2]-bg[k+2]))/3; };
    const nx=Math.floor((roi.x1-roi.x0)/st)+1, cnt=new Uint16Array(nx), low=new Int16Array(nx).fill(-1);
    for(let y=roi.y0;y<=roi.y1;y+=st) for(let c=0;c<nx;c++){ if(dif(roi.x0+c*st,y)>DIFF){ cnt[c]++; low[c]=y; } }
    const blobs=[]; let cur=null, gap=0;
    for(let c=0;c<nx;c++){
      if(cnt[c]>=2){ if(!cur) cur={c0:c,c1:c,m:0}; cur.c1=c; cur.m+=cnt[c]; gap=0; }
      else if(cur && ++gap>3){ blobs.push(cur); cur=null; gap=0; }
    }
    if(cur) blobs.push(cur);
    const minM=0.15*sc*sc/(st*st), cand=blobs.filter(b=>b.m>=minM && (b.c1-b.c0)*st<1.6*sc);
    if(!cand.length) return null;
    const ctr=b=>roi.x0+st*(b.c0+b.c1)/2;
    let best=cand.reduce((a,b)=>b.m>a.m?b:a);
    if(prev){ const near=cand.filter(b=>Math.abs(ctr(b)-prev.x)<1.2*sc); if(near.length) best=near.reduce((a,b)=>b.m>a.m?b:a); }
    const lows=[]; for(let c=best.c0;c<=best.c1;c++) if(low[c]>=0) lows.push(low[c]);
    lows.sort((a,b)=>a-b); const feet=lows[Math.floor(lows.length*0.9)]??lows[lows.length-1];
    const ya=Math.max(0,Math.round(feet-BAND[1]*sc)), yb=Math.min(P.h-1,Math.round(feet-BAND[0]*sc));
    const xa=Math.max(1,roi.x0+st*best.c0-4), xb=Math.min(Wd-2,roi.x0+st*best.c1+4);
    // avant du buste, des deux côtés (le sens de course n'est connu qu'à la fin) : 3e ligne la plus en avant
    const L=[], R=[];
    for(let y=ya;y<=yb;y++){
      for(let x=xb;x>=xa;x--){ const v=dif(x,y); if(v>DIFF){ const o=dif(x+1,y); R.push(x+(v>o? Math.min(1,(v-DIFF)/(v-o)) : 0)); break; } }
      for(let x=xa;x<=xb;x++){ const v=dif(x,y); if(v>DIFF){ const o=dif(x-1,y); L.push(x-(v>o? Math.min(1,(v-DIFF)/(v-o)) : 0)); break; } }
    }
    if(R.length<3 || L.length<3) return null;
    R.sort((a,b)=>b-a); L.sort((a,b)=>a-b);
    return {x:ctr(best), feet, front:[L[2], R[2]], ya, yb};
  }

  async function measure(){
    const sc=pxPerM(), G=P.gates;
    const roi={x0:Math.max(0,Math.floor(G[0].x-2.5*sc)), x1:Math.min(P.w-1,Math.ceil(G[G.length-1].x+2.5*sc)),
               y0:Math.max(0,Math.floor(Math.min(...G.map(g=>g.base))-2.3*sc)), y1:Math.min(P.h-1,Math.ceil(Math.max(...G.map(g=>g.base))+0.5*sc))};
    P.busy=true; $("spProg").hidden=false; $("spGo").hidden=true; setMsg("Mesure image par image…"); holdWake?.();
    const t=[], feats=[]; let prev=null;
    try{
      await decodeFile(P.file, 0, P.w, P.h, (img,ts,n)=>{
        t.push(ts); const r=runnerOf(img.data, roi, sc, prev); if(r) prev=r; feats.push(r);
        if(n%10===0) $("spProg").value=0.3+Math.min(0.5, ts/Math.max(1,P.dur||10)/2);
      }, ()=>!P.busy);
    } finally { releaseWake?.(); }
    P.t=t; P.feats=feats; P.sc=sc;
    const dt=t.slice(1).map((x,i)=>x-t[i]).filter(v=>v>1e-4).sort((a,b)=>a-b);
    P.fpsDet=(t.length-1)/Math.max(1e-3,t[t.length-1]-t[0]); P.base= dt.length? 1/dt[dt.length>>1] : P.fpsDet;
    P.runs=findRuns();
  }

  /* ---------- 4. passages et sprint ---------- */
  const tAt=f=>{ const i=Math.floor(f), u=f-i; return P.t[i]+(P.t[Math.min(P.t.length-1,i+1)]-P.t[i])*u; };
  function runsFor(dir, onset){
    const sc=P.sc, k= dir>0? 1 : 0, order= dir>0? P.gates.map((_,i)=>i) : P.gates.map((_,i)=>P.gates.length-1-i);
    const s=order.map(gi=>P.feats.map(f=>f? dir*(f.front[k]-P.gates[gi].x)/sc : NaN));
    const cross=s.map(v=>{ const out=[];
      for(let i=1;i<v.length;i++){ const a=v[i-1], b=v[i];
        if(isFinite(a)&&isFinite(b)&&a<0&&b>=0&&a>-0.8&&b<0.8){
          // le joueur continue dans le même sens : encore au-delà de la porte juste après
          let j=i, ok=0, n=0; while(j<v.length && n<6){ if(isFinite(v[j])){ n++; if(v[j]>=-0.03) ok++; } j++; }
          if(n && ok>=Math.min(5,n)) out.push({i, f:i-1+(-a)/(b-a)}); } }
      return out; });
    if(onset){
      // départ déjà sur la ligne : le chrono part au premier mouvement vers l'avant (le joueur doit être immobile juste avant)
      const v=s[0], out=[], L=40;
      for(let i=L;i<v.length;i++){
        if(!(v[i]-v[i-L]>0.15) || !(v[i-L]>=-0.05 && v[i-L]<0.9)) continue;
        const w=v.slice(Math.max(0,i-2*L), Math.max(5,i-L)).filter(isFinite).sort((x,y)=>x-y); if(w.length<3) continue;
        const base=w[w.length>>1]; let j=i; while(j>0 && !(v[j]<=base+0.02)) j--;
        if(j>0 && !out.some(o=>Math.abs(o.f-j)<4*L)) out.push({i:j+1, f:j, onset:true});
        i+=4*L;
      }
      cross[0]=out;
    }
    const runs=[];
    for(const e0 of cross[0]){
      const r=[e0]; let ok=true;
      for(let g=1; g<cross.length; g++){ const e=cross[g].find(x=>x.f>r[g-1].f); if(!e){ ok=false; break; } r.push(e); }
      if(ok) runs.push({dir, order, onset:!!r[0].onset, ev:r.map(e=>({f:e.f, i:e.i, t:tAt(e.f)}))});
    }
    return runs;
  }
  function findRuns(){
    // sprint = suite complète la plus rapide ; les passages lents (marche pour se placer) sont écartés
    let all=[...runsFor(1), ...runsFor(-1)];
    if(!all.length) all=[...runsFor(1,true), ...runsFor(-1,true)];
    all=all.map(r=>({...r, T:r.ev[r.ev.length-1].t-r.ev[0].t}));
    all.sort((a,b)=>a.T-b.T);
    const keep=[]; for(const r of all){ if(keep.some(k=>!(r.ev[r.ev.length-1].f<k.ev[0].f || r.ev[0].f>k.ev[k.ev.length-1].f))) continue; if(!keep.length || r.T<2.5*keep[0].T) keep.push(r); }
    return keep.sort((a,b)=>a.ev[0].f-b.ev[0].f);
  }
  function captureFps(){ const s=$("spFps").value; return s!=="auto"? +s : (P.autoFps||P.fpsDet); }
  const real=(dt,fps)=> fps>1.5*P.fpsDet ? dt*P.base/fps : dt;
  function guessFps(run){
    if(P.fpsDet>=90) return P.fpsDet;
    const d=dists(), D=d[d.length-1]-d[0], T=run.ev[run.ev.length-1].t-run.ev[0].t;
    if(D/T>=3) return P.fpsDet;
    const target= D<=5? 4.3 : D<=10? 5.6 : 6.2;
    return [120,240].reduce((b,f)=>Math.abs(Math.log(D/real(T,f)/target))<Math.abs(Math.log(D/real(T,b)/target))? f : b);
  }
  const times=run=>{ const fps=captureFps(), t0=run.ev[0].t; return run.ev.map(e=>real(e.t-t0, fps)); };

  /* ---------- photos de chaque passage + images pour la vidéo ---------- */
  async function capture(run){
    const want=new Map(); run.ev.forEach((e,k)=>{ const i=Math.round(e.f); want.set(i,[...(want.get(i)||[]),k]); });
    const fps=captureFps(), slow=fps>1.5*P.fpsDet ? P.base/fps : 1;
    // séquence vidéo : de 0,4 s (réel) avant la ligne 0 à 0,4 s après l'arrivée
    const pad=Math.round(0.4/(slow*(1/P.base))), i0=Math.max(0, run.ev[0].i-pad), i1=Math.min(P.t.length-1, run.ev[run.ev.length-1].i+pad);
    P.clip={i0, i1, jpg:[]}; P.photos=[];
    const c=document.createElement("canvas"); c.width=P.w; c.height=P.h; const g=c.getContext("2d");
    const sc=P.sc, Wc=Math.round(3.2*sc), Hc=Math.round(2.8*sc), pend=[];
    let n=0;
    await decodeFile(P.file, 0, P.w, P.h, img=>{
      if(n>=i0 && n<=i1){ g.putImageData(img,0,0); const k=n-i0; pend.push(new Promise(res=>c.toBlob(b=>{ P.clip.jpg[k]=b; res(); },"image/jpeg",0.82))); }
      const ks=want.get(n);
      if(ks) for(const k of ks){
        const gi=run.order[k], gt=P.gates[gi], f=P.feats[n];
        const ph=document.createElement("canvas"); ph.width=Wc*2; ph.height=Hc*2; const p=ph.getContext("2d");
        const sx=Math.max(0,Math.min(P.w-Wc, gt.x-Wc/2)), sy=Math.max(0,Math.min(P.h-Hc, gt.base-2.3*sc));
        const tmp=document.createElement("canvas"); tmp.width=P.w; tmp.height=P.h; tmp.getContext("2d").putImageData(img,0,0);
        p.drawImage(tmp, sx, sy, Wc, Hc, 0, 0, Wc*2, Hc*2);
        const X=x=>(x-sx)*2, Y=y=>(y-sy)*2;
        drawGate(p, gt, "#2E7CF6", 4, X, Y);
        p.strokeStyle="rgba(46,124,246,.7)"; p.lineWidth=2; p.setLineDash([8,8]); p.beginPath(); p.moveTo(X(gt.x),0); p.lineTo(X(gt.x),Hc*2); p.stroke(); p.setLineDash([]);
        if(f){ const fr=f.front[run.dir>0?1:0]; p.strokeStyle="#FF6B35"; p.lineWidth=4; p.beginPath(); p.moveTo(X(fr),Y(f.ya)); p.lineTo(X(fr),Y(f.yb)); p.stroke(); }
        P.photos[k]=ph;
      }
      n++;
    }, ()=>n>Math.max(i1, ...want.keys()) || !P.busy);
    await Promise.all(pend);
  }
  function labelPhoto(k, txt){
    const ph=P.photos[k]; if(!ph) return null;
    const o=document.createElement("canvas"); o.width=ph.width; o.height=ph.height; const p=o.getContext("2d"); p.drawImage(ph,0,0);
    const fs=Math.round(o.width/12); p.font=`800 ${fs}px Montserrat, system-ui, sans-serif`;
    const tw=p.measureText(txt).width; p.fillStyle="rgba(11,18,32,.8)"; p.fillRect(8,8,tw+fs*0.8,fs*1.5); p.fillStyle="#fff"; p.fillText(txt, 8+fs*0.4, 8+fs*1.1);
    return o;
  }

  /* ---------- export de la vidéo avec le chrono ---------- */
  async function exportVideo(btn){
    const run=P.runs[P.sel]; if(!run || !P.clip?.jpg?.length) return;
    if(!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream){ setMsg("Ce navigateur ne sait pas enregistrer de vidéo. Essayez avec Safari ou Chrome à jour.", true); return; }
    const T=times(run), d=P.labels, fps=captureFps(), slow=fps>1.5*P.fpsDet;
    const out=document.createElement("canvas"); out.width=P.w; out.height=P.h; const o=out.getContext("2d");
    const stream=out.captureStream(0), track=stream.getVideoTracks()[0];
    const mime=["video/mp4;codecs=avc1","video/mp4","video/webm;codecs=vp9","video/webm"].find(m=>MediaRecorder.isTypeSupported?.(m))||"";
    const rec=new MediaRecorder(stream, mime? {mimeType:mime, videoBitsPerSecond:6e6} : undefined), chunks=[];
    rec.ondataavailable=e=>{ if(e.data.size) chunks.push(e.data); };
    const done=new Promise(r=>rec.onstop=r);
    rec.start(); btn.disabled=true;
    const fsz=Math.round(P.w/26);
    for(let k=0;k<P.clip.jpg.length;k++){
      const b=P.clip.jpg[k]; if(!b) continue;
      const bm=await createImageBitmap(b); o.drawImage(bm,0,0); bm.close?.();
      const i=P.clip.i0+k, now=real(P.t[i]-run.ev[0].t, fps);
      // portes
      run.order.forEach((gi,j)=>{ const g=P.gates[gi], passed=i>=run.ev[j].f, flash=passed && i-run.ev[j].f<(slow?12:4);
        o.strokeStyle= flash? "#FF6B35" : passed? "rgba(255,107,53,.75)" : "rgba(46,124,246,.9)"; o.lineWidth= flash? 5 : 3;
        drawGate(o, g, o.strokeStyle, o.lineWidth);
        o.font=`700 ${Math.round(fsz*0.7)}px Montserrat, system-ui, sans-serif`; o.textAlign="center"; o.fillStyle="#fff"; o.fillText(`${d[j]} m`, g.x, g.base+fsz); o.textAlign="left"; });
      // chrono et temps de passage
      const lines=[`${fx(Math.max(0, Math.min(now, T[T.length-1])))} s`];
      run.ev.forEach((e,j)=>{ if(j && i>=e.f) lines.push(`${d[j]} m : ${fx(T[j])} s`); });
      o.font=`800 ${fsz}px Montserrat, system-ui, sans-serif`;
      const bw=Math.max(...lines.map((l,j)=>{ o.font=`${j?700:800} ${j?Math.round(fsz*0.7):fsz}px Montserrat, system-ui, sans-serif`; return o.measureText(l).width; }))+fsz;
      o.fillStyle="rgba(11,18,32,.78)"; o.fillRect(12,12,bw, fsz*1.5+(lines.length-1)*fsz*0.95);
      lines.forEach((l,j)=>{ o.font=`${j?700:800} ${j?Math.round(fsz*0.7):fsz}px Montserrat, system-ui, sans-serif`; o.fillStyle= j? "#F5F7FA" : (i>=run.ev[run.ev.length-1].f? "#FF6B35" : "#fff"); o.fillText(l, 12+fsz*0.5, 12+fsz*1.1+j*fsz*0.95); });
      if(slow){ o.font=`600 ${Math.round(fsz*0.55)}px Montserrat, system-ui, sans-serif`; o.fillStyle="rgba(255,255,255,.8)"; o.fillText(`ralenti ×${Math.round(fps/30)}`, 12, P.h-14); }
      track.requestFrame?.();
      btn.textContent=`Création de la vidéo… ${Math.round(100*k/P.clip.jpg.length)} %`;
      await new Promise(r=>setTimeout(r, 1000/30));
    }
    rec.stop(); await done; track.stop();
    const type=rec.mimeType||mime||"video/webm", ext=type.includes("mp4")? "mp4" : "webm";
    const file=new File([new Blob(chunks,{type})], `sprint-${new Date().toISOString().slice(0,16).replace(/[:T]/g,"-")}.${ext}`, {type});
    btn.disabled=false; btn.textContent="Enregistrer la vidéo avec les temps";
    try{ if(navigator.canShare?.({files:[file]})){ await navigator.share({files:[file], title:"Sprint"}); return; } }catch(e){ if(e.name==="AbortError") return; }
    const a=document.createElement("a"); a.href=URL.createObjectURL(file); a.download=file.name; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  /* ---------- résultats ---------- */
  function renderRes(){
    const box=$("spRes");
    if(!P.runs.length){ box.innerHTML=`<p class="warnbox">Aucun sprint complet trouvé à travers toutes les portes. Vérifiez que les traits bleus sont bien sur les portes, que le joueur traverse tout le parcours en restant dans l'image et que le téléphone ne bouge pas.</p>`; $("spSave").hidden=true; return; }
    const run=P.runs[P.sel], T=times(run), fps=captureFps(), slow=$("spFps").value==="auto" && P.autoFps!==P.fpsDet, d=P.labels;
    const rows=run.ev.map((e,i)=>{ if(!i) return ""; const seg=T[i]-T[i-1], dd=d[i]-d[i-1];
      return `<tr><td><b>${d[i]} m</b></td><td><b>${fx(T[i])} s</b></td><td>${fx(seg)} s</td><td>${fx(dd/seg*3.6,1)} km/h</td></tr>`; }).join("");
    const chips= P.runs.length>1 ? `<div class="seg" style="flex-wrap:wrap;margin-bottom:8px">${P.runs.map((r,i)=>`<button type="button" data-run="${i}" aria-pressed="${i===P.sel}">Sprint ${i+1} : ${fx(times(r)[r.ev.length-1])} s</button>`).join("")}</div>` : "";
    const big=d.slice(1).map((x,i)=>`<div class="stat"><b>${fx(T[i+1])} s</b><span>0–${x} m</span></div>`).join("");
    box.innerHTML=chips+`<div class="sum" style="grid-template-columns:repeat(${Math.min(3,d.length-1)},1fr)">${big}</div>
      <table class="ptab" style="width:100%;margin-top:10px;font-size:13px"><tr><th>Porte</th><th>Temps</th><th>Depuis la porte d'avant</th><th>Vitesse</th></tr>${rows}</table>
      <p class="note" style="margin-top:8px">Cadence ${Math.round(fps)} i/s${slow?" (ralenti détecté)":""} · précision d'environ ±${fx(Math.max(0.01,1/fps),2)} s par porte si le joueur court au milieu du couloir.</p>
      ${slow? `<div class="warnbox">Ralenti exporté : la cadence réelle n'est plus dans le fichier. L'app a choisi <b>${P.autoFps} i/s</b> d'après la vitesse de course. Si les temps vous paraissent faux, changez :
        <div class="seg" style="margin-top:8px">${[120,240].map(f=>`<button type="button" data-slo="${f}" aria-pressed="${P.autoFps===f}">${f} i/s</button>`).join("")}</div></div>` : ""}
      ${fps<100? `<p class="warnbox">Vidéo à ${Math.round(fps)} images/s : filmez en ralenti (240 i/s) pour une précision proche des cellules.</p>`:""}
      ${run.onset? `<p class="warnbox">Le joueur était déjà sur la première porte au départ : le chrono part à son premier mouvement, pas au passage de la porte. Les temps sont donc un peu plus longs qu'avec des cellules. La prochaine fois, placez-le 30 à 50 cm derrière la première porte.</p>`:""}
      <div class="lbl" style="margin-top:10px">Passage à chaque porte</div>
      <p class="note" style="margin:0 0 6px">En bleu : les deux repères reliés au sol. Pointillés : la ligne de mesure, au milieu des deux repères, comme le faisceau d'une cellule. Trait orange : l'avant du buste à hauteur de hanche.</p>
      <div id="spPhotos" style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px"></div>
      <button type="button" class="primary" id="spVid" style="margin-top:10px;width:100%">Enregistrer la vidéo avec les temps</button>`;
    const ph=$("spPhotos");
    run.ev.forEach((e,k)=>{ const c=labelPhoto(k, `${d[k]} m · ${fx(T[k])} s`); if(!c) return; c.style.width="100%"; c.style.borderRadius="10px"; ph.appendChild(c); });
    $("spSave").hidden=false;
    $("spVid").onclick=()=>exportVideo($("spVid")).catch(e=>{ reportErr?.(e); setMsg("Création de la vidéo impossible : "+(e.message||e), true); $("spVid").disabled=false; $("spVid").textContent="Enregistrer la vidéo avec les temps"; });
    box.querySelectorAll("[data-run]").forEach(b=>b.onclick=async()=>{ P.sel=+b.dataset.run; await prepare(); });
    box.querySelectorAll("[data-slo]").forEach(b=>b.onclick=async()=>{ P.autoFps=+b.dataset.slo; await prepare(); });
  }
  // portes nommées dans le sens de course, puis photos et images de la vidéo pour le sprint choisi
  async function prepare(){
    const run=P.runs[P.sel]; if(!run){ renderRes(); return; }
    const d=dists(); P.labels=d; P.gateLab=P.gates.map((_,gi)=>d[run.order.indexOf(gi)]);
    setMsg("Préparation des photos de passage…"); $("spProg").hidden=false; P.busy=true;
    try{ await capture(run); } finally { P.busy=false; $("spProg").hidden=true; }
    setMsg("Photo de chaque passage ci-dessous. Vous pouvez enregistrer la vidéo du sprint avec les temps.");
    draw(bgImage());
    renderRes();
  }

  async function analyze(file){
    if(!file) return;
    P.busy=false; await new Promise(r=>setTimeout(r,30));
    Object.assign(P,{file, busy:true, gates:[], poles:[], manual:false, runs:[], sel:-1, bg:null, autoFps:0, labels:null, gateLab:null, photos:[], clip:null});
    $("spWork").hidden=false; $("spRes").innerHTML=""; $("spSave").hidden=true; $("spTapRow").hidden=true; $("spProg").hidden=false; $("spProg").value=0;
    $("spWork").scrollIntoView({behavior:"smooth",block:"start"});
    try{
      setMsg("Chargement de la vidéo…");
      const sz=await videoSize(file); P.w=sz.w; P.h=sz.h; cv.width=P.w; cv.height=P.h;
      setMsg("Préparation de l'image du terrain (sans joueur)…"); holdWake?.();
      const r=await background(); releaseWake?.(); if(!P.busy) return;
      P.bg=r.bg; P.dur=r.t.length? r.t[r.t.length-1] : 0;
      if(r.t.length<20){ setMsg("Vidéo trop courte ou illisible.", true); return; }
      P.poles=findPoles(); const g=groupGates(P.poles, dists().length);
      if(g){ P.gates=g; } else { P.manual=true; }
      $("spProg").hidden=true; P.busy=false;
      draw(bgImage()); gatePrompt();
      if(!g) setMsg(`Portes non trouvées automatiquement (${P.poles.length} jalon${P.poles.length>1?"s":""} vu${P.poles.length>1?"s":""}). Touchez chacune des ${dists().length} portes sur l'image.`, true);
    }catch(e){ console.warn(e); P.busy=false; setMsg("Lecture impossible : "+(e.message||e)+". Essayez avec Chrome ou Safari à jour.", true); reportErr?.(e); }
  }
  $("spGo").onclick=async()=>{
    try{
      await measure(); P.busy=false; $("spProg").hidden=true;
      if(!P.runs.length){ renderRes(); setMsg("",false); return; }
      P.sel=P.runs.reduce((b,r,i,a)=>r.T<a[b].T? i : b, 0); P.autoFps=guessFps(P.runs[P.sel]);
      $("spFpsAuto").textContent=`Auto (${Math.round(P.autoFps)} i/s${P.autoFps!==P.fpsDet?", ralenti":""})`;
      await prepare();
      const T=times(P.runs[P.sel]); say(P.labels.slice(1).map((x,i)=>`${x} mètres : ${fx(T[i+1]).replace(","," virgule ")}`).join(". ")+".", true);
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
    const s={id:"sp"+Date.now(), date:Date.now(), dists:P.labels.slice(), times:times(run).map(x=>+x.toFixed(3)), fps:captureFps()};
    S.sprints.unshift(s); S.sprints=S.sprints.slice(0,300); save(); renderList();
    $("spSave").hidden=true; say("Sprint enregistré.", true);
  };
  document.querySelectorAll("#spDist button[data-d]").forEach(b=>b.onclick=()=>{
    if(P.bg){ setMsg("Changez les distances avant d'importer la vidéo, ou réimportez-la.", true); return; }
    const on=b.getAttribute("aria-pressed")!=="true"; if(!on && dists().length<=2) return;
    b.setAttribute("aria-pressed", String(on));
  });
  $("spFps").onchange=()=>{ if(P.runs.length) prepare(); };
  $("spLib").addEventListener("change", e=>{ const f=e.target.files[0]; e.target.value=""; analyze(f); });
  $("spCam").addEventListener("change", e=>{ const f=e.target.files[0]; e.target.value=""; analyze(f); });
  window.sprintEnter=()=>renderList();
  window.sprintLeave=()=>{ P.busy=false; };
  window.__sprint=P;
  renderList();
})();
