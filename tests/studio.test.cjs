'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const model = require('../server/src/designer');

// 按正式页面顺序运行浏览器脚本，不复制业务逻辑，也不要求测试机器安装模型、WebGL 或 Python。
function studio(extra={}) {
  const ctx = vm.createContext({
    TEMPLATE_BOUNDS:{x:-1850,y:-1750,w:15600,h:14100}, ...extra
  });
  for(const name of ['wall-workbench','studio/catalog','studio/trace','studio/annotations','studio/design','studio/circulation','studio/intent',
    'studio/brief','studio/equipment','studio/planner','studio/projects','studio/site','studio/cad','studio/delivery','studio/compare']){
    const filename=resolve(__dirname,'..',name+'.js');
    vm.runInContext(readFileSync(filename,'utf8'),ctx,{filename});
  }
  ctx.area=ctx.WallWorkbench.polyAreaM2;
  return vm.runInContext('({WallWorkbench,Trace,Annotations,Design,Circulation,Intent,Brief,Planner,Projects,Site,Cad,Delivery,Compare,defaultState})',ctx);
}
const {WallWorkbench:W,Trace,Annotations,Design:D,Circulation,Intent,Brief,Planner,Projects,Site,Cad,Delivery,Compare,defaultState}=studio();
const sample=()=>D.init(defaultState());
const simple=v=>JSON.parse(JSON.stringify(v));
const propose=(s,t,focus)=>Planner.proposals(s,Intent.parse(s,t,focus));
const first=(s,t,focus)=>{
  const result=propose(s,t,focus);
  assert.ok(result.options?.length,result.ask||t);
  return result.options[0].state;
};
const room=(s,id)=>s.geometry.rooms.find(r=>r.id===id);
const selection=(kind,id)=>({kind,id});
const wallLoop=poly=>poly.map((a,i)=>[...a,...poly[(i+1)%poly.length],'n',200]);

test('凹形空间按真实内轮廓算面积，开放轮廓不补成矩形',()=>{
  const walls=wallLoop([[0,0],[6000,0],[6000,3000],[3000,3000],[3000,5000],[0,5000]]);
  const spaces=W.findRoomsFromWalls(walls);
  assert.equal(spaces.length,1);
  assert.equal(W.polyAreaM2(spaces[0].poly),21.84);
  assert.equal(W.containsPoint(spaces[0].poly,4000,4000),false);
  assert.equal(W.findRoomsFromWalls(walls.slice(1)).length,0);
});
test('纯像素提取轴向墙线，白底和照片状深色底不回落到样板',()=>{
  const w=400,h=300,placement={x:-400,y:200,w:8000,h:6000};
  const data=new Uint8ClampedArray(w*h*4).fill(255);
  assert.equal(Trace.detect(data,w,h,placement).length,0);
  const bar=(x,y,u,v)=>{for(let a=x;a<u;a++)for(let b=y;b<v;b++)data.fill(0,(b*w+a)*4,(b*w+a)*4+3);};
  bar(20,20,380,28);bar(20,272,380,280);bar(20,20,28,280);bar(372,20,380,280);bar(196,20,204,280);
  const walls=Trace.detect(data,w,h,placement);
  assert.equal(walls.length,5);
  assert.equal(W.findRoomsFromWalls(walls).length,2);
  bar(0,0,w,h);
  assert.equal(Trace.detect(data,w,h,placement).length,0);
  assert.throws(()=>Trace.toWorld({walls,meta:{engine:'stub-heuristic-v1'}},placement),/保留现有图纸/);
});
test('外部墙线、窗和房间平移至底图原点，保留输入数据',()=>{
  const input={walls:[[0,0,4000,0,'n',200]],rooms:[{poly:[[0,0],[3500,0],[0,3500]],at:[20,50]}],
    openings:{wins:[[2000,0,3000,200]]}};
  const moved=Trace.toWorld(input,{x:-200,y:500});
  assert.deepEqual(simple(moved.walls[0]),[-200,500,3800,500,'n',200]);
  assert.deepEqual(simple(moved.wins[0]),[1800,500,2800,700]);
  assert.deepEqual(simple(moved.rooms[0].at),[-180,550]);
  assert.equal(input.walls[0][0],0);
});
test('长度、面积标定和门窗比例同源，绘图开洞不破坏空间识别',()=>{
  const a={x:0,y:0},b={x:3000,y:4000};
  assert.equal(W.calibFactor(a,b,10000).factor,2);
  assert.equal(W.calibFactor(a,a,10000),null);
  assert.equal(W.calibFactorFromArea(25e6,100).factor,2);
  const walls=wallLoop([[0,0],[6000,0],[6000,4000],[0,4000]]);
  const door=W.makeDoorOnWall(walls[0],{x:3200,y:0},true);
  const cut=W.splitAtOpenings(walls[0],[door]);
  assert.equal(cut.length,2);
  assert.equal(cut.reduce((sum,w)=>sum+W.wallSegLen(w),0),5100);
  assert.equal(W.scaleDoors([door],a,2)[0].len,1800);
  const rooms=W.findRoomsFromWalls(walls);
  assert.equal(W.polyAreaM2(W.scaleRooms(rooms,a,2)[0].poly),4*W.polyAreaM2(rooms[0].poly));
  assert.equal(W.wallSegLen(walls[0]),6000);
});
test('未知比例、未确认空间和改墙后分别暂停排布，工程量不冒充实测值',()=>{
  const s=sample();
  s.furniture=[];s.geometry.source='ai-draft';s.design.knownScale=false;s.design.review=true;
  assert.equal(D.budget(s).total,0);
  assert.equal(propose(s,'给我全屋方案').action,'scale');
  s.geometry.calib=W.calibFactor({x:0,y:0},{x:1000,y:0},1200);
  assert.equal(propose(s,'给我全屋方案').action,'accept');
  s.design.dirty=true;
  assert.equal(D.budget(s).ready,false);
  assert.equal(propose(s,'给我全屋方案').action,'walls');
});
test('三居示例中飘窗只列台面，人工补录和单价覆盖与 CSV 合计一致',()=>{
  const s=sample();
  assert.equal(D.usable(s).length,11);
  assert.equal(D.amount(D.totalArea(s)),87.18);
  const initial=D.budget(s);
  assert.equal(initial.total,115664.41);
  assert.equal(initial.lines.filter(l=>l.id.endsWith('-bay1')).length,1);
  const line=initial.lines.find(l=>l.id==='floor-master');
  s.design.prices[line.id]=0;
  s.design.extras.push({id:'water',name:'防水',group:'other',qty:1.5,unit:'项',price:587});
  const b=D.budget(s), report=Delivery.reports(s,b)['费用明细'];
  assert.equal(b.total,D.amount(initial.total-line.cost+880.5));
  assert.equal(report.at(-1)[6],b.total);
  assert.equal(D.amount(report.slice(1,-1).reduce((sum,r)=>sum+r[6],0)),b.total);
});
test('组合需求会产出两个可行提案，原图、原价格和家具不被预览污染',()=>{
  const s=sample(), before=JSON.stringify(s);
  const {options}=propose(s,'一家三口，预算十五万，喜欢原木，客厅要双人办公');
  assert.equal(JSON.stringify(s),before);
  assert.equal(options.length,2);
  for(const [i,o] of options.entries()){
    assert.equal(o.state.design.target,150000);
    assert.equal(o.state.design.style,'oak');
    assert.equal(o.state.design.residents,'一家三口');
    assert.equal(o.state.furniture.length,49);
    assert.equal(o.state.design.points.length,40);
    assert.equal(D.spaceConflicts(o.state).length,0);
    const desk=o.state.furniture.find(f=>f.id===o.focus.id);
    assert.equal(desk.w,i?1800:2200);
    assert.equal(D.roomAt(o.state,desk.cx,desk.cy).id,'living');
    assert.equal(o.price,D.budget(o.state).total);
    assert.equal(o.state.design.points.filter(p=>p.itemId===desk.id).length,3);
    const next=first(o.state,'再加个网口',o.focus);
    assert.equal(next.design.points.at(-1).kind,'network');
    assert.equal(next.design.points.at(-1).itemId,desk.id);
    assert.equal(next.design.points.length,41);
  }
  assert.equal(options[0].price-options[1].price,297);
});
test('仅规划电路不会改动家具或饰面，开关控制与物件关联不重复',()=>{
  const s=sample();
  const p=first(s,'帮我设计全屋电路，不动家具');
  assert.deepEqual(p.furniture,s.furniture);
  assert.deepEqual(p.rooms,s.rooms);
  assert.equal(p.design.points.length,37);
  const pts=p.design.points;
  assert.equal(new Set(pts.map(p=>p.code)).size,pts.length);
  for(const sw of pts.filter(p=>p.kind==='switch')){
    const light=pts.find(p=>p.id===sw.controls);
    assert.equal(light.kind,'light');
    assert.equal(D.roomAt(s,sw.x,sw.y).id,D.roomAt(s,light.x,light.y).id);
  }
  assert.match(propose(p,'再规划全屋电路').ask,/已有基础点位/);
  assert.ok(D.issues(p).some(i=>i.label.includes('防护')));
});

test('否定条件优先，单独改软装、硬装或工位时保留其他范围',()=>{
  const s=sample();
  assert.deepEqual(first(s,'全屋试试胡桃木，保留地板').rooms,s.rooms);
  assert.deepEqual(first(s,'只改硬装，试试胡桃木').furniture,s.furniture);
  assert.deepEqual(first(s,'只改软装，试试奶油风').rooms,s.rooms);
  assert.equal(first(s,'给客厅安排双人办公，不需要电路').design.points.length,0);
  assert.equal(first(s,'全屋方案，不要家具，不要电路').design.points.length,0);
  assert.ok(propose(s,'不需要电路').ask);
  const floor=first(s,'不动家具，客厅换成胡桃木地板');
  assert.equal(floor.rooms.living.mat,'walnut');
  assert.equal(floor.rooms.master.mat,s.rooms.master.mat);
  assert.deepEqual(floor.furniture,s.furniture);
});
test('多个空间分别执行，并在有两个阳台时请求澄清',()=>{
  const s=sample();
  const p=first(s,'厨房加两个插座，客厅双人办公');
  const pts=p.design.points.filter(pt=>D.roomAt(p,pt.x,pt.y).id==='kitchen');
  assert.equal(pts.length,2);
  assert.ok(pts.every(p=>p.kind==='outlet'));
  assert.equal(propose(s,'阳台加插座').action,'room');
  const q=first(s,'阳台加插座',selection('room','laundry'));
  const t=q.design.points[0];
  assert.equal(D.roomAt(q,t.x,t.y).id,'laundry');
  assert.equal(propose(s,'把承重墙拆掉').options,undefined);
});
test('显式点选优先，点位的编号、手填费用与备注跟随物件保留',()=>{
  const s=sample(), desk=s.furniture.find(f=>f.type==='desk');
  const focus=selection('furn',desk.id);
  const p=first(s,'再加两个插座',focus);
  assert.equal(p.design.points.length,2);
  assert.ok(p.design.points.every(pt=>pt.itemId===desk.id));
  const pt=p.design.points[0];
  p.design.prices['point-'+pt.id]=123.45;
  pt.note='保留原有插座';
  const moved=first(p,'向右移 20 厘米',focus);
  assert.ok(D.linkChanged(moved,pt));
  assert.ok(D.issues(moved).some(i=>i.sel?.id===pt.id));
  const linked=first(moved,'跟随家具调整点位');
  assert.equal(linked.design.points[0].id,pt.id);
  assert.equal(linked.design.points[0].code,pt.code);
  assert.equal(linked.design.points[0].note,pt.note);
  assert.ok(linked.design.points.every(p=>!D.linkChanged(linked,p)));
  assert.equal(D.budget(linked).byGroup.electric,228.45);
});
test('碰撞检查允许灶具与台面叠放，能发现柜体和门扇范围冲突',()=>{
  const s=sample();
  assert.equal(D.spaceConflicts(s).length,0);
  const desk=s.furniture.find(f=>f.type==='desk');
  s.furniture.push({...desk,id:'duplicate'});
  assert.ok(D.spaceConflicts(s).some(i=>i.label.includes('重叠')));
  Object.assign(desk,{cx:5120,cy:8700});
  assert.ok(D.spaceConflicts(s).some(i=>i.label.includes('门扇')));
});
test('上游修改后只提示受影响的验收节点，保留原记录',()=>{
  const s=first(sample(),'规划全屋电路'), stamps=D.signatures(s);
  for(const [key] of D.checklist)s.design.tasks[key]={stamp:stamps[key],note:'现场照片已核'};
  s.design.points[0].height=1300;
  for(const k of ['electric','hidden','handover'])assert.equal(D.complete(s,k),false);
  for(const k of ['survey','layout','finish','buy'])assert.equal(D.complete(s,k),true);
  assert.equal(s.design.tasks.electric.note,'现场照片已核');
  s.furniture[0].cx+=500;
  assert.equal(D.complete(s,'layout'),false);
  assert.equal(D.complete(s,'buy'),false);
  assert.equal(D.complete(s,'survey'),true);
  s.rooms.master.mat='vinyl';
  assert.equal(D.complete(s,'finish'),false);
  assert.match(Delivery.reports(s,D.budget(s))['现场复核'][3][3],/变更后待复核/);
});
test('旧版完整存档和新版交付文件可重新编辑，交付副本不带底图、历史或未采纳需求',()=>{
  const legacy=Projects.validate(defaultState());
  assert.equal(legacy.furniture.length,46);
  assert.equal(legacy.design.schema,2);
  legacy.design.pending='未采纳的私有信息';legacy.design.lastGoal='最后一次消息';
  legacy.chat=[{text:'临时聊天'}];legacy.underlay={imageDataUrl:'data:image/png;base64,AAAA'};
  const plain=Delivery.planFile(legacy);
  assert.doesNotMatch(plain,/临时聊天|最后一次消息|未采纳的私有信息|data:image/);
  assert.equal(Projects.validate(JSON.parse(plain)).geometry.rooms.length,13);
  assert.equal(legacy.design.pending,'未采纳的私有信息');
  assert.throws(()=>Projects.validate({技术存档:{designSummary:{}}}),/design.json/);
});
test('拒绝重复编号、危险键名和异常值，防止 CSV 把文本解释成公式',()=>{
  const s=sample();
  s.furniture[0].id='__proto__';
  assert.throws(()=>Projects.validate(s),/无效/);
  const p=sample();p.furniture[0].id=p.furniture[1].id;
  assert.throws(()=>Projects.validate(p),/无效/);
  const c=sample();c.geometry.rooms[0].poly[0][0]=Infinity;
  assert.throws(()=>Projects.validate(c),/无效/);
  const data=Delivery.csv([[' =1+1','@部门','含"引号',-34.56]]);
  assert.ok(data.startsWith('\ufeff'));
  assert.match(data,/"' =1\+1","'@部门","含""引号","-34\.56"/);
});
test('旧工作区损坏时先留存原文，保留恢复证据',async()=>{
  const records=new Map([['huxing-design-v1','{broken-json']]);
  const {Projects}=studio({localStorage:{getItem:key=>records.get(key),setItem:(key,value)=>records.set(key,value)}});
  await assert.rejects(Projects.initial(),/无法解析/);
  const recovery=Array.from(records.keys()).find(k=>k.startsWith('huxing-design-v1-recovery-'));
  assert.equal(records.get(recovery),'{broken-json');
});
test('语言模型只接收允许的字段，返回未识别意图、房间或样式时不执行',async()=>{
  const response=(result)=>async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    const body=JSON.parse(init.body);
    const prompt=JSON.parse(body.messages.at(-1).content);
    assert.equal(prompt.imageDataUrl,undefined);
    assert.equal(prompt.request,'需要安静看书');
    return {ok:true,json:async()=>({message:{content:JSON.stringify(result)}})};
  };
  const request={rooms:['主卧'],request:'需要安静看书',imageDataUrl:'should-not-forward'};
  const good={intent:'reading',room:'主卧',style:'none',answer:'留出一处安静的单椅位置。'};
  assert.deepEqual(await model.interpret(request,'test',response(good)),good);
  for(const bad of [{intent:'unknown'},{room:'其他'},{style:'custom'}]){
    await assert.rejects(model.interpret(request,'test',response({...good,...bad})),/model-schema/);
  }
  assert.equal(await model.discover(async()=>{throw new Error('离线')}),null);
  const q=Intent.parse(sample(),'厨房加两个插座',null,{intent:'reading',room:'主卧',style:'cream'});
  assert.equal(q.intent,'outlet');assert.equal(q.room.id,'kitchen');assert.equal(q.theme,null);
});

function practiceHome(){
  const w=1200,h=1000, data=new Uint8ClampedArray(w*h*4).fill(255);
  const wall=(x,y,u,v)=>{
    const left=120+x-(x===u?9:0),right=120+u+(x===u?9:0);
    for(let j=120+y-(y===v?9:0);j<120+v+(y===v?9:0);j++){
      for(let i=left;i<right;i++)data.fill(0,(j*w+i)*4,(j*w+i)*4+3);
    }
  };
  [[0,0,960,0],[0,0,0,760],[960,0,960,760],[0,760,450,760],[550,760,960,760],
    [350,0,350,170],[350,260,350,470],[350,560,350,760],[0,360,350,360],
    [690,0,690,140],[690,230,690,400],[690,480,690,570],[690,320,960,320],[690,570,960,570]].forEach(a=>wall(...a));
  const walls=Trace.detect(data,w,h,{x:0,y:0,w:12000,h:10000});
  assert.equal(walls.length,14);
  assert.equal(W.findRoomsFromWalls(walls).length,0);
  const doors=W.doorGaps(walls);
  assert.deepEqual(simple(doors.map(d=>d.len)),[1000,900,900,900,800]);
  assert.ok(doors.every(d=>d._heuristic&&!d.entry));
  assert.equal(W.doorGaps(walls,doors).length,0);
  assert.equal(W.doorGaps(walls,[doors[0].rect]).length,4);
  const spaces=W.findRoomsFromWalls(walls,{openings:doors});
  assert.equal(spaces.length,5);
  assert.equal(D.amount(spaces.reduce((n,r)=>n+W.polyAreaM2(r.poly),0)),66.03);
  const post=require('../server/src/engine/semanticPost').applySemanticPost({walls});
  assert.equal(post.openings.doors.length,5);
  assert.equal(post.rooms.length,5);
  doors[0].entry=true;
  doors[0].h[0]+=doors[0].len;doors[0].c=[-1,0];doors[0].o=[0,-1];
  doors.forEach((d,i)=>{delete d._heuristic;if(i===1||i===2)d.o[0]=-1;});
  const names=['主卧','客厅','厨房','卫生间','书房'];
  const rooms=Object.fromEntries(spaces.map((r,i)=>[r.id,{name:names[i],wall:'warm-white',mat:'wood'}]));
  const s=D.init({...defaultState(),furniture:[],rooms,
    geometry:W.packGeometry(walls,spaces,{source:'custom',openings:{doors}})});
  s.design.knownScale=true;
  return s;
}

test('带门洞的读图练习按墙线缺口闭合，门宽读数和净面积不偏一个像素',()=>{
  const s=practiceHome(),spaces=s.geometry.rooms;
  const {options}=propose(s,'帮我设计一套全屋布置方案，预算12万');
  assert.equal(options.length,2);
  for(const {state} of options){
    assert.equal(state.furniture.length,16);
    assert.equal(state.design.points.length,15);
    assert.equal(D.spaceConflicts(state).length,0);
    assert.equal(D.issues(state).filter(i=>!/安装高度|防护条件/.test(i.label)).length,0);
    const [route]=Circulation.audit(state);
    assert.equal(route.doors.length,5);
    assert.equal(route.pass,true);
    const table=state.furniture.find(f=>f.type==='table');
    const others=state.furniture.filter(f=>f!==table&&f.type!=='chair'&&!D.canCover(f));
    for(const chair of state.furniture.filter(f=>f.type==='chair')){
      const box=D.rect(chair);
      const axis=chair.rot%180===0?1:0;
      const k=axis+((axis?chair.cy-table.cy:chair.cx-table.cx)>0?2:0);
      box[k]+=k>1?350:-350;
      assert.ok(D.fits(spaces[1],box));
      assert.ok(!others.some(f=>D.overlap(box,D.rect(f))));
    }
  }
  assert.equal(W.doorGaps([[0,0,2000,0,'n',200],[3000,0,4000,0,'n',200],[2500,-1500,2500,1500,'n',200]]).length,0);
});

test('电视柜、书桌与阳台通道分开，椅后仍有拉椅空间',()=>{
  const s=sample(),original=s.furniture.find(f=>f.type==='tvstand');
  const {options}=propose(s,'客厅双人办公');
  assert.equal(original.w,2400);
  assert.equal(options.length,2);
  for(const [i,o] of options.entries()){
    const tv=o.state.furniture.find(f=>f.id===original.id);
    const desk=o.state.furniture.find(f=>f.id===o.focus.id);
    const chairs=o.state.furniture.filter(f=>f.type==='officechair'&&o.highlights.includes(f.id));
    assert.equal(tv.w,i?2400:1550);
    assert.equal(tv.rot,desk.rot);
    assert.equal(chairs.length,2);
    assert.equal(D.overlap(D.rect(tv),D.rect(desk),70),false);
    const obstacles=o.state.furniture.filter(f=>!chairs.includes(f)&&!D.canCover(f)).map(D.rect);
    for(const f of chairs){
      const box=D.rect(f);
      if(i)box[1]-=420;else box[3]+=420;
      assert.ok(D.fits(room(s,'living'),box));
      assert.ok(!obstacles.some(other=>D.overlap(box,other,25)));
    }
    for(const slide of s.geometry.openings.slides){
      assert.equal(D.obstructsSlide(D.rect(desk),slide,obstacles),false);
    }
    assert.equal(D.spaceConflicts(o.state).length,0);
  }
  s.design.prices['item-'+original.id]=5000;
  const protectedResult=propose(s,'客厅双人办公');
  assert.ok(protectedResult.options.every(o=>o.state.furniture.find(f=>f.id===original.id).w===2400));
});

test('采纳取舍随图纸导出，修改实际开销后保留原决策和版本签名',()=>{
  const o=propose(sample(),'一家三口，预算十五万，喜欢原木，客厅要双人办公').options[1];
  const s=o.state;
  assert.equal(s.design.decisions.length,0);
  D.recordDecision(s,o);
  const restored=Projects.validate(JSON.parse(Delivery.planFile(s)));
  const record=restored.design.decisions[0];
  assert.equal(record.title,o.title);
  assert.equal(record.amount,D.budget(s).total);
  assert.match(record.notes.join(' '),/保留 2400 mm 电视柜/);
  assert.match(record.warnings.join(' '),/电视接口/);
  assert.equal(record.stamp,D.signatures(restored).handover);
  restored.design.prices['floor-master']=12;
  assert.notEqual(record.stamp,D.signatures(restored).handover);
  assert.equal(record.amount,o.price);
});

test('尺寸和房间名称按位置匹配，有冲突的候选不会直接采用',()=>{
  const png=require('../server/src/annotations').validImage;
  const img=readFileSync(resolve(__dirname,'../demo-openings.png'));
  assert.ok(png(img));
  const oversize=Buffer.from(img);
  oversize.writeUInt32BE(2049,16);
  assert.ok(!png(oversize)&&!png(Buffer.from('abc')));
  const label=(text,x=.5,y=.1,score=.9)=>({text,x,y,score});
  const labels=Annotations.normalize([label('９ ６００'),label('9.6 米'),label('客 厅 12.6㎡',.25,.6),label('书房',.75,.5),
    label('3.8m',.83,.12),label('样板'),label('62'),label('厨房',.2,.4,.2),label('户型面积约120㎡')]);
  assert.deepEqual(simple(labels.map(t=>t.name||t.length)),[9600,9600,'客厅','书房',3800]);
  const p={x:-2000,y:1000,w:10000,h:8000},edge={a:{x:-1800,y:2300},b:{x:7800,y:2300}};
  const r={poly:[[-2000,3000],[3000,3000],[3000,8000],[-2000,8000]]};
  assert.equal(Annotations.suggestSize(labels,p,edge),9600);
  assert.equal(Annotations.suggestName(labels,p,r),'客厅');
  const mix=labels.concat(Annotations.normalize([label('7800'),label('厨房',.3,.5)]));
  assert.equal(Annotations.suggestSize(mix,p,edge),null);
  assert.equal(Annotations.suggestName(mix,p,r),null);
});

test('门扇线和圆弧同时吻合才建议开启方向',()=>{
  const w=240,h=240,data=new Uint8ClampedArray(w*h*4).fill(255);
  const frame={w,h,data},p={x:0,y:0,w:2400,h:2400};
  const door={h:[800,1200],len:800,c:[1,0],o:[0,1]};
  const ink=(x,y)=>{
    const i=(Math.round(y)*w+Math.round(x))*4;
    data.fill(60,i,i+3);
  };
  assert.equal(Trace.readSwing(door,frame,p),null);
  for(let i=0;i<=80;i++)ink(160,120-i);
  assert.equal(Trace.readSwing(door,frame,p),null);
  for(let j=0;j<=256;j++){
    const a=Math.PI*j/512;
    ink(160-80*Math.cos(a),120-80*Math.sin(a));
  }
  assert.deepEqual(simple(Trace.readSwing(door,frame,p)),{h:[1600,1200],c:[-1,0],o:[0,-1]});
  assert.deepEqual(door.h,[800,1200]);
  data.fill(90);
  assert.equal(Trace.readSwing(door,frame,p),null);
});

test('用室内通道试走识别过道柜体阻断，未核图时暂停检测',()=>{
  const s=sample();
  const audit=()=>Circulation.audit(s,true).find(r=>r.room.id==='hall');
  const hall=audit();
  assert.equal(hall.doors.length,4);
  assert.equal(hall.pass,true);
  assert.equal(hall.paths.length,3);
  s.furniture.push({...s.furniture[0],id:'block',name:'走廊柜',type:'cabinet',cx:5450,cy:3500,w:1150,d:380,rot:0});
  assert.equal(audit().pass,false);
  assert.ok(D.issues(s).some(i=>i.label.includes('门间')&&i.sel.id==='hall'));
  s.design.review=true;
  assert.equal(Circulation.audit(s).length,0);
});

test('自动墙上点位避开门窗与开放边，拆改后提示重新定位',()=>{
  const s=first(sample(),'规划全屋电路');
  const mounted=D.wallMounts(s);
  for(const p of s.design.points)if(p.kind!=='light')assert.ok(mounted(p.x,p.y,true),p.code);
  assert.equal(mounted(1985,1500,true),false); // 小孩房落地窗
  assert.equal(mounted(4985,8750,true),false); // 入户门洞
  assert.equal(mounted(4655,6400,true),false); // 餐厅和过道的开放边
  const p=s.design.points.find(p=>p.code==='S10');
  assert.ok(p.y<8310); // 门锁侧，避开门扇
  const entryWall=s.geometry.walls.findIndex(w=>w[0]===4580&&w[1]===7960);
  s.demolished.push('w'+entryWall);
  assert.equal(D.wallMounts(s)(p.x,p.y),false);
  assert.ok(D.issues(s).some(i=>i.sel?.id===p.id&&i.label.includes('可用墙面')));
  s.geometry.walls=[];
  const out=Planner.electrify(s,room(s,'living'),'network');
  assert.equal(out.added.length,0);
  assert.equal(out.missed.length,1);
});

test('按物件和种类补齐点位，双人桌保留手填网口，重复执行不重复计价',()=>{
  const s=first(sample(),'给客厅安排双人办公，不需要电路');
  const desk=s.furniture.find(f=>f.type==='desk'&&f.w>1700);
  const partial=first(s,'再加个网口',selection('furn',desk.id));
  const manual=partial.design.points[0];
  manual.note='保留';
  partial.design.prices['point-'+manual.id]=320;
  const filled=first(partial,'规划全屋电路');
  const linked=filled.design.points.filter(p=>p.itemId===desk.id);
  assert.equal(linked.filter(p=>p.kind==='network').length,1);
  assert.equal(linked.filter(p=>p.kind==='outlet').length,2);
  assert.deepEqual(linked[0],manual);
  assert.equal(D.budget(filled).lines.find(l=>l.id==='point-'+manual.id).price,320);
  assert.match(propose(filled,'再规划全屋电路').ask,/已有基础点位/);
});

test('分组意向区分未知、零值和部分录入功率',()=>{
  const s=first(sample(),'客厅加两个插座');
  const [p,q]=s.design.points;
  assert.equal(Delivery.groupRows(s)[0][3],'未填');
  p.watts=0;
  assert.deepEqual(simple(Delivery.groupRows(s)[0].slice(2)),['1 / 2','0 W']);
  q.watts=32;
  assert.deepEqual(simple(Delivery.groupRows(s)[0]),[p.group,p.code+'、'+q.code,'2 / 2','32 W']);
});

test('在任一预览分支追加、比较差价和推荐时，不自动采纳或写入项目',()=>{
  const s=sample(),base=JSON.stringify(s);
  const pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s};
  const edit=Intent.followUp('按方案 B，再加个网口');
  assert.deepEqual(simple(edit),{type:'edit',index:1,text:'再加个网口'});
  assert.equal(Intent.followUp('在A的基础上，给厨房加两个插座').index,0);
  assert.equal(Intent.followUp('采纳方案 B'),null);
  assert.equal(Intent.followUp('为什么 B 便宜？').type,'cost');
  assert.equal(Intent.followUp('这两套怎么选？').type,'advice');
  const result=pair.options[edit.index];
  const adjusted=first(result.state,edit.text,result.focus);
  assert.equal(adjusted.design.points.at(-1).itemId,result.focus.id);
  assert.equal(adjusted.design.points.length,41);
  assert.match(Compare.costReason(pair),/B 比 A 少 ¥297。/);
  assert.match(Compare.costReason(pair),/书桌.*1,632.*1,335/);
  assert.match(Compare.advice(pair),/2200 mm/);
  assert.equal(JSON.stringify(s),base);
  assert.equal(pair.options[edit.index].state.design.points.length,40);
});

test('跨方案组合保留布局及关联点位，只用另一版的饰面与配色并重算费用',()=>{
  const s=sample();
  const pair={...propose(s,'帮我做一套完整方案'),base:s};
  const original=JSON.stringify(pair);
  const request=Intent.followUp('B 的布局，配 A 的风格');
  const out=Compare.blend(pair,request);
  assert.equal(out.options.length,1);
  const current=out.options[0].state;
  assert.equal(current.design.style,pair.options[0].state.design.style);
  assert.deepEqual(current.rooms,pair.options[0].state.rooms);
  assert.deepEqual(current.design.points,pair.options[1].state.design.points);
  const withoutColor=s=>s.furniture.map(({color,...f})=>f);
  assert.deepEqual(withoutColor(current),withoutColor(pair.options[1].state));
  assert.equal(D.budget(current).total,out.options[0].price);
  assert.equal(JSON.stringify(pair),original);
  const identical=Compare.blend({...pair,options:[pair.options[0],pair.options[0]]},request);
  assert.match(identical.ask,/一致/);
});

test('本机文字和图像能力检查回环来源，图片限同源，固定云模型标识不参与解析',async()=>{
  const local=require('../server/src/local');
  const request=(sameOrigin,origin,remoteAddress='127.0.0.1',host='127.0.0.1:8787')=>{
    const req={protocol:'http',socket:{remoteAddress},get:key=>({host,origin})[key]};
    let result;
    const res={set:()=>{},status:code=>({json:()=>{result=code;}})};
    local({sameOrigin})(req,res,()=>{result=200;});
    return result;
  };
  assert.equal(request(true,'http://127.0.0.1:8787'),200);
  assert.equal(request(true,'http://127.0.0.1:8786'),403);
  assert.equal(request(false,'http://localhost:8765'),200);
  assert.equal(request(false,'http://design.example'),403);
  assert.equal(request(false,undefined,'192.0.2.1'),403);
  assert.equal(request(false,undefined,'::1','design.example'),403);
  const old=process.env.DESIGN_MODEL;
  try{
    process.env.DESIGN_MODEL='example:cloud';
    assert.equal(await model.discover(async()=>({ok:true,json:async()=>({models:[{name:'example:cloud'}]})})),null);
  }finally{
    if(old==null)delete process.env.DESIGN_MODEL;
    else process.env.DESIGN_MODEL=old;
  }
});

test('无聊天的交付副本按当前数据继续，优先列出变更、关联点位与费用缺口',()=>{
  const picked=propose(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公').options[1];
  D.recordDecision(picked.state,picked);
  const s=Projects.validate(JSON.parse(Delivery.planFile(picked.state)));
  const before=JSON.stringify(s);
  const info=D.checkIn(s);
  assert.equal(info.last.title,picked.title);
  assert.equal(info.changed,false);
  assert.equal(info.tasks,0);
  assert.match(info.actions[0].label,/40 处安装高度/);
  assert.equal(JSON.stringify(s),before);
  s.design.tasks.electric={stamp:D.signatures(s).electric,note:'变更前的记录'};
  assert.equal(D.checkIn(s).tasks,1);
  s.furniture.find(f=>f.id===picked.focus.id).cx-=180;
  s.design.target=100000;
  const updated=D.checkIn(s);
  assert.ok(updated.changed);
  assert.equal(updated.tasks,0);
  assert.deepEqual(simple(updated.actions.map(a=>a.key)),['site','electric-list','budget']);
  assert.match(updated.actions[0].detail,/电路会审/);
  assert.match(updated.actions[1].label,/3 处关联点位/);
  assert.equal(s.design.tasks.electric.note,'变更前的记录');
});

test('家具锁定保存在采纳副本里，改风格、组合、移物和导入均尊重锁定',()=>{
  const s=sample(), tv=s.furniture.find(f=>f.type==='tvstand');
  const get=state=>state.furniture.find(f=>f.id===tv.id);
  const locked=first(s,'锁定电视柜');
  assert.equal(tv.locked,undefined);
  assert.equal(get(locked).locked,true);
  assert.equal(D.budget(s).total,D.budget(locked).total);
  assert.equal(D.signatures(s).handover,D.signatures(locked).handover);
  assert.match(D.budget(locked).lines.find(l=>l.id==='item-'+tv.id).detail,/锁定/);
  const saved=Projects.validate(simple(locked));
  assert.match(propose(saved,'查看锁定清单').ask,/客厅 · 电视柜/);
  for(const text of ['电视柜向右移20厘米','移除电视柜','旋转电视柜']){
    assert.equal(propose(saved,text).lockedId,tv.id);
  }
  for(const text of ['客厅要双人办公','整套装修方案，试试胡桃木','只改软装，换原木']){
    const {options}=propose(saved,text);
    assert.ok(options?.length);
    for(const o of options)assert.deepEqual(get(o.state),get(locked));
  }
  const a=first(saved,'全屋换成原木'), b=first(saved,'全屋换成胡桃木');
  get(b).color='#cccccc';
  const blended=Compare.blend({options:[{state:a,highlights:[],warnings:[]},{state:b}]},{layout:0,look:1,part:'风格'});
  assert.deepEqual(get(blended.options[0].state),get(locked));
  const free=first(saved,'解除锁定电视柜');
  assert.equal(get(free).locked,undefined);
  assert.equal(get(first(free,'电视柜向右移20厘米')).cx,tv.cx+200);
  get(saved).locked='true';
  assert.throws(()=>Projects.validate(saved),/无效/);
});

test('只锁定选中的单件，同名先问，活动区不会移走锁定的茶几',()=>{
  const s=sample();
  const ask=propose(s,'锁定衣柜');
  assert.equal(ask.items.length,3);
  const ward=first(s,'锁定衣柜',selection('furn',ask.items[1]));
  assert.deepEqual(simple(ward.furniture.filter(f=>f.locked).map(f=>f.id)),[ask.items[1]]);
  const sofa=first(ward,'以后别动这个沙发');
  const table=first(sofa,'以后保留茶几');
  const keep=table.furniture.filter(f=>f.locked);
  assert.equal(keep.length,3);
  assert.match(propose(table,'客厅腾出亲子活动区').ask,/没有找到/);
  const updated=first(table,'按家具规划全屋电路');
  assert.deepEqual(updated.furniture.filter(f=>f.locked),keep);
  assert.equal(propose(updated,'解锁三人沙发').options[0].state.furniture.filter(f=>f.locked).length,2);
  assert.equal(propose(updated,'不要解锁沙发').options,undefined);
});


test('厨电试排优先空台下，不能占水槽、灶具或已锁橱柜，变动后提示复核',()=>{
  const s=sample(), orig=D.budget(s);
  const p=first(s,'厨房放洗碗机，功率1800 W');
  assert.equal(p.design.target,0);
  assert.equal(p.furniture.length,s.furniture.length+1);
  const item=p.furniture.at(-1), point=p.design.points.at(-1);
  assert.equal(item.type,'dishwasher');
  assert.ok(D.underCounter(item,p.furniture.find(f=>f.id===item.counterId)));
  assert.equal(D.spaceConflicts(p).length,0);
  assert.ok(p.furniture.filter(f=>['ksink','stove'].includes(f.type)).every(f=>!D.collides(item,f)));
  assert.equal(point.kind,'appliance');
  assert.equal(point.itemId,item.id);
  assert.equal(point.watts,1800);
  assert.equal(D.wallMounts(p)(point.x,point.y,true),true);
  const after=D.budget(p);
  assert.equal(D.amount(after.total-orig.total),3765);
  assert.equal(D.amount(after.byGroup.equipment-orig.byGroup.equipment),3600);
  assert.equal(after.byGroup.electric,165);
  assert.ok(D.issues(p).some(i=>i.label.includes('柜体净高')));
  assert.deepEqual(Projects.validate(p).furniture,p.furniture);
  const locked=first(s,'锁定这个',selection('furn',item.counterId));
  assert.match(propose(locked,'厨房要洗碗机').ask,/待定位/);
  item.cx+=500;
  assert.ok(D.spaceConflicts(p).some(i=>i.label.includes('台下机位不匹配')));
  assert.equal(D.linkChanged(p,point),true);
});
test('电源预留只计点位，之后购置设备保留点号、单价、功率、位置和人工备注',()=>{
  const s=sample();
  const p=first(s,'预算15w，厨房只预留洗碗机电源 1.8kW');
  const original=p.design.points[0];
  assert.equal(p.design.target,150000);
  assert.equal(original.watts,1800);
  assert.equal(original.reserveType,'dishwasher');
  assert.equal(original.itemId,undefined);
  assert.equal(D.amount(D.budget(p).total-D.budget(s).total),165);
  assert.deepEqual(p.furniture,s.furniture);
  assert.match(propose(p,'厨房只预留洗碗机电源').ask,/没有重复/);
  original.note='柜内位置待会审';
  original.height=405;
  p.design.prices['point-'+original.id]=118;
  const buy=first(Projects.validate(p),'厨房加洗碗机');
  assert.equal(buy.design.points.length,1);
  const now=buy.design.points[0];
  for(const k of ['x','y','code','id','note','watts','height'])assert.equal(now[k],original[k]);
  assert.equal(now.reserveType,undefined);
  assert.equal(now.itemId,buy.furniture.at(-1).id);
  assert.equal(D.budget(buy).byGroup.electric,118);
  assert.equal(D.amount(D.budget(buy).total-D.budget(p).total),3600);
  const changed=first(buy,'洗碗机功率改为 2 千瓦');
  assert.equal(changed.design.points[0].watts,2000);
  assert.equal(changed.design.target,p.design.target);
  assert.equal(propose(changed,'厨房再放洗碗机').options,undefined);
  assert.equal(propose(s,'洗碗机功率改成 1600 W').options,undefined);
  assert.throws(()=>{const a=simple(p);a.design.points[0].reserveType='desk';Projects.validate(a);},/无效/);
});
test('分开处理跨空间的设备，放不下时不移动旧物并提供仅预留的后续选择',()=>{
  const s=sample();
  const {options}=propose(s,'厨房加洗碗机，洗衣阳台加烘干机');
  assert.equal(options.length,1);
  const [a]=options;
  assert.match(a.warnings[0],/洗衣阳台.*烘干机待定位.*未计设备费/);
  assert.deepEqual(a.state.furniture.slice(0,s.furniture.length),s.furniture);
  assert.equal(a.state.furniture.at(-1).type,'dishwasher');
  assert.equal(a.state.furniture.length,s.furniture.length+1);
  assert.equal(a.prompts[0],'洗衣阳台只预留烘干机电源');
  const next=first(a.state,a.prompts[0],a.focus);
  assert.equal(next.design.points.length,2);
  assert.equal(next.design.points[1].reserveType,'dryer');
  assert.equal(next.design.points[1].watts,null);
  assert.equal(D.roomAt(next,next.design.points[1].x,next.design.points[1].y).id,'laundry');
  assert.equal(D.amount(D.budget(next).total-D.budget(s).total),3930);
  const all=first(next,'按设备布置全屋电路');
  assert.equal(all.design.points.filter(p=>p.itemId===a.state.furniture.at(-1).id).length,1);
  assert.equal(all.design.points.filter(p=>p.reserveType==='dryer').length,1);
  assert.equal(propose(s,'厨房加洗碗机，阳台加烘干机').ambiguous.length,2);
  assert.ok(propose(s,'厨房加洗碗机，阳台加烘干机',selection('room','laundry')).options);
});
test('同一房间的两台设备分别布置，否定要求阻止添加并避免把瓦数当预算',()=>{
  const s=sample();
  const kitchen=room(s,'kitchen');
  s.geometry.rooms=[kitchen];
  kitchen.poly=[[100,100],[5200,100],[5200,4000],[100,4000]];
  kitchen.at=[2600,2000];
  s.geometry.openings={};s.furniture=[];
  s.geometry.walls=wallLoop([[0,0],[5300,0],[5300,4100],[0,4100]]);
  const p=first(s,'厨房要洗碗机1800W和蒸烤箱2.4千瓦');
  assert.deepEqual(simple(p.furniture.map(f=>f.type)),['dishwasher','ovencol']);
  assert.equal(D.spaceConflicts(p).length,0);
  assert.deepEqual(simple(p.design.points.map(pt=>pt.watts)),[1800,2400]);
  assert.equal(p.design.target,0);
  assert.equal(D.amount(D.budget(p).total-D.budget(s).total),8830);
  const reserve=first(s,'厨房只预留洗碗机和蒸烤箱电源');
  assert.equal(reserve.furniture.length,0);
  assert.equal(reserve.design.points.length,2);
  const keep=first(s,'厨房要洗碗机，不需要蒸烤箱，不动电路');
  assert.equal(keep.furniture.length,1);
  assert.equal(keep.design.points.length,0);
  assert.equal(propose(s,'不要洗碗机和烘干机').options,undefined);
  assert.equal(first(s,'全屋设计，不要冰箱').furniture.some(f=>f.type==='fridge'),false);
  assert.equal(first(s,'厨房只预留洗碗机电源1800W').design.target,0);
});


test('现场语言只预填，编号优先，记录前核对位置和日期，不捏造复验',()=>{
  const s=first(sample(),'厨房加洗碗机 1800 W');
  const pt=s.design.points[0];
  const {draft}=Site.parse(s,'记录整改，厨房 D01 电源与柜门冲突，电工负责，2026年12月18日复验');
  assert.equal(s.design.defects.length,0);
  assert.equal(draft.stage,'electric');
  assert.equal(draft.owner,'电工');
  assert.equal(draft.due,'2026-12-18');
  assert.equal(draft.ref.id,pt.id);
  assert.equal(Site.parse(s,'记录整改，厨房台面开裂，2026年2月30日复验').draft.due,'');
  assert.match(Site.parse(s,'记录整改，厨房D99待处理').ask,/找不到/);
  assert.equal(Site.parse(s,'查看整改清单').list,true);
  assert.equal(Site.parse(s,'客厅要双人办公'),null);
  const select=selection('furn',s.furniture.at(-1).id);
  assert.equal(Site.parse(s,'记录现场问题，到货尺寸不对',select).draft.ref.id,select.id);
  assert.throws(()=>D.saveDefect(s,{...draft,state:'closed',result:''}),/记录现场复验结果/);
  assert.equal(s.design.defects.length,0);
});

test('问题未结不算核对，完成后仍需人工勾选，变动相关点位会重开复验并保留原记录',()=>{
  const s=first(sample(),'厨房加洗碗机');
  const sig=D.signatures(s);
  for(const [id] of D.checklist)s.design.tasks[id]={stamp:sig[id],note:'之前核对过',time:123};
  const {draft}=Site.parse(s,'记录整改，D01 与柜门冲突，电工负责，2026-12-18复验');
  const record=D.saveDefect(s,{...draft,location:'厨房 · D01 设备电源',state:'open',result:''},1000);
  assert.equal(record.code,'R01');
  assert.equal(D.complete(s,'electric'),false);
  assert.equal(D.complete(s,'handover'),false);
  assert.equal(D.complete(s,'layout'),true);
  assert.equal(D.checkIn(s).tasks,5);
  assert.equal(D.checkIn(s).actions[0].key,'site');
  assert.equal(Site.parse(s,'处理整改 R01').edit,record.id);
  const reports=Delivery.reports(s,D.budget(s));
  assert.equal(reports['现场复核'][3][3],'整改待跟进');
  assert.equal(reports['整改跟进'][1][6],'待整改');
  assert.ok(reports['待确认事项'].some(row=>row[0]==='现场'&&row[1].includes('R01')));
  const check=D.saveDefect(s,{...record,state:'review',result:'已调整，等待复验'},1100);
  assert.equal(check.code,record.code);
  const done=D.saveDefect(s,{...check,state:'closed',result:'现场复验结果见附单'},1200);
  assert.equal(s.design.defects.length,1);
  assert.equal(done.createdAt,1000);
  assert.equal(done.verifiedAt,1200);
  assert.equal(D.outstanding(s).length,0);
  assert.equal(D.complete(s,'electric'),false);
  s.design.tasks.electric.recheck=false;
  assert.equal(D.complete(s,'electric'),true);
  const imported=Projects.validate(simple(s));
  imported.design.prices['point-'+imported.design.points[0].id]=118;
  assert.equal(D.outstanding(imported).length,0);
  imported.design.points[0].x+=5;
  const reopened=D.outstanding(imported)[0];
  assert.equal(D.defectLabel(reopened,D.signatures(imported)),'变更后待复验');
  assert.equal(reopened.result,'现场复验结果见附单');
  assert.equal(imported.design.tasks.electric.note,'之前核对过');
  assert.equal(D.checkIn(imported).actions[0].key,'site');
  assert.equal(D.complete(imported,'electric'),false);
  assert.equal(Delivery.reports(imported,D.budget(imported))['整改跟进'][1][6],'变更后待复验');
  assert.throws(()=>{const invalid=simple(imported);invalid.design.defects[0].state='bad';Projects.validate(invalid);},/无效/);
  const old=sample();delete old.design.defects;
  assert.equal(Projects.validate(old).design.defects.length,0);
});


test('分空间费用按实际区域归属，重名房间隔离，整屋补录不分摊到每个房间',()=>{
  const s=sample();
  assert.equal(Intent.parse(s,'厨房花多少钱').intent,'estimate');
  const start=D.roomBudget(s,'kitchen');
  assert.equal(start.total,9676.76);
  const p=first(s,'预算15万，厨房加洗碗机');
  p.design.extras.push({id:'fee',group:'other',name:'运输',qty:1.5,price:.67,unit:'项'});
  const b=D.roomBudget(p,'kitchen');
  assert.equal(b.total,13441.76);
  assert.equal(b.byGroup.other,0);
  assert.equal(b.byGroup.electric,165);
  assert.equal(b.remaining,null);
  assert.equal(D.budget(p).byGroup.other,1.01);
  const total=D.amount(p.geometry.rooms.reduce((sum,r)=>sum+D.roomBudget(p,r.id).total,0)+1.01);
  assert.equal(D.budget(p).total,total);
  p.rooms.master.name=p.rooms.kitchen.name;
  assert.equal(D.roomBudget(p,'kitchen').total,b.total);
  assert.notEqual(D.roomBudget(p,'master').total,b.total);
  assert.equal(D.budget(p).remaining,D.amount(150000-total));
});


test('同价机位的比较依据实际朝向与同空间水槽，单台与组合一致，无法定位水槽时不猜距离',()=>{
  const s=sample(),kitchen=room(s,'kitchen');
  s.geometry.rooms=[kitchen];
  kitchen.poly=[[100,100],[5200,100],[5200,4000],[100,4000]];
  kitchen.at=[2600,2000];
  s.geometry.openings={};
  s.geometry.walls=wallLoop([[0,0],[5300,0],[5300,4100],[0,4100]]);
  const sink={...s.furniture.find(f=>f.type==='ksink'),cx:4800,cy:850,rot:90};
  s.furniture=[sink];
  for(const prompt of ['厨房要洗碗机','厨房要洗碗机和蒸烤箱']){
    const pair=propose(s,prompt),[a,b]=pair.options;
    assert.equal(a.price,b.price);
    assert.notEqual(a.title,b.title);
    for(const o of pair.options){
      const item=o.state.furniture.find(f=>f.id===o.focus.id);
      assert.equal(item.type,'dishwasher');
      assert.equal(o.placement.sinkId,sink.id);
      assert.equal(o.placement.distance,(Math.hypot(item.cx-sink.cx,item.cy-sink.cy)/1000).toFixed(2));
    }
    assert.match(Compare.advice({...pair,base:s}),/优先核对 A.*中心距不代表实际走管长度/);
    assert.match(Compare.difference([b,a],s),/优先核对 B/);
  }
  s.furniture=[];
  const {options}=propose(s,'厨房要洗碗机');
  assert.ok(options.every(o=>o.placement.distance===null));
  assert.doesNotMatch(Compare.difference(options,s),/水槽|中心距/);
  assert.equal(propose(sample(),'厨房加洗碗机').options.length,1);
});

test('分房报价将同类同名的多项合计，不改原始明细或合并不同类别',()=>{
  const b=D.roomBudget(sample(),'kitchen'),original=simple(b.lines);
  assert.deepEqual(simple(D.majorCosts(b)[0]),{name:'橱柜台面',count:2,cost:4800});
  assert.deepEqual(simple(b.lines),original);
  const rows=D.majorCosts({lines:[
    {name:'设备安装',group:'equipment',cost:100.17},
    {name:'设备安装',group:'equipment',cost:200.19},
    {name:'设备安装',group:'extra',cost:20}
  ]});
  assert.equal(rows.length,2);
  assert.equal(rows[0].cost,300.36);
});

test('核图时逐条补充，继续不覆盖，保留需求后按最新明确预算试排',()=>{
  let draft=Brief.collect(undefined,'帮我设计一套全屋布置方案，预算12万');
  for(const message of ['一家三口','喜欢原木','客厅要双人办公','继续','继续！','客厅要双人办公','预算改成15万'])draft=Brief.collect(draft,message);
  assert.equal(draft,'帮我设计一套全屋布置方案，预算12万，一家三口，喜欢原木，客厅要双人办公，预算改成15万');
  const s=sample();
  s.design.pending=draft;
  assert.equal(Projects.validate(s).design.pending,draft);
  const result=propose(s,draft);
  assert.equal(result.options.length,2);
  for(const o of result.options){
    assert.equal(o.state.design.target,150000);
    assert.equal(o.state.design.brief,draft);
    assert.equal(o.state.design.style,'oak');
    assert.ok(o.state.design.points.length);
  }
  assert.equal(Intent.parse(s,'预算15万，电视最多5000').target,150000);
  assert.equal(Intent.parse(s,'预算待定，厨房要洗碗机1800W').target,0);
  assert.equal(Brief.collect('','下一步？'),'');
});

test('全流程口语能在离线模式生成候选，保留只做电路或不做电路的限制',()=>{
  const s=sample();
  for(const text of ['给我两个方案','出两套不同的方案','我要一套从设计到落地的方案','从一张图到落地，电路设计、方案设计、硬装方案、软装方案']){
    const q=Intent.parse(s,text);
    assert.ok(q.explicit);
    const {options}=Planner.proposals(s,q);
    assert.equal(options.length,2);
    assert.ok(options.every(o=>o.state.design.points.length&&o.state.design.style));
    assert.notEqual(options[0].state.design.style,options[1].state.design.style);
  }
  const limited=first(s,'两套方案，只做电路，不动家具');
  assert.deepEqual(limited.rooms,s.rooms);
  assert.deepEqual(limited.furniture,s.furniture);
  assert.ok(limited.design.points.length);
  assert.equal(first(s,'从设计到落地，先不做电路').design.points.length,0);
  assert.equal(Intent.parse(s,'导出方案').intent,'deliver');
  assert.equal(Intent.parse(s,'方案交底').intent,'deliver');
});

// 独立按 DXF 组码读回，防止只验证导出函数内部的数组。
function cadEntities(raw){
  const tokens=raw.replace(/\r\n$/,'').split('\r\n');
  assert.equal(tokens.length%2,0);
  const rows=[];
  let active=false,entity=null;
  for(let i=0;i<tokens.length;i+=2){
    const key=Number(tokens[i]),v=tokens[i+1];
    assert.ok(Number.isInteger(key));
    if(!active){if(key===2&&v==='ENTITIES')active=true;continue;}
    if(!key){
      if(v==='ENDSEC')break;
      entity={type:v,values:{}};
      rows.push(entity);
    }else (entity.values[key]??=[]).push(v);
  }
  return rows.map(row=>({...row,layer:row.values[8][0],read:key=>row.values[key]?.[0]}));
}

test('DXF 会审底图从同一份方案输出毫米制位置、开门弧线、点号与开关控制',()=>{
  const s=first(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公');
  const before=JSON.stringify(s);
  const file=Cad.file(s);
  assert.match(file,/\$ACADVER\r\n1\r\nAC1021/);
  assert.match(file,/\$INSUNITS\r\n70\r\n4/);
  assert.ok(file.endsWith('0\r\nEOF\r\n'));
  assert.equal(JSON.stringify(s),before);
  const entities=cadEntities(file);
  const layer=k=>entities.filter(e=>e.layer===k);
  const controls=layer('E-CONTROL');
  assert.equal(layer('E-ID').length,40);
  assert.equal(layer('E-POINT').length,40);
  assert.equal(controls.length,11);
  assert.equal(layer('A-ROOM').length,s.geometry.rooms.length);
  assert.equal(entities.filter(e=>e.type==='ARC').length,s.geometry.openings.doors.length);
  assert.equal(layer('A-WINDOW').filter(e=>e.type==='LWPOLYLINE').length,s.geometry.openings.wins.length);
  assert.equal(layer('I-FIXTURE').length+layer('I-EQUIP').length+layer('I-FURN').length,49);
  const ids=new Map(s.design.points.map(p=>[p.id,p]));
  for(const [i,pt] of s.design.points.entries()){
    const t=layer('E-ID')[i],c=layer('E-POINT')[i];
    assert.equal(t.read(1),pt.code);
    for(const e of [t,c])assert.deepEqual([+e.read(10),+e.read(20)],[pt.x,-pt.y]);
    if(pt.kind!=='switch')continue;
    const line=controls.shift(),light=ids.get(pt.controls);
    assert.equal(light.kind,'light');
    const a=Math.hypot(+line.read(10)-pt.x,+line.read(20)+pt.y);
    const b=Math.hypot(+line.read(11)-light.x,+line.read(21)+light.y);
    assert.ok(Math.abs(a-125)<.001&&Math.abs(b-125)<.001);
  }
  assert.ok(layer('N-NOTE').some(e=>e.type==='LINE'&&+e.read(11)-e.read(10)===1000));
});

test('DXF 保留斜墙与家具角度，不把房间名盖在同坐标灯位上',()=>{
  const s=sample(),r=room(s,'master');
  const [x,y]=r.at;
  const point=D.point(s,'light',x,y);
  s.design.points.push(point);
  s.furniture=[{...s.furniture[0],w:1800,d:2000,rot:37}];
  s.geometry.walls.push([100,100,1600,2300,'n',180]);
  const entities=cadEntities(Cad.file(s));
  const label=entities.find(e=>e.layer==='A-ROOM-NAME'&&e.read(1)===D.roomName(s,r));
  assert.ok(Math.hypot(label.read(10)-x,+label.read(20)+y)>200);
  const f=entities.find(e=>e.layer==='I-FURN');
  const width=+f.values[10][1]-f.read(10),height=+f.values[20][1]-f.read(20);
  assert.ok(Math.abs(Math.hypot(width,height)-1800)<.001);
  assert.ok(Math.abs(Math.atan2(height,width)*180/Math.PI+37)<.001);
  const wall=entities.filter(e=>e.layer==='A-WALL').at(-1);
  assert.ok(Math.abs(wall.values[10][1]-wall.read(10)-1500)<.001);
  assert.ok(Math.abs(wall.values[20][1]-wall.read(20)+2200)<.001);
});

test('DXF 不将聊天、价格、现场记录或名称中的换行导出为额外图元，未标定时提示补尺寸',()=>{
  const s=sample(),f=s.furniture[0];
  s.design.brief='用户的设计原话';
  s.design.tasks.survey={note:'现场复尺隐私信息'};
  s.design.prices['item-'+f.id]=7654321;
  s.title='特殊的项目名';
  f.spec='规格备注不外发';
  f.name='双人床\r\n0\r\nEOF\r\n标签';
  const file=Cad.file(s);
  assert.doesNotMatch(file,/设计原话|现场复尺隐私信息|7654321|特殊的项目名|规格备注不外发/);
  assert.equal(file.match(/\r\n0\r\nEOF\r\n/g).length,1);
  assert.ok(cadEntities(file).some(e=>e.read(1)==='双人床 0 EOF 标签'));
  s.geometry.source='ai-draft';
  s.geometry.calib=null;
  s.design.knownScale=false;
  assert.equal(Cad.ready(s),false);
  assert.throws(()=>Cad.file(s),/标定/);
  s.design.knownScale=true;s.design.dirty=true;
  assert.match(Cad.file(s),/草稿待核/);
  assert.ok(!cadEntities(Cad.file(s)).some(e=>e.layer==='A-ROOM'));
});

test('CAD 对话区分导出、取消、读入和格式说明，普通设计或交付仍走原路径',()=>{
  for(const t of ['导出 CAD','下载 dxf','给我一张会审底图','给电工一张底图','ＣＡＤ','我要一份 DXF，给我下载'])assert.equal(Intent.cadRequest(t),'export',t);
  for(const t of ['导入 CAD','能读取 DWG 吗？','DXF 可以上传吗','打开CAD图纸'])assert.equal(Intent.cadRequest(t),'import',t);
  for(const t of ['不导出 CAD','先不要导出 DXF','CAD 不用下载','别给我导出 CAD','取消导出 CAD'])assert.equal(Intent.cadRequest(t),'skip',t);
  assert.equal(Intent.cadRequest('能导出 DWG 吗？'),'dwg');
  for(const t of ['导出方案','CAD 里标的客厅想加网口','看看电路需求','主卧放个书架'])assert.equal(Intent.cadRequest(t),null,t);
});

test('交底书随选项注明 CAD 附件，已标定的待核墙体和推测开口在底图显式标记',()=>{
  const {Delivery:delivery}=studio({esc:String,fmt:String});
  const s=sample(),b=D.budget(s),tables=delivery.reports(s,b);
  const plain=delivery.report(s,b,tables,[]);
  const combined=delivery.report(s,b,tables,[],true);
  assert.ok(!plain.includes('会审底图.dxf'));
  assert.ok(combined.includes('图纸/会审底图.dxf')&&combined.includes('E-CONTROL'));
  assert.equal(Cad.needsReview(s),false);
  s.demolished=['w0'];
  assert.equal(Cad.needsReview(s),true);
  assert.match(Cad.file(s),/草稿待核/);
  s.demolished=[];
  s.geometry.openings.doors[0]._heuristic=true;
  assert.equal(Cad.needsReview(s),true);
  assert.ok(cadEntities(Cad.file(s)).some(e=>e.type==='ARC'&&e.layer==='A-REVIEW'));
});

test('明确换图才打开入口，原图设计、否定、CAD 和已有真实户型的指令留在当前项目',()=>{
  for(const t of ['我有一张户型图','我想用我的户型图','换成我家的户型图','我想上传一张户型图','用自己的图试试','怎么导入户型图？']){
    assert.deepEqual(simple(Intent.drawingRequest(t,true)),{wish:'',reset:false},t);
  }
  assert.deepEqual(simple(Intent.drawingRequest('我有一张户型图，预算12万，帮我设计全屋',true)),{wish:'预算12万，帮我设计全屋',reset:false});
  assert.deepEqual(simple(Intent.drawingRequest('换成我家的户型图，重新开始，先设计电路',true)),{wish:'先设计电路',reset:true});
  assert.ok(Intent.drawingRequest('导入另一张平面图',false));
  assert.equal(Intent.drawingRequest('按我的户型图，帮我设计全屋',false),null);
  for(const t of ['从一张图到落地，方案设计、硬装方案、软装方案','不要上传户型图','还不想换户型图','不要换图','导入 CAD 户型图','切换图层','在图上加个插座','看看厨房']){
    assert.equal(Intent.drawingRequest(t,true),null,t);
  }
});

test('只把示例的生活要求带到换图草稿，保留选中的分支，替换独立总预算并隔离价格和现场记录',()=>{
  const base=sample();base.isSample=true;
  const request='一家三口，预算15万，喜欢原木，客厅要双人办公';
  const pair=propose(base,request),b=pair.options[1].state;
  b.design.prices['item-'+b.furniture[0].id]=8778;
  b.design.tasks.electric={note:'现场专用记录'};
  b.design.extras=[{id:'extra1',group:'other',name:'运费',price:2100,qty:1}];
  const before=JSON.stringify(b);
  assert.equal(Brief.forDrawing(b,pair),request);
  const draft=Brief.forDrawing(b,{parent:pair,request:'向左移20厘米'},'预算改成12万');
  assert.equal(draft,'一家三口，喜欢原木，客厅要双人办公，预算改成12万');
  assert.equal(Intent.parse(base,draft).target,120000);
  assert.doesNotMatch(draft,/现场专用记录|8778|2100|移20厘米|电视柜|P09/);
  assert.equal(JSON.stringify(b),before);
  assert.equal(Brief.forDrawing(b,pair,'先只做电路',true),'先只做电路');
  const real=simple(b);delete real.isSample;
  assert.equal(Brief.forDrawing(real,pair,'我的新家'),'我的新家');
  assert.equal(Brief.forDrawing(real,null),'');
});

test('换图时不把原图上的物件动作套用到另一套图，保留独立的品类限价',()=>{
  const base=sample();base.isSample=true;
  const selected=selection('furn',base.furniture[0].id);
  for(const request of ['向左移10厘米','锁定这个','撤销','查看费用明细']){
    assert.equal(Brief.forDrawing(base,{request,selection:selected}),'',request);
  }
  base.design.brief='全屋布置，预算15万，电视柜预算3000元';
  base.design.target=150000;
  const wish=Brief.forDrawing(base,null,'预算20万');
  assert.equal(wish,'全屋布置，电视柜预算3000元，预算20万');
});

const transferredBrief='一家三口，喜欢原木，客厅要双人办公，预算改成12万';

test('带人数换到五室练习图，先核对床位和共餐，给出保留书房和兼卧室的取舍',()=>{
  const s=practiceHome(),before=JSON.stringify(s);
  const pair={...propose(s,transferredBrief),base:s};
  const [a,b]=pair.options;
  assert.equal(a.title,'保留独立书房');
  assert.equal(b.title,'书房兼卧室');
  assert.equal(a.price,76344.61);
  assert.equal(b.price,78463.61);
  assert.deepEqual(simple(a.prompts),['书房试放一张单人床']);
  assert.equal(a.state.design.points.length,18);
  assert.equal(b.state.design.points.length,19);
  for(const [i,o] of pair.options.entries()){
    const plan=o.state,home=D.living(plan);
    assert.equal(home.count,3);
    assert.equal(home.places,i?3:2);
    assert.equal(home.seats,4);
    assert.equal(plan.design.target,120000);
    assert.equal(plan.rooms[s.geometry.rooms[4].id].name,'书房');
    assert.equal(plan.furniture.filter(f=>f.type==='desk').length,2);
    assert.equal(plan.furniture.filter(f=>f.type==='bookshelf').length,1);
    assert.equal(D.spaceConflicts(plan).length,0);
    assert.ok(Circulation.audit(plan).every(r=>r.pass));
    assert.equal(D.issues(plan).filter(r=>r.label.startsWith('床位初筛')).length,i?0:1);
    const rows=Delivery.reports(plan,D.budget(plan))['待确认事项'];
    assert.equal(rows.some(row=>row[1].includes('还差 1 个')),!i);
    // 餐位、书架或床都不能占用原工位后拉空间。
    for(const f of plan.furniture.filter(f=>f.type==='officechair')){
      const rect=D.rect(f),end=[1,2,3,0][f.rot/90];
      rect[end]+=end<2?-420:420;
      assert.ok(D.fits(D.roomAt(plan,f.cx,f.cy),rect));
      assert.ok(!plan.furniture.some(v=>v!==f&&!D.canCover(v)&&D.overlap(rect,D.rect(v))));
    }
  }
  const newBed=D.living(b.state).beds.find(f=>f.w===1200);
  assert.equal(D.roomName(b.state,D.roomAt(b.state,newBed.cx,newBed.cy)),'书房');
  assert.ok(b.state.design.points.some(pt=>pt.itemId===newBed.id&&pt.kind==='outlet'));
  assert.match(Compare.advice(pair),/B 的床位数量够用.*A 还差 1 个.*书房需要兼作卧室/);
  assert.doesNotMatch(Compare.advice(pair),/倾向 A/);
  const diff=Compare.costReason(pair);
  assert.match(diff,/B 比 A 多 ¥2,119/);
  for(const label of ['单人床','客厅 · 书桌','书房 · 书桌','普通插座'])assert.ok(diff.includes(label));
  assert.doesNotMatch(diff,/沙发|双人床/);
  assert.equal(JSON.stringify(s),before);
  const extra=first(a.state,a.prompts[0],a.focus);
  assert.equal(extra.furniture.at(-1).w,1200);
  assert.equal(D.living(extra).missing,0);
  assert.equal(D.issues(extra).some(r=>r.label.includes('还差 1 个')),false);
  assert.equal(D.budget(extra).total,79049.61);
  assert.equal(D.spaceConflicts(extra).length,0);
  assert.equal(D.living(a.state).missing,1);
});

test('明确独立书房、不加床或不放餐桌时不再试放，单做电路保持空图',()=>{
  const s=practiceHome();
  for(const constraint of ['保留独立书房','书房不放床','不要在书房加一张单人床']){
    const result=propose(s,transferredBrief+'，'+constraint+'，不要餐桌');
    assert.equal(result.options.length,2,constraint);
    for(const o of result.options){
      assert.equal(D.living(o.state).missing,1);
      assert.equal(D.living(o.state).seats,0);
      assert.ok(!o.prompts?.some(p=>p.includes('单人床')));
      assert.ok(!o.state.furniture.some(f=>f.type==='table'));
    }
    assert.match(Compare.advice({...result,base:s}),/两版都缺床位/);
    assert.match(Compare.costReason({...result,base:s}),/B 比 A 少 ¥586/);
    assert.doesNotMatch(Compare.costReason({...result,base:s}),/沙发|床/);
  }
  const p=first(s,'一家三口，保留家具，只做全屋电路');
  assert.equal(p.furniture.length,0);
  assert.ok(p.design.points.length>0);
  const existing=first(s,'帮我设计一套全屋布置方案，预算12万');
  const update=propose(existing,'一家三口，全屋原木，预算15万');
  const next=update.options[0].state;
  assert.equal(update.options[0].title,'更新居住需求');
  assert.equal(next.design.target,150000);
  assert.equal(existing.design.target,120000);
  assert.deepEqual(next.furniture,existing.furniture);
  assert.deepEqual(next.design.points,existing.design.points);
  assert.equal(D.living(next).missing,1);
});

test('床位和餐位的提问只读，明确补家具才试放，人数与电器端口分开识别',()=>{
  const s=practiceHome(),before=JSON.stringify(s);
  for(const text of ['三口之家','3人家庭','两大一小','常住 3 人','2大1小','一家四口，改成三人居住']){
    assert.equal(D.household(Intent.parse(s,text).people).count,3,text);
  }
  for(const text of ['三人沙发','2口插座','父母同住','厨房两把椅子'])assert.equal(D.household(text).count,0);
  for(const text of ['床位够吗','餐位够吗','一家三口住得下吗？','有几个床位']){
    const result=propose(s,text);
    assert.ok(result.readOnly,text);
    assert.match(result.ask,/0 个床位/);
    assert.equal(result.options,undefined);
  }
  assert.equal(JSON.stringify(s),before);
  for(const [text,w] of [['书房试放一张单人床',1200],['主卧加双人床',1800]]){
    const plan=first(s,text);
    assert.equal(plan.furniture[0].w,w);
    assert.equal(plan.furniture.length,1);
  }
  const three=first(s,'客厅加餐桌和三把餐椅');
  assert.equal(three.furniture.length,4);
  assert.equal(D.living(three).seats,3);
  assert.equal(three.design.style,'');
  assert.equal(first(s,'客厅试排用餐区').furniture.length,5);
  assert.equal(Intent.parse(s,'预算15万，电视柜预算3000元').target,150000);
  assert.equal(Intent.parse(s,'全屋预算15万，电视柜预算3000元，预算改成十二万').target,120000);
});

test('需求核对按本版重算工位、床位、用电和报价，不把口语追问变成家具操作',()=>{
  const s=sample();
  for(const text of ['核对我的需求','我的要求都满足了吗？','帮我检查一下之前的设计要求','哪些要求还没落实']){
    assert.ok(Intent.reviewRequest(text),text);
  }
  for(const text of ['不要核对需求','检查遗漏和冲突','规划电路需求','我的需求是换地板'])assert.ok(!Intent.reviewRequest(text),text);
  const {options}=propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公');
  const a=options[0].state,b=options[1].state;
  const review=s=>Object.fromEntries(Brief.review(s).rows.map(r=>[r.id,r]));
  const before=JSON.stringify(b);
  assert.match(review(a).office.value,/2200 × 640 mm/);
  const rows=review(b);
  assert.match(rows.office.value,/1800 × 520 mm/);
  assert.equal(rows.sleep.targets.length,3);
  assert.equal(rows.office.targets[0].id,options[1].focus.id);
  assert.equal(rows.workPower.targets[0].layer,'electric');
  assert.equal(rows.workPower.attention,false);
  assert.match(rows.workPower.note,/P11、P12、N04/);
  assert.match(rows.budget.value,/141,405\.75/);
  assert.equal(rows.electric.attention,true);
  assert.equal(JSON.stringify(b),before);
  const branch=first(b,'加一个网口',options[1].focus);
  assert.match(review(branch).workPower.value,/2 个网口/);
  assert.match(review(branch).budget.value,/141,515\.75/);
  const desk=branch.furniture.find(f=>f.id===options[1].focus.id);
  desk.cx-=600;
  desk.w=1100;
  const changed=review(branch);
  assert.equal(changed.office.attention,true);
  assert.equal(changed.workPower.attention,true);
  assert.match(changed.workPower.value,/0 个插座 · 0 个网口/);
  assert.match(changed.workPower.note,/重新定位/);
  assert.match(review(b).workPower.value,/1 个网口/);
  assert.equal(JSON.stringify(b),before);
});

test('交底书记录本版图纸核对结果，改动家具后用实时床位及金额，保留旧的采纳事实',()=>{
  const delivery=studio({esc:String,fmt:String}).Delivery;
  const [a,b]=propose(practiceHome(),transferredBrief).options;
  const report=s=>{const amount=D.budget(s);return delivery.report(s,amount,delivery.reports(s,amount),[],true);};
  const proof=s=>report(s).split('<h2>需求核对</h2>')[1].split('<h2>待确认事项</h2>')[0];
  assert.match(proof(a.state),/还差 1 个/);
  const s=b.state;
  D.recordDecision(s,b);
  assert.match(proof(s),/约 3 个床位/);
  assert.match(proof(s),/78,463\.61/);
  assert.match(proof(s),/P03、P04、N01/);
  s.furniture=s.furniture.filter(f=>f.type!=='bed'||f.w!==1200);
  const changed=proof(s);
  assert.match(changed,/还差 1 个/);
  assert.match(changed,/75,863\.61/);
  assert.doesNotMatch(changed,/78,463\.61/);
  assert.match(report(s),/此后有修改/);
  assert.equal(s.design.decisions.at(-1).amount,78463.61);
  assert.ok(!Brief.review(sample()).rows.some(r=>r.id==='sleep'));
});

test('只改总价时保持家庭要求和工位核对，局部报价与操作历史不作为总预算或交底需求',()=>{
  const s=sample();s.isSample=true;
  const t='一家三口，预算15万，喜欢原木，客厅要双人办公';
  const pair=propose(s,t);
  const base=pair.options[1],next=first(base.state,'预算改成12万',base.focus);
  assert.equal(next.design.target,120000);
  assert.equal(next.design.brief,transferredBrief);
  assert.ok(Brief.review(next).rows.some(r=>r.id==='workPower'));
  assert.equal(Brief.forDrawing(next,{parent:pair,request:'预算改成12万'}),transferredBrief);
  const limited=propose(next,'电视柜预算3000元');
  assert.equal(limited.readOnly,true);
  assert.match(limited.ask,/单项限价/);
  assert.equal(next.design.target,120000);
  const added=first(next,'再加个网口',base.focus);
  assert.equal(added.design.brief,transferredBrief);
  assert.doesNotMatch(Brief.forDrawing(added,null),/再加个网口/);
  const small=first(sample(),'客厅双人办公');
  const desk=small.furniture.find(f=>f.type==='desk'&&f.w===2200);
  const edit=first(small,'再加个网口',selection('furn',desk.id));
  assert.equal(edit.design.brief,'客厅双人办公');
  assert.ok(Brief.review(edit).rows.some(r=>r.id==='office'));
});

test('单项限价查询按当前物件、房间和类别复算，不新增家具、设备或点位',()=>{
  const s=propose(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公').options[1].state;
  const before=JSON.stringify(s);
  for(const [text,pattern] of [
    ['客厅书桌预算1千元',/单件 ¥1,335。超出 ¥335/],
    ['洗碗机预算3000元',/暂无对应费用/],
    ['沙发不超过五千',/单件 ¥4,500。已列金额在限价内/],
    ['书桌预算控制在3000元',/限价 ¥3,000/],
    ['全屋预算不超过十五万元，电器预算三万元',/电器限价 ¥30,000，已列合计 ¥7,300/],
    ['餐桌预算3000元',/单件 ¥1,850/]
  ]){
    const result=propose(s,text);
    assert.ok(result.readOnly,text);
    assert.match(result.ask,pattern);
  }
  const kitchen=Intent.findRoom(s,'厨房');
  const cap=Intent.parse(s,'厨房预算2万').limits;
  assert.match(Brief.limitRows(s,cap)[0].value,new RegExp(D.roomBudget(s,kitchen.id).total.toLocaleString('zh-CN')));
  assert.match(propose(s,'阳台预算8000元').ask,/需确认具体空间/);
  assert.equal(JSON.stringify(s),before);
  for(const text of ['书桌长度不超过2米','厨房最多2个插座','洗碗机1800W','书桌宽控制在1.8m'])
    assert.equal(Intent.parse(s,text).target,0,text);
  assert.equal(Intent.parse(s,'家里三人居住客厅双人办公预算15万').target,150000);
  const desk=s.furniture.find(f=>f.type==='desk'&&D.roomAt(s,f.cx,f.cy)?.id==='living');
  s.design.prices['item-'+desk.id]=995.50;
  assert.match(propose(s,'客厅书桌不超1000元').ask,/单件 ¥995\.50。已列金额在限价内/);
});

test('全屋试排可同时核对书桌限价。明确添置设备才生成设备提案',()=>{
  const s=sample();
  const text='一家三口，预算15万，喜欢原木，客厅要双人办公，客厅书桌预算1400元';
  const [a,b]=propose(s,text).options;
  for(const o of [a,b]){
    assert.equal(o.state.design.target,150000);
    assert.equal(o.state.furniture.length,49);
    assert.equal(o.state.design.points.length,40);
    const row=Brief.review(o.state).rows.find(r=>r.id==='limit0');
    assert.equal(row.attention,o===a);
    assert.equal(row.value,o===a?'单件 ¥1,632':'单件 ¥1,335');
  }
  const app=propose(b.state,'厨房加洗碗机预算3000元').options[0];
  assert.equal(app.state.design.target,150000);
  assert.equal(app.state.furniture.filter(f=>f.type==='dishwasher').length,1);
  assert.match(app.notes[0],/超出 ¥600/);
  assert.equal(D.budget(b.state).total,141405.75);
});

test('更新成员、风格和预算时独立处理更正，换图时不带已被替代的偏好',()=>{
  const base=sample();base.isSample=true;
  const pair=propose(base,'一家三口，预算15万，喜欢原木，客厅要双人办公');
  const s=pair.options[1].state;
  const four=first(s,'家里常住四人');
  assert.deepEqual(four.furniture,s.furniture);
  assert.deepEqual(four.design.points,s.design.points);
  assert.doesNotMatch(four.design.brief,/三口/);
  const style=first(four,'换成胡桃木风格');
  const next=first(style,'修改预算为12万');
  assert.equal(next.design.style,'walnut');
  assert.equal(next.design.target,120000);
  assert.doesNotMatch(next.design.brief,/三口|原木|15万/);
  const draft=Brief.forDrawing(next,{parent:pair},'换成奶油风，改成两大一小，预算控制到18万');
  assert.doesNotMatch(draft,/三口|四人|原木|胡桃|15万|12万/);
  const q=Intent.parse(s,draft);
  assert.equal(q.target,180000);
  assert.equal(D.household(q.people).count,3);
  assert.equal(q.theme,'cream');
  assert.equal(q.intent,'dualOffice');
});

test('表单专门字段与需求摘要同步。按已保存要求再试排时沿用适用工位并补缺少的网口',()=>{
  const request='一家三口，预算15万，喜欢原木，客厅要双人办公';
  const s=propose(sample(),request).options[1].state;
  const updated=Brief.editProfile(s,{target:'140000',residents:'一家四口',brief:request});
  assert.deepEqual(simple(updated),{target:140000,residents:'一家四口',brief:'一家四口，喜欢原木，客厅要双人办公，预算140000元'});
  const revised=Brief.editProfile(s,{target:150000,residents:'一家三口',brief:'常住 4 人，预算18万，客厅双人办公'});
  assert.equal(revised.target,180000);
  assert.equal(revised.residents,'常住4人');
  const empty=Brief.editProfile(s,{target:'',residents:'',brief:request});
  assert.deepEqual(simple(empty),{brief:'喜欢原木，客厅要双人办公',residents:'',target:0});
  Object.assign(s.design,updated);
  for(const t of [updated.brief,'客厅双人办公','给我一套符合我要求的全屋设计方案','帮我设计一套满足需求的方案']){
    assert.ok(!Intent.reviewRequest(t));
    const result=propose(s,t);
    assert.ok(result.readOnly,t);
    assert.match(result.ask,/沿用这组双人工位/);
  }
  assert.ok(Intent.reviewRequest('之前的要求都满足了吗？'));
  assert.ok(!Intent.reviewRequest('帮我规划全屋电路，满足双人办公需求'));
  const desk=Brief.workstation(s,room(s,'living')).desk;
  s.design.points=s.design.points.filter(p=>!(p.itemId===desk.id&&p.kind==='network'));
  const restored=first(s,'按之前的需求再出一套方案');
  assert.deepEqual(restored.furniture,s.furniture);
  assert.equal(restored.design.points.length,40);
  assert.equal(restored.design.points.at(-1).itemId,desk.id);
  assert.equal(restored.design.target,140000);
  assert.equal(restored.design.residents,'一家四口');
  assert.equal(restored.design.style,'oak');
  assert.equal(restored.design.brief,updated.brief);
  assert.equal(first(s,'客厅双人办公，不做电路，一家五口，预算15万，原木风').design.points.length,39);
  const blank=sample();
  blank.design.brief=request;
  const two=propose(blank,'按我的需求出一套设计方案');
  assert.deepEqual(simple(two.options.map(o=>o.price)),[141702.75,141405.75]);
});

test('比选仅保存到本机版本里，刷新、再次预览和改选均不污染原项目与交付副本',()=>{
  const s=sample();s.projectId='local-pair';
  const pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s,index:1};
  const selected=pair.options[1],active=D.clone(selected.state);
  D.recordDecision(active,selected);
  const saved=Projects.archive(active,pair),before=JSON.stringify(saved);
  assert.equal(saved.chosen,1);
  assert.ok(!JSON.stringify(active).includes('沿墙长桌 · 缩短电视柜'));
  const current=Projects.validate(simple(active));
  current.geometry.updatedAt='2026-12-15T00:00:00Z';
  current.title='重新命名';
  const restored=Projects.recall(current,simple(saved));
  assert.equal(restored.readOnly,false);
  assert.equal(restored.sameDrawing,true);
  assert.equal(restored.original,141405.75);
  assert.equal(restored.options[0].price,141702.75);
  assert.equal(restored.options[0].state.title,current.title);
  assert.equal(restored.options[0].state.design.decisions[0].title,selected.title);
  const next=restored.options[0].state;
  D.recordDecision(next,restored.options[0]);
  assert.equal(next.design.decisions.length,2);
  assert.equal(current.design.decisions.length,1);
  assert.equal(Projects.recall(next,saved),null);
  const replay=Projects.archive(next,{...restored,index:0});
  assert.equal(Projects.recall(next,replay).readOnly,false);
  assert.equal(JSON.stringify(saved),before);
  assert.equal(Projects.archive(current,{options:[selected],index:0}),null);
  assert.equal(Projects.recall({...current,projectId:'imported'},saved),null);
  assert.equal(Projects.recall(current,null),null);
});

test('采纳后价格、锁定、现场跟进或需求有变化时只读。户型也变了就禁止旧图叠放',()=>{
  const s=sample();s.projectId='readonly-pair';
  const pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),index:0};
  const active=D.clone(pair.options[0].state);
  D.recordDecision(active,pair.options[0]);
  const saved=Projects.archive(active,pair);
  for(const change of [
    s=>s.design.prices['point-'+s.design.points[0].id]=80,
    s=>s.furniture[2].locked=true,
    s=>s.design.target=160000,
    s=>s.design.residents='一家四口',
    s=>s.design.tasks.survey={note:'等复尺'},
    s=>s.design.defects.push({text:'有新的整改问题'}),
    s=>s.furniture[0].cx+=15,
    s=>s.design.points[0].note='按现场要求确认'
  ]){
    const next=D.clone(active);change(next);
    const before=JSON.stringify(next);
    const pair=Projects.recall(next,saved);
    assert.ok(pair.sameDrawing);
    assert.ok(pair.readOnly);
    assert.equal(JSON.stringify(next),before);
  }
  for(const change of [s=>s.geometry.walls[0][0]+=10,s=>s.geometry.openings.doors.pop(),s=>s.demolished.push('w3')]){
    const next=D.clone(active);change(next);
    const restored=Projects.recall(next,saved);
    assert.ok(!restored.sameDrawing&&restored.readOnly);
  }
  const broken=D.clone(saved);broken.options[1].state.projectId='different-project';
  assert.throws(()=>Projects.recall(active,broken),/记录不完整/);
  for(const text of ['重看 A/B','再对比一下方案 A 和 B','回看上次的两版方案','看看另一版','再看看没选的那版','可以回看方案 B 吗？'])
    assert.ok(Intent.archiveRequest(text),text);
  for(const text of ['比较书桌报价','不要回看上次的方案','按方案 B 加一个网口','帮我做两套设计方案','撤销','查看比选后的电路'])
    assert.ok(!Intent.archiveRequest(text),text);
});
