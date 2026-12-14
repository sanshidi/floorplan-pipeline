/* 动线只在已确认的同一房间内试走。600 mm 方形探针是布置筛查参数，不能作为规范验算。 */
const Circulation=(()=>{
  'use strict';
  const D=Design,W=WallWorkbench;
  const side=600, half=side/2;
  function gates(s,room){
    const out=[];
    for(const d of s.geometry.openings?.doors||[]){
      const [x,y,u,v]=d.rect;
      const vertical=u-x<v-y;
      const cx=(x+u)/2,cy=(y+v)/2;
      const step=(vertical?u-x:v-y)/2+half+55;
      for(const sign of [1,-1]){
        const px=cx+(vertical?step*sign:0),py=cy+(vertical?0:step*sign);
        if(W.containsPoint(room.poly,px,py)){
          out.push({x:px,y:py,cx,cy,entry:d.entry,len:d.len});
          break;
        }
      }
    }
    return out.sort((a,b)=>Number(!!b.entry)-Number(!!a.entry));
  }

  function prepare(s,room){
    const doors=gates(s,room);
    if(doors.length<2||doors.length>50||room.poly.length>250)return null;
    const [l,t,r,b]=D.bounds(room.poly);
    const step=Math.max(110,Math.ceil(Math.max(r-l,b-t)/76));
    const cols=Math.max(1,Math.floor((r-l-side-2)/step)+1);
    const rows=Math.max(1,Math.floor((b-t-side-2)/step)+1);
    const size=cols*rows,x0=(l+r-(cols-1)*step)/2,y0=(t+b-(rows-1)*step)/2;
    const at=i=>[x0+i%cols*step,y0+Math.floor(i/cols)*step];
    const cut=(grid,box)=>{
      const x=Math.max(0,Math.ceil((box[0]-half-x0)/step)),y=Math.max(0,Math.ceil((box[1]-half-y0)/step));
      const ex=Math.min(cols-1,Math.floor((box[2]+half-x0)/step)),ey=Math.min(rows-1,Math.floor((box[3]+half-y0)/step));
      if(x>ex||y>ey)return;
      for(let j=y;j<=ey;j++)grid.fill(0,j*cols+x,j*cols+ex+1);
    };
    const open=new Uint8Array(size);
    for(let i=0;i<size;i++){
      const [x,y]=at(i);
      open[i]=D.fits(room,[x-half,y-half,x+half,y+half])?1:0;
    }
    for(const f of s.furniture)if(!D.canCover(f))cut(open,D.rect(f));
    const nearest=doors.map(d=>{
      const list=[];
      for(let i=0;i<size;i++){
        if(!open[i])continue;
        const [x,y]=at(i),cost=Math.hypot(x-d.x,y-d.y);
        if(cost<=step*1.45)list.push({i,cost});
      }
      return list.sort((a,b)=>a.cost-b.cost).map(o=>o.i);
    });
    const check=(extra=[],trace=false)=>{
      const grid=open.slice();
      extra.forEach(box=>cut(grid,box));
      const starts=nearest.map(list=>list.find(i=>grid[i]));
      if(starts.includes(undefined)||doors.some(d=>d.len<side))return {pass:false,paths:[]};
      const seen=new Int32Array(size).fill(-1),queue=new Int32Array(size);
      let head=0,end=0;
      const push=(to,from)=>{
        if(grid[to]&&seen[to]===-1){seen[to]=from;queue[end++]=to;}
      };
      push(starts[0],starts[0]);
      while(head<end){
        const p=queue[head++];
        if(p%cols>0)push(p-1,p);
        if(p%cols<cols-1)push(p+1,p);
        push(p-cols,p);push(p+cols,p);
      }
      const pass=starts.every(i=>seen[i]!==-1);
      const paths=[];
      if(trace)for(let j=1;j<doors.length;j++){
        let i=starts[j];
        if(seen[i]===-1)continue;
        const line=[[doors[j].cx,doors[j].cy]];
        while(i!==starts[0]){line.push(at(i));i=seen[i];}
        line.push(at(starts[0]),[doors[0].cx,doors[0].cy]);
        paths.push(line);
      }
      return {pass,paths};
    };
    return {doors,check};
  }
  function audit(s,draw=false){
    if(!D.isMeasured(s)||s.design.dirty||s.design.review)return [];
    return D.usable(s).flatMap(room=>{
      const solver=prepare(s,room);
      return solver?[{room,doors:solver.doors,...solver.check([],draw)}]:[];
    });
  }
  return {side,prepare,audit};
})();
