/* 方案的事实来源。只消费可序列化的项目快照，不依赖当前画布、对话或 DOM。 */
const Design = (() => {
  'use strict';
  const geometry = WallWorkbench;
  const kinds = {
    outlet:{name:'普通插座',code:'P',color:'#bd5836',price:105,group:'常用插座'},
    appliance:{name:'设备电源',code:'D',color:'#964d93',price:165,group:'设备用电'},
    switch:{name:'开关',code:'S',color:'#13766b',price:85,group:'照明控制'},
    light:{name:'灯位',code:'L',color:'#a87009',price:120,group:'照明'},
    network:{name:'网络口',code:'N',color:'#3967ae',price:110,group:'弱电网络'},
    tv:{name:'电视口',code:'T',color:'#426589',price:120,group:'影音弱电'}
  };
  const themes = {
    oak:{name:'自然原木',floor:'wood',wall:'warm-white',wood:'#d0ac80',cloth:'#e3d9c6',accent:'#9fac8d',rug:'#d6c8b2',label:'浅橡木 · 亚麻 · 鼠尾草绿'},
    walnut:{name:'中古胡桃',floor:'walnut',wall:'cream',wood:'#926641',cloth:'#a3653e',accent:'#657865',rug:'#d6c8b2',label:'胡桃木 · 焦糖皮革 · 橄榄绿'},
    cream:{name:'柔和奶油',floor:'beigeCarpet',wall:'cream',wood:'#e0cdb4',cloth:'#f4ede0',accent:'#dbb79f',rug:'#d6ccc4',label:'奶油白 · 绒面 · 浅木色'},
    grey:{name:'现代简约',floor:'grayTile',wall:'light-gray',wood:'#998578',cloth:'#b5b5b3',accent:'#64737a',rug:'#b1aaa3',label:'雾灰 · 石材 · 深色织物'}
  };
  const ceilings = {paint:{name:'平顶刷漆',price:45}, gypsum:{name:'石膏板吊顶',price:165}, aluminum:{name:'铝扣板吊顶',price:180}, keep:{name:'保留原顶',price:0}};
  const wallRates = {'wood-panel':320,stone:360,'red-brick':145,'exposed-brick':140,'concrete-block':120,'subway-tile':165};
  const rates = {
    bed:2600, crib:900, nightstand:350, wardrobe:4200, dresser:950, desk:890, chair:380, bookshelf:1180, baycushion:310,
    sofa:4500, cornersofa:5900, armchair:1580, beanbag:650, coffeetable:880, sidetable:390, tvstand:1480, rug:720,
    shoecab:1290, floorlamp:490, plant:150, table:1850, roundtable:980, island:3800, barstool:460, counter:2400,
    stove:1500, ksink:760, fridge:3200, cabinet:1580, toilet:1600, vanity:1850, shower:1560, bathtub:2900, washer:2600,
    waterheater:2100, tv:3800, aircon:5600, acwall:2800, dishwasher:3600, ovencol:4900, dryer:3600, purifier:1800,
    officechair:780, piano:13800, treadmill:3600
  };
  const builtIn = new Set(['counter','ksink','shower','vanity','island','bathtub','toilet']);
  const appliances = new Set(['fridge','stove','washer','tv','aircon','acwall','dishwasher','ovencol','dryer','waterheater','purifier','treadmill']);
  const groups = {hard:'硬装',electric:'电路',soft:'软装',equipment:'家电',other:'其他费用'};
  const checklist = [
    ['survey','现场复尺','核对图纸比例、层高、门窗、梁柱、管井和承重信息。','业主 / 设计师'],
    ['layout','平面交底','现场放样，确认家具尺寸、开门方向、动线和拆改审批。','设计师 / 施工方'],
    ['electric','电路会审','由持证电工核对负荷、回路、保护、接地、湿区及设备安装条件。','电气专业人员'],
    ['hidden','隐蔽工程验收','核对点位与管线照片、测试记录和整改结果，留存竣工路径。','监理 / 电工'],
    ['finish','硬装验收','复核防水、找平、饰面收口、色号批次和工程量。','监理 / 施工方'],
    ['buy','软装进场','核实电梯、入户和安装尺寸，清点到货、固定与保修资料。','业主 / 供货方'],
    ['handover','竣工交接','逐项试用，完成整改复验、结算与保修资料移交。','业主 / 项目负责人']
  ];
  const clone = o => JSON.parse(JSON.stringify(o));
  const amount = n => Math.round(n * 100) / 100;
  const money = n => '¥' + Math.round(n).toLocaleString('zh-CN');
  const isMeasured = s => !!(s.geometry.source==='template' || s.geometry.calib || s.design.knownScale);
  const roomAt = (s,x,y) => s.geometry.rooms.find(r=>geometry.containsPoint(r.poly,x,y));
  const roomName = (s,r) => (r && (s.rooms[r.id]?.name || r.name)) || '未归属';
  const usable = s => s.geometry.rooms.filter(r=>r.counted!==false);
  const totalArea = s => usable(s).reduce((sum,r)=>sum+geometry.polyAreaM2(r.poly),0);
  const perimeter = poly => poly.reduce((a,p,i)=>{const q=poly[(i+1)%poly.length];return a+Math.hypot(q[0]-p[0],q[1]-p[1]);},0)/1000;
  const bounds = poly => {
    const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
  };
  const isWet = name => /厨|卫|浴|洗衣|阳台/.test(name);
  function init(s) {
    s.design = Object.assign({
      schema:2, target:0, residents:'', brief:'', style:'', height:2800, loss:5, points:[], extras:[],
      tasks:{},prices:{},decisions:[],defects:[],knownScale:s.geometry?.source==='template',dirty:false,review:false,
      checked:{},lastGoal:''
    },s.design);
    if (s.geometry?.source==='ai-draft') s.design.review=true;
    return s;
  }

  // 数量、单价、中间小计与所有导出共用。未校准的图不生成面层金额。
  function budget(s){return roomBudget(s,null);}
  function roomBudget(s,roomId) {
    const lines=[], byGroup=Object.fromEntries(Object.keys(groups).map(k=>[k,0]));
    const d=s.design;
    const ready=isMeasured(s)&&!d.dirty&&s.geometry.rooms.length>0;
    const add=(id,group,room,name,unit,qty,rate,detail='',status='')=>{
      const price=+(d.prices[id] ?? rate);
      const q=amount(qty);
      // 常规采购价与数量均保留两位小数。先换成整数再乘，避免 1.005 等半分被舍错。
      const scaled=Math.round(q*100)*Math.round(price*100);
      const cost=Number.isSafeInteger(scaled)&&amount(price)===price?Math.round(scaled/100)/100:amount(q*price);
      lines.push({id,group,room,name,unit,qty:q,price,cost,detail,status});
      byGroup[group]=amount(byGroup[group]+cost);
    };
    if (ready) for (const r of s.geometry.rooms) {
      if(roomId&&r.id!==roomId)continue;
      const info=s.rooms[r.id] || r;
      const floor=MATS[info.mat] || MATS.wood;
      const wall=WALL_FINISHES.find(w=>w.id===info.wall)||WALL_FINISHES[2];
      const ceiling=ceilings[info.ceiling]||ceilings.paint;
      const a=geometry.polyAreaM2(r.poly), room=roomName(s,r);
      add('floor-'+r.id,'hard',room,floor.name,'㎡',a*(1+d.loss/100),floor.price,
        `净面积 ${a.toFixed(2)} ㎡，损耗 ${d.loss}%${r.counted===false?'，飘窗台面':''}`);
      if (r.counted===false) continue;
      const area=info.wallArea ?? perimeter(r.poly)*d.height/1000;
      add('wall-'+r.id,'hard',room,wall.name,'㎡',area,wallRates[wall.id]??48,
        info.wallArea!=null?'手填净墙面':'按周长 × 层高粗估，未扣门窗与开放边');
      add('ceil-'+r.id,'hard',room,ceiling.name,'㎡',a,ceiling.price,'顶面投影面积');
    }
    for (const p of d.points) {
      const spec=kinds[p.kind];
      const room=roomAt(s,p.x,p.y);
      if(roomId&&room?.id!==roomId)continue;
      add('point-'+p.id,'electric',roomName(s,room),spec.name,'处',1,spec.price,
        [p.code,p.group,p.note,p.height!=null?`距地 ${p.height} mm`:'高度待定'].filter(Boolean).join(' · '));
    }
    for (const item of s.furniture) {
      const room=roomAt(s,item.cx,item.cy);
      if(roomId&&room?.id!==roomId)continue;
      const base=item.type==='desk'?Math.round(rates.desk*item.w/1200):rates[item.type]??0;
      const group=builtIn.has(item.type)?'hard':appliances.has(item.type)?'equipment':'soft';
      add('item-'+item.id,group,roomName(s,room),item.name,'件',1,base,
        [`${Math.round(item.w)} × ${Math.round(item.d)} mm`,item.type==='desk'?'参考价按 1.2 m 标准桌折算':'',item.spec,item.counterId?'台下机位待核':'',item.locked?'助手锁定':''].filter(Boolean).join(' · '),item.status||'待选购');
    }
    if(!roomId)for (const line of d.extras) add('extra-'+line.id,line.group,'整屋',line.name,line.unit,line.qty,line.price,line.note);
    const total=amount(Object.values(byGroup).reduce((a,b)=>a+b,0));
    return {lines,byGroup,total,ready,remaining:!roomId&&d.target?amount(d.target-total):null};
  }

  function majorCosts(b){
    const totals=new Map();
    for(const {group,name,cost} of b.lines){
      if(!cost)continue;
      const key=JSON.stringify([group,name]);
      const entry=totals.get(key)||{name,count:0,cost:0};
      entry.count++;entry.cost=amount(entry.cost+cost);
      totals.set(key,entry);
    }
    return [...totals.values()].sort((a,b)=>b.cost-a.cost).slice(0,3);
  }

  // 物件和点位跟随同一套空间多边形。标识在删除、重排及导出后保持不变。
  function point(s,kind,x,y,extra={}) {
    const spec=kinds[kind], pts=s.design.points;
    let n=1;
    while(pts.some(p=>p.code===spec.code+String(n).padStart(2,'0'))) n++;
    return {id:uid(),code:spec.code+String(n).padStart(2,'0'),kind,x:Math.round(x),y:Math.round(y),
      height:null,watts:null,group:spec.group,note:'',...extra};
  }

  function rect(item) {
    const a=item.rot*Math.PI/180, c=Math.abs(Math.cos(a)), t=Math.abs(Math.sin(a));
    const w=(item.w*c+item.d*t)/2, h=(item.w*t+item.d*c)/2;
    return [item.cx-w,item.cy-h,item.cx+w,item.cy+h];
  }
  const overlap=(a,b,gap=0)=>a[0]<b[2]+gap&&a[2]>b[0]-gap&&a[1]<b[3]+gap&&a[3]>b[1]-gap;
  const canCover = f=>['rug','acwall','baycushion','waterheater','tv'].includes(f.type);
  // 三扇以上等非标准门仍需实际复核。常规推拉门至少保留一侧连续通行空间。
  function obstructsSlide(box,slide,existing=[]) {
    const b=slide.rect,k=slide.v?1:0,other=1-k;
    if(!overlap(box,b,510)||box[k]>=b[k+2]||box[k+2]<=b[k])return false;
    const side=r=>Math.sign(r[other]+r[other+2]-b[other]-b[other+2]);
    const segments=[box,...existing].filter(r=>side(r)===side(box)&&overlap(r,b,510))
      .map(r=>[Math.max(b[k],r[k]),Math.min(b[k+2],r[k+2])]).filter(([u,v])=>v>u).sort((p,q)=>p[0]-q[0]);
    let end=b[k],gap=0;
    for(const [u,v] of segments){gap=Math.max(gap,u-end);end=Math.max(end,v);}
    return Math.max(gap,b[k+2]-end)<Math.min(850,(b[k+2]-b[k])*.48);
  }
  // 保留门两侧进出所需的区域。门扇之外另一侧也不能被沙发等家具封住。
  function approaches(s) {
    return (s.geometry.openings?.doors||[]).map(({rect:[x,y,u,v],len})=>{
      const reach=Math.min(780,Math.max(520,len*.75));
      return u-x>v-y ? [x+40,y-reach,u-40,v+reach] : [x-reach,y+40,u+reach,v-40];
    });
  }
  function clearances(s,r) {
    const blocked = s.furniture.filter(f=>!canCover(f)).map(rect);
    const opens=s.geometry.openings||{};
    for(const d of opens.doors||[]) {
      const [x,y]=d.h;
      const end=[x+(d.o[0]+d.c[0])*d.len,y+(d.c[1]+d.o[1])*d.len];
      blocked.push([Math.min(x,end[0]),Math.min(y,end[1]),Math.max(x,end[0]),Math.max(y,end[1])]);
    }
    return blocked;
  }
  function fits(r,box) {
    const [x,y,u,v]=box;
    const inside=(a,b)=>geometry.containsPoint(r.poly,a,b);
    if (![x,(x+u)/2,u].every(a=>[y,(y+v)/2,v].every(b=>inside(a,b)))) return false;
    return !r.poly.some(([a,b])=>a>x&&a<u&&b>y&&b<v);
  }
  // 平面图、导出图及 DXF 共用标签避让。优先保持原锚点，必要时再搜索房间内部。
  function labelPosition(r,{original,size,half,inset,points,radius,used,furnishings,penalty}){
    const [x0,y0,x1,y1]=bounds(r.poly);
    let best;
    const test=(x,y)=>{
      const rect=[x-half,y-size*.9,x+half,y+inset];
      if(!fits(r,rect))return;
      const hit=points.some(p=>overlap(rect,[p.x-radius,p.y-radius,p.x+radius,p.y+radius],30));
      const collides=used.some(b=>overlap(rect,b,size*.35));
      const onItem=furnishings.some(b=>overlap(rect,b));
      const score=Math.hypot(x-original[0],y-original[1])+(hit?1e6:0)+(collides?1e5:0)+(onItem?620:0)+(penalty?penalty(rect):0);
      if(!best||score<best.score)best={x,y,rect,score};
    };
    test(...original);
    if(!best||best.score>0){
      const xs=[],ys=[];
      for(let i=1;i<8;i++){xs.push(x0+(x1-x0)*i/8);ys.push(y0+(y1-y0)*i/8);}
      if(points.length){
        xs.push(x0+half+28,x1-half-28,original[0]);
        ys.push(y0+size*.9+28,y1-inset-28,original[1]);
      }
      for(const x of xs)for(const y of ys)test(x,y);
    }
    return best;
  }
  // 家具按实际朝向做投影，允许地毯与家具、台面与嵌入件叠放。
  function underCounter(f,host){
    if(f.type!=='dishwasher'||host?.type!=='counter'||f.counterId!==host.id||host.rot%90||
        (f.rot-host.rot)%360||f.d>host.d)return false;
    const box=rect(f),limit=rect(host);
    return box.every((v,i)=>i<2?v>=limit[i]-1:v<=limit[i]+1);
  }
  function collides(a,b) {
    if(!overlap(rect(a),rect(b),-20))return false;
    if((a.type==='counter'&&['stove','ksink'].includes(b.type))||
       (b.type==='counter'&&['stove','ksink'].includes(a.type)))return false;
    if(underCounter(a,b)||underCounter(b,a))return false;
    const alpha=a.rot*Math.PI/180,beta=b.rot*Math.PI/180;
    const projection=(f,theta)=>Math.abs(Math.cos(theta))*f.w/2+Math.abs(Math.sin(theta))*f.d/2;
    return [alpha,beta,alpha+Math.PI/2,beta+Math.PI/2].every(angle=>{
      const dist=Math.abs(Math.cos(angle)*(a.cx-b.cx)+Math.sin(angle)*(a.cy-b.cy));
      return dist+20<projection(a,angle-alpha)+projection(b,angle-beta);
    });
  }
  // 只对有实体墙段支撑的候选点做定位。以局部坐标投影到墙面，斜墙的包围盒不能当成整堵墙。
  // 图面记号默认向房内偏移约 165 mm，避开门窗端部和拆改、矮墙区域。
  function wallMounts(s) {
    const {doors=[],wins=[],slides=[]}=s.geometry.openings||{};
    const openings=[...doors,...wins,...slides];
    const holes=openings.map(o=>o.rect||o);
    const walls=s.geometry.walls.flatMap((w,i)=>{
      if(s.demolished.includes('w'+i)||geometry.wallKind(w)==='low')return [];
      return geometry.splitAtOpenings(w,openings).flatMap(segment=>{
        const {a,b}=geometry.wallCenterline(segment),len=geometry.wallSegLen(segment);
        if(len<110)return [];
        return [{a,len,c:(b.x-a.x)/len,t:(b.y-a.y)/len,half:geometry.wallThickOf(segment)/2}];
      });
    });
    return (x,y,auto=false)=>walls.some(({a,len,c,t,half})=>{
      const dx=x-a.x,dy=y-a.y,along=dx*c+dy*t,across=dy*c-dx*t;
      const depth=Math.abs(across)-half;
      if(along<50||along>len-50||depth<0||depth>255||auto&&Math.abs(depth-165)>55)return false;
      const u=x+Math.sign(across)*t*depth,v=y-Math.sign(across)*c*depth;
      return !holes.some(h=>overlap([u-125,v-125,u+125,v+125],h));
    });
  }

  function linkChanged(s,pt) {
    if(!pt.itemId)return false;
    const f=s.furniture.find(f=>f.id===pt.itemId);
    return !f||![pt.anchorX,pt.anchorY].every(Number.isFinite)||
      Math.hypot(f.cx-pt.anchorX,f.cy-pt.anchorY)>150||f.rot!==pt.anchorRot;
  }
  function spaceConflicts(s){
    const obstacles=s.furniture.filter(f=>!canCover(f));
    const doors=clearances({...s,furniture:[]}),walk=approaches(s);
    const messages=[];
    for(const [i,f] of obstacles.entries()){
      const room=roomAt(s,f.cx,f.cy);
      const label=(room?roomName(s,room)+' · ':'')+f.name;
      const warn=message=>messages.push({label:label+message,view:'soft',sel:{kind:'furn',id:f.id}});
      if(!room){warn('的中心在房间外，请调整。');continue;}
      if(f.counterId&&!underCounter(f,s.furniture.find(it=>it.id===f.counterId)))warn('与原台下机位不匹配，请重新核对橱柜。');
      const box=rect(f);
      if(doors.some(b=>overlap(box,b,-30)))warn('靠近门扇开启范围，请核实净空。');
      else if(walk.some(b=>overlap(box,b,-80)))warn('占用门口通道，请核对实际进出净宽。');
      const other=obstacles.find((m,j)=>j<i&&collides(f,m));
      if(other)warn('与'+other.name+'平面重叠，请核对位置。');
      const [x,y,u,v]=box;
      // 离墙小于 25 mm 的偏差忽略，避免把贴墙柜体和计算误差报成碰撞。
      if(f.rot%90===0&&u-x>50&&v-y>50&&!fits(room,[x+25,y+25,u-25,v-25]))
        warn('超出房间轮廓，请核实墙边位置。');
    }
    return messages;
  }
  // 只认明确说出的人数。无数字的“父母同住”仍可记录，不能由此假定全家的总人数。
  function household(text=''){
    const t=String(text).replace(/\s/g,'');
    const match=[...t.matchAll(/(?:一家)?([一二三四五六七八九十两]|\d{1,2})(?:口(?!插座|网口|开关|充电器|面板)(?:之家|人)?|人(?:一起住|居住|常住|同住|住|家庭))|(?:常住|住了|家里有|共住)([一二三四五六七八九十两]|\d{1,2})人|([一二三四五六七八九两]|\d)大([一二三四五六七八九两]|\d)小/g)].at(-1);
    if(!match)return {count:0,label:t.match(/[小孩夫妻宝宝老人父母]+同住/)?.[0]};
    const number=n=>Number(n)||(n==='两'?2:'一二三四五六七八九十'.indexOf(n)+1);
    return {count:match[3]?number(match[3])+number(match[4]):number(match[1]||match[2]),label:match[0]};
  }
  // 依照平面家具规格初筛，不能从人数推断谁同床。移动、改尺寸或导入旧方案都重新核对。
  function living(s,expected=0){
    const profile=String(s.design.residents).trim();
    const count=expected||household(/^(?:[一二三四五六七八九十两]|\d{1,2})人$/.test(profile)?'常住'+profile:profile).count;
    const beds=s.furniture.filter(f=>f.type==='bed'&&f.w>=800&&f.d>=1800&&roomAt(s,f.cx,f.cy));
    const places=beds.reduce((sum,f)=>sum+(f.w>=1500?2:1),0);
    const missing=Math.max(0,count-places),warnings=[];
    if(missing)warnings.push('床位初筛 · '+count+' 人常住，图上约 '+places+' 个床位，还差 '+missing+' 个。请核对分房和同住安排。');
    const tables=s.furniture.filter(f=>f.type==='table'||f.type==='roundtable'&&!/茶桌/.test(f.name));
    const seats=s.furniture.filter(f=>f.type==='chair'&&tables.some(table=>
      overlap(rect(table),rect(f),650)&&roomAt(s,table.cx,table.cy)?.id===roomAt(s,f.cx,f.cy)?.id)).length;
    if(seats<count&&s.furniture.length)warnings.push('用餐提醒 · '+(tables.length?'餐桌旁约有 '+seats+' 把椅子':'图上还没有餐桌')+'，请确认 '+count+' 人如何一起用餐。');
    return {count,beds,places,tables,seats,missing,warnings};
  }
  function issues(s) {
    const d=s.design, p=d.points, warnings=[];
    const add=(label,view,sel=null)=>warnings.push({label,view,sel});
    if (!isMeasured(s)) add('缺少真实长度，面积和面层费用暂不计入。','base');
    if (s.geometry.calib?.mode==='area') add('比例来自面积反推，请用已知长度复核。','base');
    if (d.review || s.geometry.source==='ai-draft') add('读图草稿待确认，核对墙体、房间与门窗。','base');
    if (!usable(s).length || d.dirty) add('房间边界待更新，请检查闭合后重新识别。','base');
    if (s.geometry.openings?.doors?.some(dr=>dr._heuristic)) add('候选门洞待核对，请确认类型、方向和入户门。','base');
    if (!s.geometry.openings?.doors?.some(dr=>dr.entry)) add('未标记入户门，无法核对入户动线。','base');
    if (s.demolished.length) add('拆改仅记录意向，需现场鉴定与审批。','base');
    if (s.geometry.rooms.some(r=>/^房间\s*\d+/.test(roomName(s,r)))) add('有未命名空间，建议先指定用途。','layout');
    for(const message of living(s).warnings)add(message,'layout');
    if (!s.furniture.length) add('尚未布置家具与设备，电路需求可能变化。','soft');
    if (!p.length) add('尚未规划电路点位。','electric');
    if (p.some(t=>t.height==null)) add('有点位缺少安装高度，请与专业人员现场复核。','electric');
    if (p.some(t=>t.kind==='switch'&&!p.some(l=>l.kind==='light'&&l.id===t.controls))) add('开关与灯位的控制关系待补充。','electric');
    if(p.some(t=>t.kind!=='light'&&isWet(roomName(s,roomAt(s,t.x,t.y)))))
      add('厨卫或阳台有用电需求，需现场核实水源、分区与防护条件。','electric');
    const supported=wallMounts(s);
    for(const f of s.furniture){
      if(p.length&&appliances.has(f.type)&&!['stove','tv'].includes(f.type)&&!p.some(pt=>pt.kind==='appliance'&&pt.itemId===f.id))
        add(roomName(s,roomAt(s,f.cx,f.cy))+' · '+f.name+'未关联设备电源。请核对已有预留或补充需求。','electric',{kind:'furn',id:f.id});
      if(f.counterId&&underCounter(f,s.furniture.find(it=>it.id===f.counterId)))
        add(roomName(s,roomAt(s,f.cx,f.cy))+' · '+f.name+'拟嵌入台下，需核对柜体净高、开门、给排水和改柜费用。','soft',{kind:'furn',id:f.id});
    }
    for (const pt of p) {
      const sel={kind:'point',id:pt.id};
      if (!roomAt(s,pt.x,pt.y)) add(pt.code+' 不在房间内，请核实位置。','electric',sel);
      else if(pt.kind!=='light'&&!supported(pt.x,pt.y))
        add(pt.code+' 附近没有可用墙面，请复核墙体或注明地插等特殊安装方式。','electric',sel);
      if(pt.reserveType&&!pt.itemId)add(pt.code+' '+(pt.note||'设备')+'电源尚未关联设备。请按机型核对位置。','electric',sel);
      if (linkChanged(s,pt))
        add(pt.code+' 关联物件已移动或移除，请重新定位。','electric',sel);
    }
    if(!d.dirty)warnings.push(...spaceConflicts(s));
    if(typeof Circulation!=='undefined')for(const path of Circulation.audit(s)){
      if(!path.pass)add(roomName(s,path.room)+' · 以 '+Circulation.side+' mm 宽度试走，门间未找到连续通道，请核对。','layout',{kind:'room',id:path.room.id});
    }
    if(d.defects.length){
      const sig=signatures(s);
      for(const item of outstanding(s,sig))add(item.code+' · '+defectLabel(item,sig)+' · '+item.text,'tasks');
    }
    const b=budget(s);
    if (b.remaining<0) add('已列项目超出目标 '+money(-b.remaining)+'。','budget');
    return warnings;
  }

  // 复核记录绑定实际图纸内容。上游数据变化后保留原记录，但需重新确认。
  function signatures(s) {
    const hash=parts=>{
      const str=JSON.stringify(parts);
      let n=2166136261;
      for (let i=0;i<str.length;i++) n=Math.imul(n^str.charCodeAt(i),16777619);
      return (n>>>0).toString(36);
    };
    const g=s.geometry,d=s.design;
    const survey=hash([g.walls,g.rooms.map(r=>r.poly),g.openings,g.calib,d.height,d.review,d.dirty]);
    const layout=hash([survey,s.demolished,s.furniture.map(f=>[f.id,f.cx,f.cy,f.w,f.d,f.rot])]);
    const electric=hash([layout,d.points]);
    const finish=hash([survey,s.rooms,d.loss]);
    const buy=hash([layout,s.furniture.map(f=>[f.name,f.color,f.spec,f.status]),d.extras]);
    return {survey,layout,electric,hidden:electric,finish,buy,handover:hash([buy,electric,finish,d.prices])};
  }
  // 只保留采纳时的事实和提醒，后续手动修改由内容签名识别。
  function recordDecision(s,option){
    const stamps=signatures(s);
    const notes=option.notes.filter(t=>!/^目标 |^风格 ·|^一家.+目标/.test(t));
    const warnings=option.warnings.filter(t=>!/^仅标注用电|^已列项目仍超|^已列费用仍超/.test(t));
    s.design.decisions.push({title:option.title,notes:notes.slice(0,24),warnings:warnings.slice(0,12),
      stamp:stamps.handover,amount:option.price,time:Date.now()});
    s.design.decisions=s.design.decisions.slice(-12);
  }
  const defectStates={open:'待整改',review:'待复验',closed:'已复验'};
  function defectLabel(item,sig){
    return item.state==='closed'&&item.verifiedStamp!==sig[item.stage]?'变更后待复验':defectStates[item.state];
  }
  function outstanding(s,sig=signatures(s),stage){
    return s.design.defects.filter(item=>(!stage||stage==='handover'||item.stage===stage)
      &&defectLabel(item,sig)!==defectStates.closed);
  }
  function saveDefect(s,fields,now=Date.now()){
    const records=s.design.defects,old=records.find(r=>r.id===fields.id);
    if(!checklist.some(([k])=>k===fields.stage)||!Object.hasOwn(defectStates,fields.state)
        ||!fields.text?.trim())throw new Error('请填写问题和对应节点');
    if(fields.state==='closed'&&!fields.result?.trim())throw new Error('请记录现场复验结果');
    const item={...fields,id:old?.id||uid(),code:old?.code||'R'+String(records.length+1).padStart(2,'0'),
      createdAt:old?.createdAt||now,updatedAt:now,verifiedStamp:'',verifiedAt:null};
    if(item.state==='closed'){
      item.verifiedStamp=signatures(s)[item.stage];
      item.verifiedAt=now;
    }
    // 记录一次问题后，节点和交接仍需人工重新核对。保留上次签名、时间和备注。
    for(const stage of new Set([item.stage,old?.stage,'handover'])){
      if(stage&&s.design.tasks[stage]?.stamp)s.design.tasks[stage].recheck=true;
    }
    if(old)records.splice(records.indexOf(old),1,item);
    else records.push(item);
    return item;
  }
  const complete=(s,id,sig=signatures(s))=>s.design.tasks[id]?.stamp===sig[id]&&
    !s.design.tasks[id].recheck&&!outstanding(s,sig,id).length;
  // 从当前项目推导下一步。重进项目和导入交付包都无需依赖对话历史。
  function checkIn(s){
    const d=s.design,last=d.decisions.at(-1),sig=signatures(s);
    const stale=checklist.filter(([id])=>d.tasks[id]?.stamp&&!complete(s,id,sig));
    const remaining=checklist.filter(([id])=>!complete(s,id,sig));
    const tasks=checklist.length-remaining.length;
    const b=budget(s);
    const missing=d.points.filter(p=>p.height==null).length;
    const moved=d.points.filter(p=>linkChanged(s,p)).length;
    const next=remaining[0],actions=[];
    const offer=(key,label,detail)=>actions.push({key,label,detail});
    const pending=outstanding(s,sig);
    if(pending.length)offer('site','跟进 '+pending.length+' 条现场整改',pending[0].code+' · '+defectLabel(pending[0],sig)+' · '+pending[0].text);
    if(stale.length&&!pending.length)offer('site','复核变更涉及的 '+stale.length+' 个节点',stale.map(t=>t[1]).join('、')+'，已保留原备注。');
    if(moved)offer('electric-list','重新核对 '+moved+' 处关联点位','部分家具已移动或移除，点位仍保留在原处。');
    if(b.remaining<0)offer('budget','查看超出的 '+money(-b.remaining),'这是已列项目与目标预算的差额。');
    const spatial=issues(s).find(i=>['soft','layout','base'].includes(i.view));
    if(spatial)offer('deliver','查看平面待确认项',spatial.label);
    if(!d.points.length)offer('auto-points','按家具位置补齐电路需求','先预览灯位、开关、插座和网络口，再决定是否采纳。');
    else if(!moved&&missing)offer('electric-list','核对 '+missing+' 处安装高度','点选编号定位，和电气专业人员确认点位、设备及控制关系。');
    if(!pending.length&&!stale.length&&next)offer('site','下一步 · '+next[1],next[2]);
    if(!(b.remaining<0))offer('budget','核对费用与报价','已列 '+b.lines.length+' 项，可以改价或补录人工、运费等费用。');
    if(!next)offer('deliver','整理交付资料','现场记录已经全部勾选，仍需核对专业图纸及签字文件。');
    return {last,changed:!!last&&last.stamp!==sig.handover,b,tasks,actions:actions.slice(0,3)};
  }
  return {init,clone,amount,money,kinds,themes,ceilings,rates,appliances,groups,checklist,budget,roomBudget,majorCosts,household,living,issues,
    defectStates,defectLabel,outstanding,saveDefect,rect,overlap,canCover,underCounter,collides,spaceConflicts,wallMounts,linkChanged,obstructsSlide,approaches,clearances,fits,labelPosition,roomAt,roomName,usable,totalArea,perimeter,bounds,isMeasured,isWet,point,signatures,complete,checkIn,recordDecision};
})();
