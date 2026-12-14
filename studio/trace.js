/* 本地读图。只从像素提取轴向的长色带，不给图片套用模板。 */
(function (root) {
  'use strict';
  function detect(data, width, height, placement) {
    const unit = Math.max(width, height);
    const minLen = Math.max(14, Math.round(unit * .065));
    const gap = Math.max(1, Math.round(unit * .0025));
    const ink = new Uint8Array(width * height);
    let dark = 0;
    for (let i = 0; i < ink.length; i++) {
      const p = 4 * i;
      ink[i] = data[p + 3] > 125 && data[p] * .3 + data[p + 1] * .6 + data[p + 2] * .1 < 154;
      dark += ink[i];
    }
    if (dark > .48 * ink.length || !dark) return [];
    function bands(vertical) {
      const n = vertical ? height : width, m = vertical ? width : height;
      const all = [];
      for (let k = 0; k < m; k++) {
        let a = -1, b = -1;
        for (let j = 0; j <= n; j++) {
          const isInk = j < n && ink[vertical ? j * width + k : k * width + j];
          if (isInk) { if (a < 0) a = j; b = j; }
          if (a < 0 || (j < n && j - b <= gap)) continue;
          if (b - a >= minLen) {
            // 延续上一行有较长重合的色带，避免把平行的两段墙连在一起。
            const prev = all.findLast(s => k - s.hi === 1 &&
              Math.min(b,s.b) - Math.max(a,s.a) > .72 * Math.max(b-a,s.b-s.a));
            if (prev) {
              prev.hi = k; prev.a = Math.min(a,prev.a); prev.b = Math.max(b,prev.b);
            } else all.push({a,b,lo:k,hi:k});
          }
          a = b = -1;
        }
      }
      const lines = all.filter(s => s.hi - s.lo + 1 <= .055 * unit);
      const thick = lines.filter(s => s.hi - s.lo + 1 >= Math.max(2, unit * .0026));
      const filtered = thick.length >= 2 ? thick : lines;
      const merged = [];
      for (const s of filtered) {
        const prev = merged.findLast(t => s.lo - t.hi < unit * .018 && s.hi - t.lo < unit * .038 &&
          Math.min(s.b,t.b) - Math.max(s.a,t.a) > .82 * Math.max(s.b-s.a,t.b-t.a));
        if (prev) {
          prev.hi = s.hi; prev.a = Math.min(prev.a,s.a); prev.b = Math.max(prev.b,s.b);
        } else merged.push({...s});
      }
      // b 是最后一个着色像素。统一到右开区间后，两个墙端之间恰好是空白像素数。
      return merged.map(s=>({...s,b:s.b+1,center:(s.lo+s.hi+1)/2, thick:s.hi-s.lo+1,vertical}));
    }
    const hs = bands(false), vs = bands(true);
    const lines = [];
    for (const [parallel, perpendicular] of [[hs,vs],[vs,hs]]) {
      for (const line of parallel) {
        const tol = Math.max(unit * .013, line.thick);
        const crosses = perpendicular.filter(t => t.a - tol <= line.center && t.b + tol >= line.center &&
          t.center >= line.a - tol && t.center <= line.b + tol);
        if (!crosses.length && (line.b - line.a < unit * .25 || line.thick < 3)) continue;
        for (const end of ['a','b']) {
          const candidates = crosses.map(t=>t.center).sort((a,b)=>Math.abs(a-line[end])-Math.abs(b-line[end]));
          if (Math.abs(candidates[0] - line[end]) <= tol) line[end] = candidates[0];
        }
        lines.push(line);
      }
    }
    if (lines.length > 280) return [];
    const sx = placement.w / width, sy = placement.h / height;
    const x = px => Math.round(placement.x + px * sx), y = py => Math.round(placement.y + py * sy);
    return lines.map(({a,b,center:c,vertical,thick}) => [
      ...(vertical ? [x(c),y(a),x(c),y(b)] : [x(a),y(c),x(b),y(c)]),
      'n', Math.round(Math.min(360, Math.max(100,thick * sx)))
    ]);
  }

  function raster(image) {
    const canvas = document.createElement('canvas');
    const factor = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const w = canvas.width = Math.max(1, Math.round(image.naturalWidth * factor));
    const h = canvas.height = Math.max(1, Math.round(image.naturalHeight * factor));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image,0,0,w,h);
    return {data:ctx.getImageData(0,0,w,h).data,w,h};
  }
  function fromImage(img,placement){
    const {data,w,h}=raster(img);
    return detect(data,w,h,placement);
  }

  // 对四种门扇方向分别采样扇边和 90° 圆弧。两者缺一或结果相近时不自动改变方向。
  function readSwing(d,frame,placement){
    const {data,w,h}=frame;
    const kx=w/placement.w,ky=h/placement.h;
    const length=d.len*Math.min(kx,ky);
    if(length<20||!Number.isFinite(length))return null;
    const radius=Math.min(4,Math.max(1,Math.round(length*.025)));
    function mark(x,y){
      x=Math.round((x-placement.x)*kx-.5);
      y=Math.round((y-placement.y)*ky-.5);
      for(let a=Math.max(x-radius,0);a<=Math.min(x+radius,w-1);a++){
        for(let b=Math.max(y-radius,0);b<=Math.min(y+radius,h-1);b++){
          const i=(b*w+a)*4;
          if(data[i+3]>110&&data[i]*.3+data[i+1]*.6+data[i+2]*.1<202)return 1;
        }
      }
      return 0;
    }
    const guesses=[];
    for(const move of [0,1])for(const sign of [1,-1]){
      const hinge=d.h.map((n,i)=>n+move*d.c[i]*d.len);
      const c=d.c.map(n=>move?-n:n),o=d.o.map(n=>sign*n);
      const hit=(along,out)=>mark(hinge[0]+d.len*(c[0]*along+o[0]*out),hinge[1]+d.len*(c[1]*along+o[1]*out));
      let line=0,arc=0;
      for(let i=0;i<28;i++){
        const t=.16+.74*i/27;
        line+=hit(0,t);
        arc+=hit(Math.cos(t*Math.PI/2),Math.sin(t*Math.PI/2));
      }
      guesses.push({h:hinge,c,o,score:(line+arc)/56,line,arc});
    }
    const [best,other]=guesses.sort((a,b)=>b.score-a.score);
    return best.line>=17&&best.arc>=15&&best.score-other.score>.16?{h:best.h,c:best.c,o:best.o}:null;
  }

  // API 的像素原点是图片左上角。编辑器在世界坐标内平移、缩放过底图。
  function toWorld(result, placement) {
    if (!result?.walls?.length || /stub/i.test(result.meta?.engine || '')) {
      throw new Error('未读到有效墙线，保留现有图纸');
    }
    const {x,y} = placement;
    const shift = p => [p[0]+x,p[1]+y];
    const rect = r => [...shift(r), ...shift(r.slice(2))];
    const walls = result.walls.map(w=>[...rect(w),...w.slice(4)]);
    const doors = (result.openings?.doors||[]).map(d=>({...d,h:shift(d.h),rect:rect(d.rect)}));
    const wins = (result.openings?.wins||[]).map(rect);
    const rooms = (result.rooms||[]).map(r=>({...r,poly:r.poly.map(shift),at:r.at ? shift(r.at) : null}));
    return {walls,doors,wins,rooms};
  }
  root.Trace = { detect, fromImage, toWorld, raster, readSwing };
})(globalThis);
