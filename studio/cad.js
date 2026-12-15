/* 可编辑的二维 DXF 会审底图。模型空间一单位为一毫米。
   业务坐标向下为正，输出时只做一次 Y 轴翻转。全部图元从同一快照读取。 */
const Cad=(()=>{
  'use strict';
  const D=Design,W=WallWorkbench;
  // 负色号按 DXF 约定默认关闭该图层。关闭面积边界、材质和物件名以便核对点号。
  const layers={
    '0':7,'A-WALL':7,'A-LOW':8,'A-REVIEW':1,'A-DOOR':32,'A-WINDOW':151,'A-SILL':9,
    'A-ROOM':-94,'A-ROOM-NAME':92,'A-FINISH':-84,'I-FIXTURE':8,'I-FURN':9,
    'I-EQUIP':144,'I-ITEM-NAME':-8,'E-POINT':30,'E-ID':7,'E-CONTROL':112,'N-NOTE':7
  };
  const ready=s=>!!s.geometry?.walls?.length&&D.isMeasured(s);
  const needsReview=s=>!!(s.design.dirty||s.design.review||!s.geometry.rooms.length||
    s.geometry.openings?.doors?.some(v=>v._heuristic)||s.demolished?.length);
  const coord=n=>{
    if(!Number.isFinite(n))throw new Error('图纸含无效坐标，请检查尺寸。');
    return String(+n.toFixed(5));
  };
  const clean=t=>String(t).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g,' ')
    .replace(/\\/g,'／').replace(/%%/g,'％％').trim().slice(0,75);
  const rect=([x,y,u,v])=>[[x,y],[u,y],[u,v],[x,v]];
  const color={outlet:22,appliance:212,switch:112,light:40,network:152,tv:174};

  // 线段进入文字范围时，对这个候选位置降权。
  function crosses(rect,[a,b]){
    let lo=0,hi=1;
    for(const k of [0,1]){
      const diff=b[k]-a[k];
      if(!diff){if(a[k]<rect[k]||a[k]>rect[k+2])return false;continue;}
      const u=(rect[k]-a[k])/diff,v=(rect[k+2]-a[k])/diff;
      lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
      if(hi<lo)return false;
    }
    return true;
  }
  function file(s){
    if(!ready(s))throw new Error('请先补齐墙线并标定实际长度，再导出毫米制底图。');
    const g=s.geometry,d=s.design;
    const {doors=[],slides=[],wins=[],bayLintels=[]}=g.openings||{};
    const box=W.bboxOfWalls(g.walls);
    const out=[];
    const put=(...pairs)=>{for(const v of pairs)out.push(typeof v==='number'?coord(v):v);};
    const xy=([x,y],k=10)=>[k,x,k+10,-y];
    const xyz=(p,k=10)=>[...xy(p,k),k+20,0];
    let handle=1;
    const id=()=>(handle++).toString(16).toUpperCase();
    const model=id(),paper=id();
    const section=name=>put(0,'SECTION',2,name);
    const end=()=>put(0,'ENDSEC');
    const table=(type,rows)=>{
      const owner=id();
      put(0,'TABLE',2,type,5,owner,330,'0',100,'AcDbSymbolTable',70,rows.length);
      for(const [sub,data,ref] of rows){
        put(0,type,5,ref||id(),330,owner,100,'AcDbSymbolTableRecord',100,'AcDb'+sub+'TableRecord',...data);
      }
      put(0,'ENDTAB');
    };
    const spaces=[['*Model_Space',model],['*Paper_Space',paper]];
    const entity=(type,layer,sub,aci,owner=model)=>{
      put(0,type,5,id(),330,owner,100,'AcDbEntity',8,layer);
      if(aci)put(62,aci);
      put(100,'AcDb'+sub);
    };
    function line(layer,a,b){
      if(Math.hypot(a[0]-b[0],a[1]-b[1])<.00001)return;
      entity('LINE',layer,'Line');
      put(...xyz(a),...xyz(b,11));
    }
    function poly(layer,points){
      if(points.length<3)return;
      entity('LWPOLYLINE',layer,'Polyline');
      put(90,points.length,70,1);
      for(const p of points)put(...xy(p));
    }
    function circle(layer,p,r,aci){
      entity('CIRCLE',layer,'Circle',aci);
      put(...xyz(p),40,r);
    }
    function text(layer,at,name,height,center=false,style='ZH'){
      const value=clean(name);
      if(!value)return;
      entity('TEXT',layer,'Text');
      put(...xyz(at),40,height,1,value,7,style,72,center?1:0,...xyz(at,11),100,'AcDbText',73,center?2:0);
    }
    // DXF 圆弧以逆时针方向记录，翻转后的短弧连接开门、关门两个方向。
    function door({h,c,o,len,entry,_heuristic}){
      if(len<=0)return;
      const layer=_heuristic?'A-REVIEW':'A-DOOR';
      const tip=[h[0]+len*o[0],h[1]+len*o[1]];
      const inset=p=>[p[0]+40*c[0],p[1]+40*c[1]];
      poly(layer,[h,tip,inset(tip),inset(h)]);
      const angle=v=>(Math.atan2(-v[1],v[0])*180/Math.PI+360)%360;
      let a=angle(c),b=angle(o);
      if((b-a+360)%360>180)[a,b]=[b,a];
      entity('ARC',layer,'Circle');
      put(...xyz(h),40,len,100,'AcDbArc',50,a,51,b);
      if(entry)text(layer,[h[0]+c[0]*len/2-o[0]*255,h[1]+c[1]*len/2-o[1]*255],'入户',125,true);
    }
    const x0=box.x-300,x1=box.x+Math.max(box.w+300,7800),y0=box.y-460,y1=box.y+box.h+1560;
    section('HEADER');
    put(9,'$ACADVER',1,'AC1021',9,'$DWGCODEPAGE',3,'ANSI_936',9,'$INSUNITS',70,4,
      9,'$MEASUREMENT',70,1,9,'$LUNITS',70,2,9,'$LUPREC',70,2,9,'$INSBASE',...xyz([0,0]),
      9,'$EXTMIN',...xyz([x0,y1]),9,'$EXTMAX',...xyz([x1,y0]),9,'$HANDSEED',5,'NEXT');
    end();
    section('TABLES');
    table('VPORT',[['Viewport',[2,'*ACTIVE',70,0,10,0,20,0,11,1,21,1,
      12,(x0+x1)/2,22,-(y0+y1)/2,13,0,23,0,14,10,24,10,15,10,25,10,
      16,0,26,0,36,1,17,0,27,0,37,0,40,Math.max(y1-y0,(x1-x0)/1.6)*1.08,41,1.6,42,50]]]);
    table('LTYPE',['ByBlock','ByLayer','Continuous','Dashed'].map(k=>{
      const dash=k==='Dashed';
      return ['Linetype',[2,k,70,0,3,dash?'_ _ _ _ _':'Solid',72,65,73,dash?2:0,40,dash?220:0,
        ...(dash?[49,140,74,0,49,-80,74,0]:[])]];
    }));
    table('LAYER',Object.entries(layers).map(([name,aci])=>['Layer',[2,name,70,0,62,aci,
      6,['E-CONTROL','A-REVIEW','A-SILL'].includes(name)?'Dashed':'Continuous',370,name==='A-WALL'?45:18]]));
    table('STYLE',[['Standard','arial.ttf'],['ZH','simsun.ttc']].map(([name,font])=>
      ['TextStyle',[2,name,70,0,40,0,41,1,50,0,71,0,42,100,3,font,4,'']]));
    table('APPID',[['RegApp',[2,'ACAD',70,0]]]);
    table('BLOCK_RECORD',spaces.map(([name,ref])=>['Block',[2,name,70,4,280,1,281,0],ref]));
    end();
    section('BLOCKS');
    for(const [name,ref] of spaces){
      entity('BLOCK','0','BlockBegin',0,ref);
      put(2,name,70,0,...xyz([0,0]),3,name,1,'');
      entity('ENDBLK','0','BlockEnd',0,ref);
    }
    end();
    section('ENTITIES');
    const cuts=[...doors,...slides,...wins];
    W.joinedWalls(g.walls).forEach((w,i)=>{
      const layer=s.demolished?.includes('w'+i)?'A-REVIEW':w[4]==='low'?'A-LOW':'A-WALL';
      for(const segment of W.splitAtOpenings(w,cuts))poly(layer,W.wallPolygon(segment));
    });
    for(const r of bayLintels)poly('A-SILL',rect(r));
    for(const [x,y,u,v] of wins){
      poly('A-WINDOW',rect([x,y,u,v]));
      for(const t of [1/3,2/3]){
        const m=x+(u-x)*t,n=y+(v-y)*t;
        if(u-x>=v-y)line('A-WINDOW',[x,n],[u,n]);
        else line('A-WINDOW',[m,y],[m,v]);
      }
    }
    for(const opening of doors)door(opening);
    for(const {rect:[x,y,u,v],v:vertical} of slides){
      const m=(x+u)/2,n=(y+v)/2,w=(u-x)*.55,h=(v-y)*.55;
      const panels=vertical?[[m-45,y,m-5,y+h],[m+5,v-h,m+45,v]]:[[x,n-45,x+w,n-5],[u-w,n+5,u,n+45]];
      for(const r of panels)poly('A-DOOR',rect(r));
    }
    const codes=new Map(d.points.map(p=>[p.id,p]));
    const links=[];
    for(const p of d.points){
      const light=codes.get(p.controls);
      if(p.kind==='switch'&&light?.kind==='light')links.push([[p.x,p.y],[light.x,light.y]]);
    }
    const furnishings=s.furniture.filter(f=>f.type!=='rug').map(D.rect),used=[];
    const swingEdges=[];
    for(const {h,c,o,len} of doors){
      const at=a=>h.map((v,i)=>v+(c[i]*Math.cos(a)+o[i]*Math.sin(a))*len);
      for(let i=0;i<12;i++)swingEdges.push([at(i*Math.PI/24),at((i+1)*Math.PI/24)]);
      swingEdges.push([h,at(Math.PI/2)]);
    }
    const penalty=rect=>(links.some(segment=>crosses(rect,segment))?5000:0)+
      (swingEdges.some(segment=>crosses(rect,segment))?3500:0);
    if(!d.dirty)for(const room of g.rooms){
      poly('A-ROOM',room.poly);
      const original=room.at||W.centroid(room.poly),info=s.rooms[room.id]||room;
      const [x,y,u,v]=D.bounds(room.poly);
      const name=D.roomName(s,room),size=Math.max(60,Math.min(156,(u-x)*.74/name.length,(v-y)*.22));
      const best=D.labelPosition(room,{original,size,half:size*(name.length+.4)*.52,inset:size*.8,
        points:d.points,radius:145,used,furnishings,penalty});
      if(best)used.push(best.rect);
      const [cx,cy]=best?[best.x,best.y]:original;
      text('A-ROOM-NAME',[cx,cy],name,size,true);
      const mat=MATS[info.mat]?.name;
      const wall=WALL_FINISHES.find(w=>w.id===info.wall)?.name;
      const ceiling=D.ceilings[info.ceiling||'paint']?.name;
      const detail=(room.counted===false?[mat]:[mat,wall,ceiling]).filter(Boolean).join(' / ');
      if(detail)text('A-FINISH',[cx,cy+size*1.6],detail,Math.max(45,Math.min(100,(u-x)*.8/detail.length)),true);
    }
    const groups=new Map(D.budget(s).lines.map(l=>[l.id,l.group]));
    for(const f of s.furniture){
      const a=f.rot*Math.PI/180,c=Math.cos(a),sin=Math.sin(a);
      const group=groups.get('item-'+f.id);
      const layer=group==='hard'?'I-FIXTURE':group==='equipment'?'I-EQUIP':'I-FURN';
      const corners=rect([-f.w/2,-f.d/2,f.w/2,f.d/2]);
      poly(layer,corners.map(([x,y])=>[f.cx+x*c-y*sin,f.cy+x*sin+y*c]));
      text('I-ITEM-NAME',[f.cx,f.cy],f.name,Math.max(46,Math.min(105,Math.min(f.w,f.d)*.8/(f.name.length||1))),true);
    }
    for(const [[x,y],[u,v]] of links){
      const length=Math.hypot(u-x,v-y);
      // 在圆周处收线，点号和符号中心保留原始位置。
      const k=length>250?125/length:0;
      const a=(u-x)*k,b=(v-y)*k;
      line('E-CONTROL',[x+a,y+b],[u-a,v-b]);
    }
    for(const p of d.points){
      const pos=[p.x,p.y];
      circle('E-POINT',pos,125,color[p.kind]);
      text('E-ID',pos,p.code,Math.min(78,245/p.code.length),true,'Standard');
    }

    // 比例校核段是一条独立 LINE。全局图注不包含项目名、报价、对话、责任人或自定义备注。
    const left=box.x+800,base=box.y+box.h+180;
    line('N-NOTE',[left,base],[left+1000,base]);
    for(const x of [left,left+500,left+1000])line('N-NOTE',[x,base-65],[x,base+65]);
    text('N-NOTE',[left+500,base+185],'1000 mm',103,true,'Standard');
    text('N-NOTE',[left+1370,base+65],'间序  /  方案会审底图    1:1 mm    施工前须复尺并另出专业图纸',137);
    const legend=Object.values(D.kinds).map(k=>k.code+' '+k.name).join('    ');
    text('N-NOTE',[left,base+490],legend,115);
    text('N-NOTE',[left,base+750],'点号对应需求表，虚线 E-CONTROL 仅表示开关控制。CAD 坐标为表中 X、-Y。',115);
    if(needsReview(s))
      text('A-REVIEW',[left,base+1010],'草稿待核。请核实墙体性质、门洞与房间边界。拆改意向须另行鉴定和审批。',111);
    end();put(0,'EOF');
    out[out.indexOf('NEXT')]=id();
    return out.join('\r\n')+'\r\n';
  }
  return {ready,needsReview,file};
})();
