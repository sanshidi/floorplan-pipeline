/* 设计提案只编辑副本。语义解析、几何求解、费用计算互相独立。 */
const Planner = (() => {
  'use strict';
  const D=Design, W=WallWorkbench;
  const {parse,findRoom,names}=Intent;
  function focusRoom(s,q) {
    if (q.room) return q.room;
    const sorted=D.usable(s).sort((a,b)=>W.polyAreaM2(b.poly)-W.polyAreaM2(a.poly));
    const preference={sleep:/卧|小孩|儿童|子女/,dining:/餐/,office:/客厅|书房/,dualOffice:/书房|客厅/,storage:/卧|客厅|玄关/};
    return sorted.find(r=>(preference[q.intent]||/客厅/).test(D.roomName(s,r)))||sorted[0];
  }
  function furnishing(type,w,d) {
    const it=LIB.flatMap(c=>c.items).find(i=>i[0]===type);
    const f=F(type,it[1],0,0,w||it[2],d||it[3],0,it[4]);
    if (type==='bed') f.name=f.w>=1500?'双人床':'单人床';
    if (type==='sofa') f.name=f.w>2100?'三人沙发':'双人沙发';
    return f;
  }
  const protectedItem=(q,f)=>f.locked||q.protect?.includes(f.type);
  function recolor(f,t) {
    if(f.locked||f.status==='利旧')return;
    if (['sofa','cornersofa','bed','beanbag','baycushion'].includes(f.type))f.color=t.cloth;
    if (['armchair','chair','officechair','barstool'].includes(f.type))f.color=t.accent;
    if (['wardrobe','nightstand','desk','table','tvstand','cabinet','shoecab','coffeetable','bookshelf','sidetable','dresser'].includes(f.type))f.color=t.wood;
    if (f.type==='rug') f.color=t.rug;
  }
  function finish(s,q,scope) {
    const theme=D.themes[q.theme], log=[];
    if(!q.noFinish)for (const r of scope) {
      if (r.counted===false)continue;
      const info=s.rooms[r.id], wet=D.isWet(info.name);
      const nextFloor=wet&&q.floor&&!['antislip','tile800','tile600','whiteTile','grayTile','porcelain','terrazzo'].includes(q.floor)?null:q.floor || (theme?(wet?'antislip':q.theme==='cream'&&!/卧/.test(info.name)?'whiteMarble':theme.floor):null);
      const nextWall=q.wall || (theme?(wet?'subway-tile':theme.wall):null);
      const nextTop=q.ceiling || (theme && wet?'aluminum':null);
      for (const [key,value,prefix] of [['mat',nextFloor,'floor-'],['wall',nextWall,'wall-'],['ceiling',nextTop,'ceil-']]) {
        if (value && info[key]!==value) {
          info[key]=value;delete s.design.prices[prefix+r.id];
          if(key==='mat')log.push(MATS[value].name);
          if(key==='wall')log.push(WALL_FINISHES.find(w=>w.id===value).name);
          if(key==='ceiling')log.push(D.ceilings[value].name);
        }
      }
    }
    if(theme) {
      if(!q.noFurniture) for (const f of s.furniture) {
        if(!protectedItem(q,f)&&scope.some(r=>W.containsPoint(r.poly,f.cx,f.cy))) recolor(f,theme);
      }
      if(!q.room)s.design.style=q.theme;
    }
    return [...new Set(log)];
  }

  // 整组试放，旋转家具组并在房间内部搜索。考虑门扇扫掠区、墙边和已有物件。
  function placeGroup(s,r,group,variant=0,anchor=null,extraClearance=0,accept=null) {
    const [x0,y0,x1,y1]=D.bounds(r.poly);
    const blocks=D.clearances(s,r).concat(D.approaches(s));
    const regular=blocks.slice();
    const route=typeof Circulation!=='undefined'&&Circulation.prepare(s,r);
    const tall=['bookshelf','wardrobe','fridge','shower'].includes(group[0].type);
    if(tall)blocks.push(...(s.geometry.openings?.wins||[]));
    if(extraClearance){
      for(const f of s.furniture){
        if(!W.containsPoint(r.poly,f.cx,f.cy)||D.canCover(f))continue;
        const b=D.rect(f);
        if(['desk','bed','officechair','vanity','toilet','wardrobe','sofa','chair'].includes(f.type)){
          const front=[3,0,1,2][Math.round((f.rot+360)%360/90)%4];
          b[front]+=front<2?-extraClearance:extraClearance;
          blocks.push(b);
        }
      }
    }
    if(['bed','table','bookshelf'].includes(group[0].type)){
      // 已放的办公椅面向桌子，新家具不能再占用椅背后 420 mm 拉椅距离。
      for(const f of s.furniture.filter(f=>f.type==='officechair'&&W.containsPoint(r.poly,f.cx,f.cy))){
        const back=[1,2,3,0][Math.round((f.rot+360)%360/90)%4];
        const b=D.rect(f);b[back]+=back<2?-420:420;blocks.push(b);
      }
    }
    const floorItems=group[0].type!=='rug';
    const media=s.furniture.filter(f=>['tvstand','tv'].includes(f.type)&&W.containsPoint(r.poly,f.cx,f.cy)).map(D.rect);
    const slideList=s.geometry.openings?.slides||[];
    let best=null;
    for (const angle of [0,90,180,270]) {
      const a=angle*Math.PI/180,c=Math.round(Math.cos(a)),sn=Math.round(Math.sin(a));
      const prototypes=group.map(f=>({...f,rot:(f.rot+angle)%360,cx:f.cx*c-f.cy*sn,cy:f.cx*sn+f.cy*c}));
      const boxes=prototypes.map(D.rect);
      const extent=[0,1,2,3].map(i=>Math[i<2?'min':'max'](...boxes.map(b=>b[i])));
      const minX=x0+35-extent[0],maxX=x1-35-extent[2],minY=y0+35-extent[1],maxY=y1-35-extent[3];
      if(maxX<minX||maxY<minY)continue;
      const step=Math.max(140,(maxX-minX)/38,(maxY-minY)/38);
      const axis=(lo,hi)=>[lo,hi,(lo+hi)/2,...Array.from({length:Math.floor((hi-lo)/step)},(_,i)=>lo+(i+1)*step)];
      const xs=axis(minX,maxX),ys=axis(minY,maxY);
      for (const x of xs) for (const y of ys) {
        const box=[extent[0]+x,extent[1]+y,extent[2]+x,extent[3]+y];
        if(!D.fits(r,box))continue;
        if(accept&&!accept({...prototypes[0],cx:Math.round(x),cy:Math.round(y)}))continue;
        const actual=boxes.map(([l,t,u,b])=>[l+x,t+y,u+x,b+y]);
        if(floorItems&&actual.some(f=>blocks.some(b=>D.overlap(f,b,55))))continue;
        if(floorItems&&slideList.some(o=>D.obstructsSlide(box,o,blocks)))continue;
        if(extraClearance&&['wardrobe','bookshelf','shoecab'].includes(group[0].type)){
          const front=[3,0,1,2][angle/90],space=box.slice();
          space[front]+=front<2?-extraClearance:extraClearance;
          if(!D.fits(r,space)||regular.some(b=>D.overlap(space,b,15)))continue;
        }
        if(['desk','table'].includes(group[0].type)&&group.length>1){
          if(!chairAccess(r,actual,blocks,angle,group[0].type==='table'))continue;
          if(slideList.some(o=>D.overlap(actual[0],o.rect,190)))continue;
        }
        if(group[0].type==='bed'){
          // 至少一侧留出 520 mm 侧身进出的空间，床头靠墙优先。
          const sides=angle%180?[1,3]:[0,2];
          const accessible=sides.some(i=>{
            const route=box.slice();
            route[(i+2)%4]=route[i];
            route[i]+=i<2?-520:520;
            const k=1-(i%2);
            route[k]+=420;route[k+2]-=220;
            return D.fits(r,route)&&blocks.every(b=>!D.overlap(route,b,10));
          });
          if(!accessible)continue;
        }
        const back=[y-minY,maxX-x,maxY-y,x-minX][angle/90];
        if(tall&&back>150)continue;
        const center=Math.hypot((minX+maxX)/2-x,(minY+maxY)/2-y);
        const dist=anchor?Math.hypot(x-anchor.cx,y-anchor.cy):0;
        const win=Math.min(4000,...(s.geometry.openings?.wins||[]).map(w=>Math.hypot((w[0]+w[2])/2-x,(w[1]+w[3])/2-y)));
        const desk=['armchair','desk'].includes(group[0].type);
        const obstruction=group[0].type==='desk'&&media.some(b=>D.overlap([boxes[0][0]+x,boxes[0][1]+y,boxes[0][2]+x,boxes[0][3]+y],b,430));
        const score=(obstruction?8000:0)+(group[0].type==='table'?0:back*4)+center*(variant?.35:.16)+dist*2+(desk?(variant?-.4:.56):0)*win+
          (variant?((angle+180)%360)*.3:angle*.2);
        if((!best||score<best.score)&&(!route||!floorItems||route.check(actual).pass))best={x,y,score,prototypes};
      }
    }
    if (!best) return [];
    const result=best.prototypes.map(f=>({...f,cx:Math.round(f.cx+best.x),cy:Math.round(f.cy+best.y)}));
    s.furniture.push(...result);
    return result;
  }
  // 双人工位与电视共用一段实墙。一个候选沿原墙组合，另一个试着对调沙发与电视。
  // 用局部坐标计算，其他房型交给常规试排。明确保留的物件、固定报价和已采购尺寸不改。
  function mediaOffice(s,r,group,q,reverse){
    if(q.noFurniture||q.picked||r.poly.length!==4)return;
    const [x0,y0,x1,y1]=D.bounds(r.poly);
    if(Math.abs((x1-x0)*(y1-y0)-W.polyAreaMm2(r.poly))>1)return;
    const atHome=s.furniture.filter(f=>W.containsPoint(r.poly,f.cx,f.cy));
    const tv=atHome.find(f=>f.type==='tvstand'),sofa=atHome.find(f=>f.type==='sofa');
    if(!tv||!sofa||tv.rot%90!==0||sofa.rot%90!==0||atHome.some(f=>['desk','tv'].includes(f.type)))return;
    const vertical=tv.rot%180!==0;
    const [lo,front,hi,back]=vertical?[y0,x0,y1,x1]:[x0,y0,x1,y1];
    const pos=f=>vertical?[f.cy,f.cx]:[f.cx,f.cy];
    const point=(a,b)=>vertical?{cx:b,cy:a}:{cx:a,cy:b};
    const side=pos(tv)[1]<(front+back)/2?1:-1,dir=reverse?-side:side;
    const edge=dir>0?front:back;
    if(Math.abs(pos(tv)[1]-(side>0?front:back))>tv.d/2+140)return;
    const angle=vertical?(dir>0?270:90):dir>0?0:180;
    const near=(value,a,b)=>value>=a-55&&value<=b+55;
    const attached=s.geometry.walls.flatMap(w=>W.splitAtOpenings(w,[
      ...(s.geometry.openings?.doors||[]),...(s.geometry.openings?.slides||[]),...(s.geometry.openings?.wins||[])
    ])).map(w=>{
      const [l,t,u,b]=W.wallAABB(w);
      return vertical?[t,l,b,u]:[l,t,u,b];
    }).filter(([a,b,c,d])=>c-a>d-b&&near(edge,b,d)).sort((a,b)=>a[0]-b[0]);
    const spans=[];
    for(const [l,,u] of attached){
      const last=spans.at(-1);
      if(last&&l<=last[1]+1)last[1]=Math.max(last[1],u);
      else spans.push([l,u]);
    }
    const desk=group[0];
    const variants=[];
    for(const [l,u] of spans)for(const sign of [1,-1]){
      const left=Math.max(l,lo)+55,right=Math.min(u,hi)-55;
      const width=Math.min(tv.w,Math.floor((right-left-desk.w-80)/50)*50);
      if(width<Math.min(tv.w,1500)||width<tv.w*.6)continue;
      const resize=width!==tv.w;
      if(resize&&(q.cabinet||tv.spec||tv.status&&tv.status!=='待选购'||Object.hasOwn(s.design.prices,'item-'+tv.id)))continue;
      const start=sign>0?right:left;
      const deskCenter=start-sign*desk.w/2,tvCenter=start-sign*(desk.w+80+width/2);
      if(Math.abs(tvCenter-pos(sofa)[0])>sofa.w*.32)continue;
      const edits=new Map(),relocate=(f,a,b,rot=f.rot)=>edits.set(f.id,{...f,...point(a,b),rot});
      relocate(tv,tvCenter,edge+dir*(tv.d/2+25),angle);
      edits.get(tv.id).w=width;
      if(reverse)for(const f of atHome.filter(f=>['sofa','armchair','rug','coffeetable','sidetable'].includes(f.type))){
        const [a,b]=pos(f);
        const inset=f.type==='armchair'?Math.max(f.w,f.d)/2+535:0;
        relocate(f,Math.max(lo+inset,Math.min(hi-inset,a)),front+back-b,
          ['sofa','coffeetable'].includes(f.type)?(f.rot+180)%360:f.rot);
      }
      if(!reverse)for(const f of atHome.filter(f=>f.type==='armchair')){
        const [a,b]=pos(f),inset=Math.max(f.w,f.d)/2+535;
        const next=Math.max(lo+inset,Math.min(hi-inset,a));
        if(a!==next)relocate(f,next,b);
      }
      const result=group.map(f=>({...f,...point(deskCenter+f.cx*dir,edge+dir*(35+desk.d/2+f.cy)),rot:(f.rot+angle)%360}));
      for(const f of atHome.filter(f=>f.type==='plant')){
        if(![...result,...edits.values()].some(item=>item.type!=='rug'&&D.collides(f,item)))continue;
        const [a,b]=pos(f);relocate(f,a,front+back-b);
      }
      if([...edits.values()].some(f=>protectedItem(q,f)&&
        !(f.id===tv.id&&q.cabinet==='reuse'&&!f.locked&&!resize)))continue;
      const copy={...s,furniture:s.furniture.map(f=>edits.get(f.id)||f).concat(result)};
      const updated=new Set([...edits.keys(),...result.map(f=>f.id)]);
      const visible=copy.furniture.filter(f=>!D.canCover(f)),doors=D.clearances({...s,furniture:[]}).concat(D.approaches(s));
      const affected=visible.filter(f=>updated.has(f.id));
      if(affected.some(f=>visible.some(m=>m.id!==f.id&&D.collides(f,m))||
          doors.some(b=>D.overlap(b,D.rect(f),15))||!D.fits(r,insetBox(D.rect(f),10))))continue;
      const fixed=visible.filter(f=>!result.includes(f)).map(D.rect).concat(doors);
      if(!chairAccess(r,result.map(D.rect),fixed,angle))continue;
      const slides=s.geometry.openings?.slides||[];
      if(affected.some(f=>slides.some(slide=>D.obstructsSlide(D.rect(f),slide,visible.filter(m=>m!==f).map(D.rect)))))continue;
      const change=reverse?'对调电视和沙发朝向，保留 '+tv.w+' mm 电视柜':'电视与办公区沿同一侧实墙布置';
      const notes=[change],warnings=[];
      if([...edits.values()].some(f=>f.type==='armchair'))notes.push('调整单人沙发位置，给办公椅和通道留出空间');
      if(resize){
        notes.unshift('将电视柜由 '+tv.w+' mm 改为 '+width+' mm，预留双人工位');
        warnings.push('需更换或定制较短的电视柜，参考单价按件计，实际报价待核。');
      }
      if(reverse)warnings.push('电视与沙发换边，需复核原有电视接口、反光和走线。');
      variants.push({result,copy,notes,warnings,resize,ids:[...edits.keys()],score:Math.abs(tvCenter-pos(sofa)[0])+(resize?300:0)});
    }
    const best=variants.sort((a,b)=>a.score-b.score)[0];
    if(best){s.furniture=best.copy.furniture;return best;}
  }
  const insetBox=([x,y,u,v],d)=>[x+d,y+d,u-d,v-d];
  function chairAccess(room,boxes,blocks,angle,dining=false){
    // 在已画椅子后再留出拉椅余量。此为试排参数，现场仍需按所选椅子和人员复尺。
    return boxes.slice(1).every(b=>{
      const extension=b.slice();
      let index=[3,0,1,2][angle/90];
      if(dining){
        const axis=index%2;
        index=axis+(b[axis]+b[axis+2]>boxes[0][axis]+boxes[0][axis+2]?2:0);
      }
      extension[index]+=(index<2?-1:1)*(dining?350:420);
      return D.fits(room,extension)&&blocks.every(other=>!D.overlap(extension,other,25));
    });
  }


  function setFor(goal,variant,custom,seats=4) {
    const f=furnishing, small=variant===1;
    const located=(item,cx,cy,rot=0)=>Object.assign(item,{cx,cy,rot});
    switch(goal) {
      case 'office':case 'dualOffice': {
        const two=goal==='dualOffice', width=two?(small?1800:2200):(small?960:1350);
        const chair=()=>f('officechair',small?480:560,small?490:560);
        return [f('desk',width,small?520:640),...(two?[-width/4,width/4]:[0]).map(x=>located(chair(),x,small?620:730,180))];
      }
      case 'reading':return [f('armchair',small?700:850,small?720:850),located(f('floorlamp',340,340),small?560:640,0)];
      case 'storage':return [f(small?'bookshelf':'wardrobe',small?850:1500,small?300:550)];
      case 'dining':{
        const chairs=[-1,1].flatMap(k=>(seats===2||seats===3&&k<0?[0]:[-1,1]).map(j=>
          located(f('chair',410,430),j*(small?245:340),k*665,k>0?180:0)));
        return [f('table',small?1000:1400,750),...chairs];
      }
      case 'sleep':return [f('bed',small?1200:1800,2000)];
      case 'lounge':return [f('sofa',small?1700:2300,880),located(f('coffeetable',small?800:1150,550),0,1140)];
      case 'kitchen':return [f('counter',small?1000:1600,600),located(f('fridge',650,650),small?890:1190,0)];
      case 'bath':return [f('vanity',small?650:800,480),located(f('toilet',400,700),small?660:825,95)];
      default:return [f(custom)];
    }
  }

  // 空房先完成主功能，再按可用净空补齐辅助设施。所有新增物件都参与费用和点位计算。
  function completeRoom(s,r,use,placed,variant,q){
    const added=[],small=!!variant;
    const attempt=(group,clearance=480)=>{
      const items=placeGroup(s,r,group,variant,null,clearance);
      added.push(...items);
      return !!items.length;
    };
    if(use==='sleep'&&!/不要衣柜|不放衣柜|不做衣柜|不需要衣柜/.test(q.text)){
      if(!attempt([furnishing('wardrobe',small?1250:1800,540)],530)&&!small)
        attempt([furnishing('wardrobe',1200,510)],530);
    }
    if(use==='office'&&q.sharedStudy){
      attempt([furnishing('bed',1200,2000)],520);
    }
    if(use==='office'&&!/不要书架|不放书架|不需要书架/.test(q.text))
      attempt([furnishing('bookshelf',small?860:1280,310)],510);
    if(use==='bath'&&!/不做淋浴|不要淋浴|干区/.test(q.text))
      attempt([furnishing('shower',900,900)],450);
    if(use==='kitchen'){
      const counter=placed.find(f=>f.type==='counter');
      if(counter){
        const sink={...furnishing('ksink',Math.min(760,counter.w-180),450),cx:counter.cx,cy:counter.cy,rot:counter.rot};
        s.furniture.push(sink);added.push(sink);
      }
    }
    if(use==='lounge'&&!q.waitForDining&&!q.noDining&&W.polyAreaM2(r.poly)>21&&
        !s.geometry.rooms.some(o=>o.id!==r.id&&/餐厅/.test(D.roomName(s,o)))&&
        !q.tasks?.includes('dining')&&!/不.{0,4}(餐桌|用餐区|餐厅)|双人办公|工作区/.test(q.text)){
      const table=furnishing('table',small?900:1100,680);
      const seats=[-1,1].map(i=>({...furnishing('chair',430,430),name:'餐椅',cy:i*640,rot:i>0?180:0}));
      attempt([table,...seats],450);
    }
    return added;
  }

  function pickPoint(s,r,kind,anchor,worktop=false) {
    const spots=[], [x0,y0,x1,y1]=D.bounds(r.poly);
    const center= r.at || W.centroid(r.poly);
    const origin=anchor?[anchor.cx,anchor.cy]:center;
    const doors=s.geometry.openings?.doors||[];
    const supported=D.wallMounts(s);
    const zone=kind==='outlet'&&/厨/.test(D.roomName(s,r))?D.kitchenZone(s,r):null;
    const onCounter=zone?s.design.points.filter(p=>p.kind==='outlet'&&W.containsPoint(r.poly,p.x,p.y)):[];
    const swing=kind==='switch'?D.clearances({...s,furniture:[]}):[];
    const cabinets=kind==='switch'?s.furniture.filter(f=>!D.canCover(f)).map(D.rect):[];
    const adjacent=doors.filter(({rect:[x,y,u,v]})=>{
      const cx=(x+u)/2,cy=(y+v)/2;
      const offset=u-x<v-y?[(u-x)/2+65,0]:[0,(v-y)/2+65];
      return [1,-1].some(k=>W.containsPoint(r.poly,cx+k*offset[0],cy+k*offset[1]));
    });
    const nearDoor=(x,y)=>Math.min(5000,...(adjacent.length?adjacent:doors).map(
      d=>Math.hypot(d.h[0]+d.c[0]*d.len-x,d.h[1]+d.c[1]*d.len-y)));
    const roomCenter=W.centroid(r.poly);
    const test=(x,y)=>{
      if(zone){
        x=Math.round(x);y=Math.round(y);
        if(zone.blocked(x,y)||worktop&&!zone.onTop(x,y))return;
      }
      if(!W.containsPoint(r.poly,x,y))return;
      if (kind!=='light'&&!supported(x,y,true))return;
      const symbol=[x-100,y-100,x+100,y+100];
      if(zone&&!D.fits(r,symbol))return;
      const near=Math.min(3000,...s.design.points.map(p=>Math.hypot(p.x-x,p.y-y)));
      if(near<410)return;
      const dist=Math.hypot(origin[0]-x,origin[1]-y);
      const score=kind==='switch'?nearDoor(x,y)+(swing.some(b=>D.overlap(symbol,b))?3000:0)
        +(cabinets.some(b=>D.overlap(symbol,b))?3500:0):kind==='light'?Math.hypot(roomCenter[0]-x,roomCenter[1]-y):
        anchor?dist:-near+dist*.2;
      // 避开现有点后，只按同一厨房的插座分散候选。邻室的灯位不能改变这间厨房的排序。
      const spacing=onCounter.length?Math.min(...onCounter.map(p=>Math.hypot(p.x-x,p.y-y))):dist;
      spots.push({x,y,score:zone&&!anchor?(zone.onTop(x,y)?0:1e6)-spacing:score});
    };
    if(kind==='light'){
      test(...roomCenter);test(...center);
      for(let x=x0+250;x<x1;x+=Math.max(380,(x1-x0)/20))for(let y=y0+250;y<y1;y+=Math.max(380,(y1-y0)/20))test(x,y);
    } else for (let i=0;i<r.poly.length;i++){
      const a=r.poly[i],b=r.poly[(i+1)%r.poly.length],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
      if(!len)continue;
      const n=Math.max(1,Math.min(120,Math.ceil(len/(zone?90:220))));
      for(let j=0;j<n;j++){
        const x=a[0]+dx*(j+.5)/n,y=a[1]+dy*(j+.5)/n;
        for (const sign of [1,-1])test(x+sign*dy*165/len,y-sign*dx*165/len);
      }
    }
    return spots.sort((a,b)=>a.score-b.score)[0];
  }

  function electrify(s,r,only,focus=null,count=1,newItems=null,worktop=false) {
    const pts=s.design.points, added=[], name=D.roomName(s,r), missed=[], linked=[];
    const inRoom=p=>W.containsPoint(r.poly,p.x,p.y);
    const add=(kind,f,extra={})=>{
      const pos=pickPoint(s,r,kind,f,worktop);
      if (!pos) {missed.push(D.kinds[kind].name);return null;}
      const link=f?{itemId:f.id,anchorX:f.cx,anchorY:f.cy,anchorRot:f.rot,note:f.name}:{};
      const pt=D.point(s,kind,pos.x,pos.y,{...link,group:name+' · '+D.kinds[kind].group,...extra});
      pts.push(pt);added.push(pt);return pt;
    };
    if (only) {
      const extra=only==='switch'?{controls:pts.find(p=>inRoom(p)&&p.kind==='light')?.id}:worktop?{note:'台面小家电'}:undefined;
      for(let i=0;i<count;i++){
        if(add(only,focus,extra))continue;
        // 没有新候选位置时，后续同类搜索的输入不会再变化。
        for(let j=i+1;j<count;j++)missed.push(D.kinds[only].name);
        break;
      }
    } else {
      if(!newItems){
        const light=pts.find(p=>inRoom(p)&&p.kind==='light')||add('light');
        if(!pts.some(p=>inRoom(p)&&p.kind==='switch'))add('switch',null,{controls:light?.id});
      }
      const items=newItems||s.furniture.filter(f=>W.containsPoint(r.poly,f.cx,f.cy));
      for(const f of items){
        // 用户可能只给桌子补过一个网口，其他种类和第二个工位仍需要单独核对。
        const supply=(kind,required=1)=>{
          const existing=pts.filter(p=>p.itemId===f.id&&p.kind===kind).length;
          if(!existing&&kind==='appliance'){
            const reserved=Equipment.attach(s,r,f);
            if(reserved){linked.push(reserved);return;}
          }
          for(let i=existing;i<required;i++)add(kind,f);
        };
        if(['desk','tvstand','tv','bed','sofa','floorlamp','nightstand'].includes(f.type)){
          if (f.type==='bed'&&items.some(a=>a.type==='nightstand'))continue;
          if (f.type==='tv'&&items.some(a=>a.type==='tvstand'))continue;
          supply('outlet',f.type==='desk'&&f.w>=1700?2:1);
          if (['desk','tvstand','tv'].includes(f.type))supply('network');
        } else if(D.appliances.has(f.type)&&f.type!=='stove')supply('appliance');
      }
      if (!newItems&&!D.isWet(name)&&!pts.some(p=>inRoom(p)&&p.kind==='outlet')) add('outlet');
    }
    return {added,missed,linked};
  }

  function plan(s,q,variant=0) {
    const r=focusRoom(s,q), scope=q.room?[q.room]:D.usable(s);
    const name=D.roomName(s,r), notes=[],warnings=[], highlights=[], d=s.design;
    let title=names[q.intent]||'调整方案', layer='layout';
    const ask=message=>({ask:message});
    const keep=JSON.stringify(s);
    if (q.target && q.target!==d.target){d.target=q.target;notes.push('目标预算 '+D.money(q.target));}
    if (q.people){d.residents=q.people;notes.push(q.people+' 居住');}
    if(q.theme||q.intent==='finish'){
      const log=finish(s,q,scope);
      if(q.theme)title=D.themes[q.theme].name;
      if(log.length)notes.push((q.room?name:'整屋')+' · '+log.slice(0,4).join('、'));
      if(q.theme&&!q.noFurniture)notes.push('同步调整床品、木作与布艺配色');
      if(q.intent==='finish')layer='hard';
    }
    if(q.floor&&scope.some(r=>D.isWet(D.roomName(s,r))&&s.rooms[r.id].mat!==q.floor))
      warnings.push('厨卫及阳台暂保留原面材，需核对防滑、防潮要求。');
    const allPoints=[];
    function power(room,type,anchor,count,items,worktop=false){
      const out=electrify(s,room,type,anchor,count,items,worktop);
      allPoints.push(...out.added);
      if(out.linked.length){
        highlights.push(...out.linked.map(p=>p.id));
        notes.push('将 '+out.linked.map(p=>p.code).join('、')+' 的预留电源关联到设备，保留原位置和价格');
      }
      if(out.missed.length){
        const counts=new Map();
        for(const key of out.missed)counts.set(key,(counts.get(key)||0)+1);
        const list=[...counts].map(([key,n])=>key+' × '+n).join('、');
        warnings.push(D.roomName(s,room)+(worktop?'台面':'')+'还有 '+out.missed.length+' 处待定位（'+list+'），未计入估算。');
      }
    }
    let itemFocus=null;
    const useExisting=q.intent==='dualOffice'&&!/(?:另|再|多|还要|第二|又)(?:外|新|来|加|要|添|放|摆|一|个|张|套){0,5}(?:双人|工位|两人|两张|两个|书桌)/.test(q.text);
    const office=useExisting&&Brief.workstation(s,r);
    if(office?.fits){
      const {desk}=office;
      const message=name+'已有 '+desk.w+' × '+desk.d+' mm 书桌和 '+office.count+' 把椅子，沿用这组双人工位。';
      if(!q.noElectric)power(r,null,null,1,[desk]);
      if(JSON.stringify(s)===keep)return {ask:message,readOnly:true,reused:true};
      title=name+' · 沿用双人工位';
      notes.push(message);highlights.push(desk.id);
      itemFocus={kind:'furn',id:desk.id};
    }else if(q.device&&['appliance','add'].includes(q.intent)){
      if(!q.room&&scope.length>1)return {ask:'请选择'+q.device.word+'所在的空间。',ambiguous:scope};
      const place=(f,accept)=>placeGroup(s,r,[f],variant,null,0,accept)[0];
      const result=Equipment.propose(s,r,q,furnishing(q.device.type),place,pickPoint);
      if(result.ask)return result;
      title=result.title;layer=result.layer;itemFocus=result.focus;
      notes.push(...result.notes);warnings.push(...result.warnings);highlights.push(...result.highlights);
    }else if(q.intent==='relink'){
      layer='electric';
      for(const pt of d.points){
        if(!D.linkChanged(s,pt)||q.picked&&pt.itemId!==q.picked.id)continue;
        const f=s.furniture.find(item=>item.id===pt.itemId);
        if(!f){warnings.push(pt.code+' 关联物件已移除，请手动确认是否保留需求。');continue;}
        const dest=D.roomAt(s,f.cx,f.cy);
        if(q.room&&q.room.id!==dest?.id)continue;
        const other={...s,design:{...d,points:d.points.filter(item=>item.id!==pt.id)}};
        const next=dest&&pickPoint(other,dest,pt.kind,f);
        if(!next){warnings.push(pt.code+' 没有足够空间，请手动定位。');continue;}
        const prev=D.roomName(s,D.roomAt(s,pt.x,pt.y))+' · '+D.kinds[pt.kind].group;
        if(pt.group===prev)pt.group=D.roomName(s,dest)+' · '+D.kinds[pt.kind].group;
        Object.assign(pt,{x:Math.round(next.x),y:Math.round(next.y),anchorX:f.cx,anchorY:f.cy,anchorRot:f.rot});
        highlights.push(pt.id);notes.push(pt.code+' · 按'+D.roomName(s,dest)+f.name+'的新位置重新定位');
      }
      if(!highlights.length)return ask(warnings[0]||'没有检测到需要跟随家具移动的点位。');
      warnings.push('保留原编号、单价和安装备注。位置和分组仍需现场确认。');
    }else if(q.intent==='electrical'||D.kinds[q.intent]){
      layer='electric';
      if(q.counter){
        const before=D.kitchenNeeds(s,r.id)[0];
        if(!before)return {ask:'请先确认厨房和台面所在空间。',readOnly:true};
        const prior=before.placed.length;
        const count=q.counter.extra?prior+q.n:q.n;
        if(count>99)return {ask:'请核对台面插座总数，支持 0 至 99 处。',readOnly:true};
        const devices=q.counter.devices??before.goal?.devices??'';
        s.rooms[r.id].counterUse={count,devices};
        if(count>prior)power(r,'outlet',null,count-prior,null,true);
        const after=D.kitchenNeeds(s,r.id)[0];
        if(JSON.stringify(s)===keep)return {ask:after.note+'没有重复添加或更改费用。',readOnly:true};
        title=name+' · 台面用电';
        notes.push(after.note,'只按新增点位估算，未购置家电或填写功率。');
        if(!before.hasCounter&&count)warnings.push('未找到橱柜台面，已保留需求。请先核实柜体尺寸和位置。');
        if(after.placed.length){
          const ids=after.placed.map(p=>p.id);
          itemFocus={kind:'point',id:ids[0],...(ids.length>1?{ids}:{})};
          highlights.push(...ids.filter(id=>!allPoints.some(p=>p.id===id)));
        }else itemFocus={kind:'room',id:r.id};
      }else if(q.intent==='electrical'){
        for(const room of scope)power(room);
        if(q.room)title=name+' · 电路需求';
      }else{
        if(!q.room&&!q.picked&&!q.global&&scope.length>1)return ask('要放在哪个空间？点一下图中的房间或家具，再继续添加'+D.kinds[q.intent].name+'。');
        for(const room of q.global?scope:[r])power(room,q.intent,q.picked,q.n);
        title=(q.global?'整屋':name)+' · '+title;
      }
      if (!q.counter&&!allPoints.length&&!highlights.length)return {ask:warnings[0]||'当前范围已有基础点位。选中具体家具，再告诉我需要补几个插座或网口。',readOnly:true};
      warnings.push('仅标注用电需求，点位、安装高度和回路需电工现场复核。');
    } else if(q.intent==='saver'){
      const candidates=scope.filter(room=>!D.isWet(D.roomName(s,room)));
      let changed=0;
      for (const room of candidates) {
        const info=s.rooms[room.id];
        const next=variant?'vinyl':'laminate';
        if((d.prices['floor-'+room.id]??MATS[info.mat]?.price)<=MATS[next].price)continue;
        info.mat=next; delete d.prices['floor-'+room.id];changed++;
        if(d.target&&D.budget(s).total<=d.target)break;
      }
      title=variant?'经济地面':'保留木纹';
      if (changed)notes.push(`${changed} 个干区改用${MATS[variant?'vinyl':'laminate'].name}，保留厨卫和家具`);
      else warnings.push('未找到更低价的适用面材，建议核对实际采购价。');
      layer='hard';
    } else if(['rotate','remove','move','lock','unlock','reuse','quote'].includes(q.intent)){
      const isLock=q.intent==='lock'||q.intent==='unlock';
      const list=q.itemType?s.furniture.filter(f=>f.type===q.itemType&&(!q.itemName||q.itemName===f.name)
        &&(!q.room||W.containsPoint(q.room.poly,f.cx,f.cy))):[];
      const picked=q.picked&&(!q.itemType||list.some(f=>f.id===q.picked.id));
      const item=picked?q.picked:list.length===1?list[0]:null;
      const f=s.furniture.find(f=>f.id===item?.id),pt=!isLock&&!['reuse','quote'].includes(q.intent)&&!q.itemType&&d.points.find(p=>p.id===q.pt?.id);
      if(!f&&!pt&&list.length>1)return {ask:'有 '+list.length+' 件符合描述的物件。选中具体一件后我再继续。',items:list.map(o=>o.id)};
      if(!f&&q.intent==='quote'&&q.itemType)return {ask:'当前范围没有找到这件物品，未调整价格。请先选中图上的物件。',readOnly:true};
      if(!f&&q.intent==='reuse'&&q.itemType)return {ask:'当前范围没有匹配的物件。请先按现有尺寸放入图纸，再核对利旧费用。',readOnly:true};
      if(!f&&!pt)return ask('请在图上点选具体物件，再说“继续”。');
      if(f?.locked&&!isLock)return {ask:f.name+'已锁定，保留原位置、尺寸和配色。需要调整时，请先解除锁定。',lockedId:f.id};
      const obj=f||pt;
      if(q.intent==='quote'){
        const id='item-'+f.id,line=D.budget(s).lines.find(l=>l.id===id);
        const {value,restore,newItem}=q.quote,manual=Object.hasOwn(d.prices,id);
        const reference=D.itemRate(f);
        if(restore&&!reference)return {ask:f.name+'还没有参考价。可以说“这件单价改成 1200 元”，金额请按实际报价填写。',readOnly:true};
        if(newItem&&line.status!=='利旧')return {ask:f.name+'的采购状态是“'+line.status+'”，没有标为利旧。要改价请单独说明单价。',readOnly:true};
        if(!newItem&&(restore?!manual:manual&&value===line.price))
          return {ask:f.name+'已按'+(manual?'手填单价 ':'参考价 ')+D.money(line.price)+' 计入，费用未变。',readOnly:true};
        if(newItem)f.status='待选购';
        if(restore)delete d.prices[id];
        else if(value!=null)d.prices[id]=value;
        title=line.room+' · '+f.name+(newItem?'改为新购':'核价');
        layer='soft';itemFocus={kind:'furn',id:f.id};
        const after=D.budget(s).lines.find(l=>l.id===id);
        if(newItem)notes.push('从利旧改为待选购。仅更新清单，不会下单。');
        notes.push(line.room+'的'+f.name+'由'+(manual?'手填单价 ':'参考价 ')+D.money(line.price)+
          (restore?' 恢复为参考价 ':value==null?' 继续按原价计入 ':' 调为手填单价 ')+D.money(after.price)+'。');
        if(D.needsQuote(after))warnings.push(f.name+'购置费仍为零。请确认实际单价，或说“这件恢复参考价”。');
        if(after.status==='利旧')notes.push('采购状态仍为利旧，以上费用计入估算。');
      }else if(q.intent==='reuse'){
        const id='item-'+f.id,line=D.budget(s).lines.find(l=>l.id===id);
        const origin=Object.hasOwn(d.prices,id)?'手填价':'参考价';
        const price='¥'+line.cost.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
        if(f.status==='利旧'&&(!q.reuse.free||line.cost===0))
          return {ask:f.name+'已标为利旧，当前列入 '+price+'，费用未变。',readOnly:true};
        title=line.room+' · '+f.name+'利旧';layer='soft';
        notes.push(line.room+'的'+f.name+(line.status==='利旧'?'继续利旧':'从“'+line.status+'”改为利旧')+'，沿用上版的尺寸和位置。');
        f.status='利旧';
        if(q.reuse.free){
          d.prices[id]=0;
          notes.push('购置费由'+origin+' '+price+' 调为 ¥0.00。搬运、翻新与安装另核。');
        }else{
          notes.push('继续计入'+origin+' '+price+'。如无需购置费，可再说“这件利旧，不计购置费”。');
        }
        itemFocus={kind:'furn',id:f.id};
      }else if(isLock){
        if(!!f.locked===(q.intent==='lock'))return ask(f.name+(f.locked?'已锁定。':'没有锁定。'));
        if(q.intent==='lock')f.locked=true;else delete f.locked;
        title=(f.locked?'锁定':'解除锁定 · ')+f.name;
        notes.push(D.roomName(s,D.roomAt(s,f.cx,f.cy))+' · '+f.name+' '+f.w+' × '+f.d+' mm',
          f.locked?'采纳后，助手会保留它的位置、尺寸和颜色。你仍可手动编辑。':'采纳后，助手可以在新方案里调整这件物品。');
      }else if(q.intent==='remove'){
        if(f)s.furniture=s.furniture.filter(it=>it.id!==f.id);
        else d.points=d.points.filter(p=>p.id!==pt.id);
        notes.push('移除 '+(obj.name||obj.code)+'，保留其他物件');
      }else if(q.intent==='rotate'&&f){
        const angle=Number(q.text.match(/(\d+)\s*(度|°)/)?.[1]||90);
        f.rot=(f.rot+angle)%360;notes.push(f.name+' 顺时针转动 '+angle+'°');
      }else if(q.intent==='move'&&q.direction){
        const [dx,dy]={左:[-1,0],右:[1,0],上:[0,-1],下:[0,1]}[q.direction];
        const xkey=f?'cx':'x',ykey=f?'cy':'y';
        obj[xkey]+=dx*q.distance;obj[ykey]+=dy*q.distance;
        if(!D.roomAt(s,obj[xkey],obj[ykey]))return ask('这个距离会移到房间外，试试缩短距离。');
        notes.push((obj.name||obj.code)+' 向'+q.direction+'移动 '+q.distance+' mm');
      }else return ask('请点选家具，说明方向和距离，例如“向右移 20 厘米”。');
      if(pt)layer='electric';
      highlights.push(obj.id);
      if(f&&d.points.some(p=>p.itemId===f.id&&D.linkChanged(s,p)))warnings.push('关联点位待核对，可继续说“跟随家具调整点位”。');
      if(f&&!isLock&&!['reuse','quote','remove'].includes(q.intent))warnings.unshift(...D.spaceConflicts(s).filter(i=>i.sel.id===f.id||i.label.includes(f.name)).map(i=>i.label));
    } else if(['family','accessible'].includes(q.intent)){
      const inScope=f=>q.global||W.containsPoint(r.poly,f.cx,f.cy);
      const removable=s.furniture.filter(f=>!q.noFurniture&&!protectedItem(q,f)&&inScope(f)&&(q.intent==='family'?['coffeetable','sidetable']:['rug','coffeetable','beanbag','sidetable']).includes(f.type));
      if(!removable.length)return ask('没有找到适合移走的低矮家具。请选中具体物件，我可以帮你换位置。');
      s.furniture=s.furniture.filter(f=>!removable.includes(f));
      notes.push('移走'+removable.map(f=>f.name).join('、')+'，腾出连续活动空间');
      warnings.push('请按实际动线检查通行净宽、门槛与防滑条件。');
      layer='soft';
    } else if(q.intent==='layout'){
      title=variant?'灵活紧凑':'舒适优先';
      let count=0;
      const unnamed=scope.some(room=>/^房间\s*\d+$/.test(D.roomName(s,room)));
      const sorted=[...scope].sort((a,b)=>W.polyAreaM2(b.poly)-W.polyAreaM2(a.poly));
      const family=D.living(s).count;
      const initial=!q.room&&!s.furniture.length&&family>1;
      // 只有从空图开始时才试排兼用书房。卧室先布置，按实际剩余床位判断。
      if(initial)sorted.sort((a,b)=>Number(/书房/.test(D.roomName(s,a)))-Number(/书房/.test(D.roomName(s,b))));
      const main=sorted.find(room=>/主卧|主人房/.test(D.roomName(s,room)))||sorted.find(room=>/卧室|卧房/.test(D.roomName(s,room)));
      for (const [i,room] of sorted.entries()){
        if(s.furniture.some(f=>W.containsPoint(room.poly,f.cx,f.cy)))continue;
        const label=D.roomName(s,room);
        const use=/卧|孩|子女/.test(label)?'sleep':/厨/.test(label)?'kitchen':/卫|浴/.test(label)?'bath':/餐/.test(label)?'dining':/书/.test(label)?'office':
          /客厅|起居/.test(label)?'lounge':/过道|阳台/.test(label)?'skip':i===0?'lounge':i===1?'sleep':variant?'reading':'office';
        if (use==='skip')continue;
        const excluded=new Set([...(q.excludedDevices||[]),...(q.devices||[]).filter(a=>a.reserve).map(a=>a.type)]);
        const couple=initial&&room===main&&use==='sleep';
        const pieces=i=>couple&&i?[furnishing('bed',1500,2000)]:setFor(use,i).filter(f=>!excluded.has(f.type));
        let added=placeGroup(s,room,pieces(variant),variant);
        if(!added.length&&!variant){
          added=placeGroup(s,room,pieces(1),1);
          if(added.length)notes.push(label+' 净空有限，采用紧凑规格');
        }
        if(!added.length&&couple)added=placeGroup(s,room,setFor('sleep',1),1);
        if(!added.length){warnings.push(label+' 未找到无冲突位置，已留空');continue;}
        const sharedStudy=initial&&variant&&use==='office'&&/书房/.test(label)&&!q.keepStudy&&
          !q.tasks?.includes('sleep')&&D.living(s).missing>0;
        added.push(...completeRoom(s,room,use,added,variant,{...q,sharedStudy}));
        if(use==='bath'||use==='kitchen')warnings.push('厨卫设备为占位意向，需核对上下水、烟道、燃气及原有管井。');
        count+=added.length;
        notes.push(label+' · '+[...new Set(added.map(f=>f.name))].join('、'));
        highlights.push(...added.map(f=>f.id));
        if(/^房间\s*\d+$/.test(label))s.rooms[room.id].name=({sleep:'卧室',office:'书房',lounge:'客厅',reading:'阅读室'})[use]||label;
      }
      if(!count&&!q.theme&&!q.skipTheme){
        q.theme=variant?'walnut':'oak';
        finish(s,q,scope);title=D.themes[q.theme].name;
        notes.push('保留原有布置，协调地面、墙顶与家具颜色');
      }
      if(!q.noElectric)for (const room of scope)power(room);
      if(count&&unnamed)warnings.push('空间用途按面积暂拟，需确认房间名与实际功能。');
    } else if(q.intent==='storage'&&q.global){
      const included=[];
      for(const rm of scope){
        const label=D.roomName(s,rm);
        if(D.isWet(label)||/过道|走廊/.test(label))continue;
        const set=setFor('storage',variant);
        if(!variant&&!/卧|房/.test(label))set[0]=furnishing('cabinet',1250,380);
        const placed=placeGroup(s,rm,set,variant);
        if(!placed.length){warnings.push(label+' 剩余空间不足，未勉强塞入柜体');continue;}
        included.push(label+' · '+placed[0].name);
        highlights.push(placed[0].id);
      }
      if(!included.length)return ask('干区没有找到合适的柜体位置。可点选允许移走的家具。');
      title=variant?'浅柜收纳':'大容量收纳';layer='soft';
      notes.push(...included,'保留厨卫、阳台和过道，避免影响通行');
    } else if(['office','dualOffice','reading','storage','dining','sleep','add'].includes(q.intent)){
      const group=setFor(q.intent,variant,q.itemType,q.seats);
      if(group[0].type==='bed'){
        if(/单人床/.test(q.text))group[0]=furnishing('bed',1200,2000);
        else if(/双人床/.test(q.text))group[0]=furnishing('bed',variant?1500:1800,2000);
      }
      let result=[];
      if(q.intent==='dualOffice'){
        const fit=mediaOffice(s,r,group,q,variant===1);
        if(fit){
          title=variant?'保留电视柜 · 换向布置':fit.resize?'沿墙长桌 · 缩短电视柜':'沿墙长桌 · 保留原柜';
          result=fit.result;notes.push(...fit.notes);warnings.push(...fit.warnings);
          highlights.push(...fit.ids);
        }
      }
      if(!result.length)result=placeGroup(s,r,group,variant,q.picked);
      const removable=s.furniture.filter(f=>!protectedItem(q,f)&&['plant','sidetable','armchair','coffeetable','beanbag'].includes(f.type)&&W.containsPoint(r.poly,f.cx,f.cy));
      if(!result.length&&q.autoDining){
        const other=variant?0:1;
        result=placeGroup(s,r,setFor('dining',other),other);
      }
      if(!result.length&&!q.noFurniture&&!q.autoDining){
        for(const f of removable){
          s.furniture=s.furniture.filter(it=>it.id!==f.id);
          result=placeGroup(s,r,group,variant,q.picked);
          if (result.length) break;
        }
        if(result.length) {
          // 重新放回不影响提案的原物件。
          for(const f of removable) if(!s.furniture.includes(f)){
            if(result.every(a=>!D.overlap(D.rect(a),D.rect(f),55)))s.furniture.push(f);
            else warnings.push('为腾出空间，需要移走'+f.name);
          }
        }
      }
      if(!result.length)return ask(name+'内没有找到能避开现有家具和门扇的空位。可以换个房间，或点选允许移走的家具。');
      const first=result[0];
      if(title===names[q.intent])title=variant?'紧凑布置':'舒适布置';
      const groupCounts={};
      for(const other of result.slice(1))groupCounts[other.name]=(groupCounts[other.name]||0)+1;
      notes.splice(Math.min(1,notes.length),0,name+' · '+first.name+' '+first.w+' × '+first.d+' mm'+(result.length>1?'，配'+Object.entries(groupCounts).map(([key,n])=>key+(n>1?' × '+n:'')).join('、'):''));
      if(q.intent==='dualOffice'){
        notes.push('每人桌面宽约 '+Math.round(first.w/2)+' mm，'+(variant?'多留出活动空间':'便于并排放下显示器'));
        if(s.furniture.some(f=>f.type==='tvstand'&&result.slice(1).some(a=>D.overlap(D.rect(a),D.rect(f),170))))
          warnings.push('工位靠近电视柜，需核对屏幕视线和椅后通道。');
        if(s.geometry.openings?.slides?.some(slide=>D.overlap(D.rect(first),slide.rect,180)))
          warnings.push('书桌靠近推拉门，请核对活动扇方向和阳台通道。');
      }
      highlights.push(...result.map(f=>f.id));
      if(!q.noElectric)power(r,null,null,1,result);
    }
    if(d.points.some(p=>D.linkChanged(s,p)&&highlights.includes(p.itemId))&&!warnings.some(w=>w.includes('关联点位待核对')))
      warnings.push('关联点位待核对，可继续说“跟随家具调整点位”。');
    if(q.theme&&!q.noFurniture)for(const f of s.furniture)if(highlights.includes(f.id)&&!protectedItem(q,f))recolor(f,D.themes[q.theme]);
    if (allPoints.length){
      notes.push(D.addedPointNote(allPoints));
      highlights.push(...allPoints.map(p=>p.id));
    }
    if(JSON.stringify(s)===keep)return ask(warnings[0]||'这项设置已在当前方案中。可以换一个目标或选择具体房间。');
    if(!q.inBundle&&typeof Brief!=='undefined'&&(q.people||q.intent==='profile'||q.intent==='dualOffice'||q.theme&&!q.room||Brief.priceClause(q.command??q.text)))
      d.brief=Brief.remember(d.brief,q);
    const b=D.budget(s);
    if(b.remaining<0)warnings.push('已列费用仍超预算 '+D.money(-b.remaining)+'，未计遗漏工程。');
    d.lastGoal=q.text.slice(0,280);
    const focusItem=(['lock','unlock','move','rotate'].includes(q.intent)&&s.furniture.find(f=>highlights.includes(f.id)))||
      s.furniture.find(f=>highlights.includes(f.id)&&f.type==='desk')||
      s.furniture.find(f=>highlights.includes(f.id)&&['bed','sofa','armchair','table'].includes(f.type));
    const focus=focusItem&&q.intent!=='layout'?{kind:'furn',id:focusItem.id}:q.room?{kind:'room',id:q.room.id}:null;
    return {state:s,title,notes,warnings,layer,highlights,price:b.total,focus:itemFocus||focus};
  }


  function proposals(s,q) {
    if(q.powerQuery){
      const {roomId,filter,note,ambiguous,ask}=q.powerQuery;
      return {ask:ask||(ambiguous?'请先选定要查看的房间。':D.pointReview(s,roomId,filter).brief+(note||'')),ambiguous,readOnly:true};
    }
    if(q.countError)return {ask:q.countError,readOnly:true};
    if(q.intent==='pointData')return Equipment.pointData(s,q);
    const limitNotes=state=>Brief.limitRows(state,q.limits).map(line=>line.label+'，'+line.value+'。'+line.note);
    const limitReply=()=>({readOnly:true,ask:['单项限价核对 · 全屋预算和报价保持不变。',...limitNotes(s)].join('\n')});
    if(q.intent==='quoteHelp')return {ask:'未调整报价。请指定一件物品和实际金额，例如“客厅书桌单价改成 980 元”。金额最多两位小数。只核对限价可以说“客厅书桌预算 1000 元”。',readOnly:true};
    if(q.intent==='itemLimit')return limitReply();
    if(q.intent==='capacity'){
      const home=D.living(s,D.household(q.people).count);
      const prefix=home.count?'按 '+home.count+' 人常住，':'';
      const lines=[prefix+'图上有 '+home.beds.length+' 张床，约 '+home.places+' 个床位，餐桌旁约 '+home.seats+' 把椅子。',
        home.missing?'还差 '+home.missing+' 个床位。':home.count?'床位数量初步够用。':'',
        home.warnings.find(line=>line.startsWith('用餐提醒')),
        '宽 1.5 m 及以上的床按双人估算，其余常规床按单人估算。请核对分房、同住意愿和现场尺寸。'].filter(Boolean);
      return {ask:lines.join('\n'),readOnly:true};
    }
    const locked=s.furniture.filter(f=>f.locked);
    if(q.intent==='locked')return {ask:locked.length?
      '以下物件已锁定，助手会保留它们的位置、尺寸和颜色。\n'+locked.map(f=>'· '+D.roomName(s,D.roomAt(s,f.cx,f.cy))+' · '+f.name+' '+f.w+' × '+f.d+' mm').join('\n'):
      '还没有锁定物件。可以选中家具说“锁定这个”，或在属性里勾选锁定。'};
    const result=generate(s,q);
    if(q.limits?.length&&!result.options&&q.target===s.design.target&&Intent.priceClause(q.command))return limitReply();
    for(const option of result.options||[]){
      if(q.cabinet&&q.tasks.includes('dualOffice')&&s.furniture.some(f=>f.type==='tvstand')){
        const focus=option.state.furniture.find(f=>f.id===option.focus?.id&&f.type==='desk');
        if(focus&&!option.title.includes('电视柜')){
          const original=s.furniture.find(f=>f.type==='tvstand');
          const current=option.state.furniture.find(f=>f.id===original.id);
          if(current&&current.cx===original.cx&&current.cy===original.cy&&current.rot===original.rot&&current.w===original.w&&current.d===original.d){
            option.title='原柜不动 · '+focus.w/1000+' m 长桌';
            option.notes.unshift('电视柜保持原位，沿用 '+current.w+' mm 的尺寸');
          }
        }
      }
      if(q.limits?.length)option.notes.unshift(...limitNotes(option.state));
      const home=D.living(option.state);
      if(!home.count)continue;
      option.warnings.unshift(...home.warnings);
      const study=D.usable(s).filter(r=>/书房/.test(D.roomName(s,r)));
      if(study.length!==1||q.keepStudy||q.noFurniture||q.intent==='electrical'||D.kinds[q.intent])continue;
      const room=study[0],label=D.roomName(s,room);
      const inStudy=f=>W.containsPoint(room.poly,f.cx,f.cy);
      const shared=home.beds.find(inStudy);
      const furnished=option.state.furniture.some(f=>inStudy(f)&&f.type==='desk');
      const firstLayout=!s.furniture.length&&furnished&&(result.goal==='整屋设计'||q.intent==='layout');
      if(shared&&firstLayout){
        option.title=label+'兼卧室';
        option.notes.unshift(label+'保留书桌，加一张'+shared.name+'。请核对日常作息、采光和私密性。');
      }
      if(home.missing&&!shared){
        if(firstLayout)option.title='保留独立'+label;
        option.prompts=[...(option.prompts||[]),label+'试放一张单人床'];
      }
    }
    if(!locked.length||!result.options||q.intent==='unlock')return result;
    // 保护既有物件的完整快照，新增求解器也不能绕过此检查。
    const valid=result.options.filter(o=>locked.every(f=>
      JSON.stringify(f)===JSON.stringify(o.state.furniture.find(it=>it.id===f.id))));
    if(!valid.length)return {ask:'当前需求会改动已锁定的物件，未修改图纸。可以调整要求或先解除锁定。'};
    for(const o of valid)o.notes.push('保留 '+locked.length+' 件锁定物件，含'+locked.slice(0,3).map(f=>f.name).join('、')+(locked.length>3?'等':''));
    return {...result,options:valid};
  }
  function generate(s,q) {
    if(q.ambiguous?.length&&!q.global)return {ask:'请先选定具体空间，避免改动同名房间。',action:'room'};
    if(q.intent==='preserve')return {ask:'这次没有调整图纸。还想改哪一项？可以说“保留家具，只改客厅地板”。'};
    if(q.intent==='safety')return {ask:'结构拆改和配电定型需要现场资料及专业人员复核。我可以保留墙体，先为你做家具布局或用电需求图。'};
    if(q.unknownRoom&&!q.global)return {ask:'图上还没有识别到这个房间。请点选对应空间，先在属性里确认房间名。'};
    if(!D.usable(s).length||s.design.dirty)return {ask:'需要先确认房间边界。请补齐墙线后识别房间，已保留本次要求。',action:'walls'};
    if(!D.isMeasured(s))return {ask:'先给我一个真实尺寸，我才能按实际大小放置家具。',action:'scale'};
    if(s.design.review)return {ask:'请先核对图上墙线和空间，确认后我会接着做这个方案。',action:'accept'};
    if(typeof Brief!=='undefined'){
      const bundle=Brief.compose(s,q,plan);
      if(bundle)return bundle;
    }
    if(q.excludeFurniture&&['office','dualOffice','storage','dining','sleep','reading','layout','add'].includes(q.intent))return {ask:'已保留现有布置。可以指定要调整的材料或用电需求。'};
    if(q.intent==='ask')return {ask:'想优先解决哪个问题？可以点选房间，说“这里加个阅读角”，也可以直接规划整屋电路。'};
    const original=D.budget(s);
    const first=plan(D.clone(s),{...q});
    const alt=q.device&&q.intent==='add'||['office','dualOffice','layout','saver','reading','storage','sleep','dining'].includes(q.intent)
      ?plan(D.clone(s),{...q},1):null;
    const options=[first,alt].filter(o=>o?.state);
    if(typeof Brief!=='undefined')Brief.distinct(options);
    if(q.device)Equipment.distinguish(options);
    if(!options.length)return first;
    return {options,original:original.total,goal:names[q.intent],request:q.text};
  }
  return {parse,proposals,names,placeGroup,pickPoint,electrify,findRoom,finish};
})();
