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
    const issues=D.issues(state);
    assert.equal(issues.length,3);
    for(const term of ['安装高度','防护条件','厨房尚未标出台面普通插座'])assert.equal(issues.filter(i=>i.label.includes(term)).length,1);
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
  assert.match(review(branch).workPower.note,/N04、N05。可分别接入/);
  assert.doesNotMatch(review(branch).workPower.note,/共用一个/);
  const delivery=studio({esc:String,fmt:String}).Delivery,bill=D.budget(branch);
  const report=delivery.report(branch,bill,delivery.reports(branch,bill),[],true);
  assert.match(report,/N04、N05。可分别接入/);
  assert.doesNotMatch(report,/共用一个网口/);
  assert.match(review(branch).budget.value,/141,515\.75/);
  const desk=branch.furniture.find(f=>f.id===options[1].focus.id);
  desk.cx-=600;
  desk.w=1100;
  const changed=review(branch);
  assert.equal(changed.office.attention,true);
  assert.equal(changed.workPower.attention,true);
  assert.match(changed.workPower.value,/0 个插座 · 0 个网口/);
  assert.match(changed.workPower.note,/重新定位.*未找到.*网口/);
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
  const pending={...restored,layer:'layout',archived:1,index:0};
  assert.match(Compare.nextReview(pending).text,/电视柜缩短到 1550 mm/);
  assert.doesNotMatch(Compare.nextReview(pending).text,/移走/);
  const again=Projects.unpackDraft(current,Projects.packDraft(pending,[],'layout')).pair;
  assert.equal(Compare.resolvePreference(again,'保留电视柜').index,1);
  assert.match(Compare.nextReview(again).text,/电视柜缩短到 1550 mm/);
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

test('独立的推进和查询请求不覆盖核图草稿，带修改的句子仍走原设计请求',()=>{
  for(const t of ['继续','继续吧','下一步','然后呢？','请继续往下做','好的，接下来呢？']){
    assert.equal(Intent.progress(t),'next',t);
    assert.equal(Brief.collect('原木风',t),'原木风');
  }
  for(const t of ['现在做到哪了','继续 现在做到哪了','做到哪一步了？','目前的进度如何','我们现在做到哪里了','还有什么没做？']){
    assert.equal(Intent.progress(t),'status',t);
    assert.equal(Brief.collect('原木风',t),'原木风');
  }
  for(const t of ['继续做全屋电路','继续，给厨房加个插座','现在预算多少','确认','采纳方案 A','继续用我的户型图']){
    assert.equal(Intent.progress(t),null,t);
  }
});
test('用生活偏好选择预览依据真实尺寸、报价与变化，而非 A/B 顺序或标题',()=>{
  const s=sample(),pair={...propose(s,transferredBrief),base:s,index:0};
  const before=JSON.stringify(pair);
  for(const [t,key,index] of [
    ['保留电视柜','cabinet',1],['原来的电视柜不换','cabinet',1],['电视柜已经买好了','cabinet',1],['我想保留电视柜','cabinet',1],
    ['我不想换电视柜','cabinet',1],['桌面更宽','desk',0],['我更看重桌面宽度','desk',0],['桌子长一点','desk',0],
    ['优先省钱','price',1],['看看便宜的那版','price',1]
  ]){
    assert.equal(Intent.priority(t),key,t);
    const result=Compare.preference(pair,key);
    assert.equal(result.index,index,t);
    assert.match(result.text,/尚未采纳/);
    assert.equal(Compare.preference({...pair,options:[...pair.options].reverse()},key).index,1-index,t);
  }
  assert.match(Compare.preference(pair,'cabinet').text,/2400 mm.*少 ¥297/);
  assert.match(Compare.preference(pair,'desk').text,/2200 mm.*多 400 mm/);
  assert.equal(JSON.stringify(pair),before);
  for(const t of ['不保留电视柜','不要更宽的桌面','不用省钱','保留电视柜，再加个插座','不想换电视柜，厨房加洗碗机','预算','预算12万','现在预算多少','锁定电视柜','按方案 B，保留书房','确认用 B']){
    assert.equal(Intent.priority(t),null,t);
  }
  const [a,b]=pair.options;
  b.price=a.price;
  assert.match(Compare.preference(pair,'price').text,/费用相同/);
  assert.equal(Compare.preference(pair,'price').index,undefined);
  assert.equal(Compare.preference({...pair,options:[a]},'price'),null);
});
test('三人换图时优先床位或独立书房，显示差价和不足，不把业务偏好当作人数修改',()=>{
  const s=practiceHome(),pair={...propose(s,transferredBrief),base:s,index:0};
  const before=JSON.stringify(pair);
  const select=t=>Compare.preference(pair,Intent.priority(t));
  for(const t of ['我想保留独立书房','独立书房优先','书房不放床']){
    assert.equal(select(t).index,0,t);
    assert.match(select(t).text,/还差 1 个床位/);
  }
  for(const t of ['优先保证床位','书房兼卧室','孩子要有自己的床','先保证三个人都有床位','三人都有地方睡','优先保证3个床位']){
    assert.equal(select(t)?.index,1,t);
    assert.match(select(t).text,/书房兼作卧室.*多 ¥2,119/);
  }
  assert.match(select('4个床位').text,/两版都不到 4 个床位/);
  assert.match(select('2个床位').text,/两版都达到 2 个床位/);
  assert.equal(JSON.stringify(pair),before);
  assert.deepEqual(simple(Compare.nextReview(pair).prompts),['保留独立书房','优先保证床位']);
  assert.equal(Compare.nextReview(pair,['choices']).key,'shortfall');
  assert.match(Compare.nextReview(pair,['choices']).text,/还差 1 个/);
  assert.equal(Compare.nextReview({...pair,index:1},['choices']).key,'living');
});
test('连续推进按当前分支核对生活、点位、材料和费用，暂停在采纳之前',()=>{
  const s=sample(),pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s,index:1};
  const before=JSON.stringify(pair),seen=[],topics={};
  for(let i=0;i<10;i++){
    const topic=Compare.nextReview(pair,seen);
    assert.ok(!seen.includes(topic.key));
    seen.push(topic.key);topics[topic.key]=topic;
    if(topic.review)break;
  }
  assert.deepEqual(simple(topics.choices.prompts),['桌面更宽','保留电视柜']);
  assert.match(topics.living.text,/1800 × 520/);
  assert.equal(topics.workPower.target.id,pair.options[1].focus.id);
  assert.match(topics.workPower.text,/P11、P12 和 N04|P11、P12、N04/);
  assert.equal(topics.workPower.target.layer,'electric');
  assert.match(topics.electric.text,/40 处点位 · 11 组开关控制/);
  assert.equal(topics.finish.target.layer,'hard');
  assert.match(topics.budget.text,/141,405.75/);
  assert.ok(topics.decision.review);
  assert.equal(Compare.nextReview({...pair,index:-1}).key,'original');
  const single={...pair,index:0,options:[pair.options[0]]};
  assert.equal(Compare.nextReview(single).key,'living');
  assert.equal(JSON.stringify(pair),before);
});

test('待采纳草稿恢复分支、复核进度和选区，原项目、正式报价和交付件保持独立',()=>{
  const s=sample();s.projectId='draft-test';
  const base=JSON.stringify(s);
  const pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s,index:1,layer:'layout',
    reviews:{1:['choices','living','workPower']}};
  const b=pair.options[1];
  pair.override=b.focus;
  const child={...propose(b.state,'再加个网口',b.focus),base:s,parent:pair,index:0,layer:'layout'};
  assert.equal(child.options[0].state.design.points.length,41);
  const before=JSON.stringify(child);
  const draft=Projects.packDraft(child,[{user:true,text:'再加个网口'},{text:'新提案',actions:[['adopt','错按不可执行']]}],'electric');
  const copy=simple(s);
  copy.geometry.updatedAt='later';
  const restored=Projects.unpackDraft(copy,simple(draft));
  assert.ok(restored);
  assert.equal(restored.view,'electric');
  assert.equal(restored.pair.index,0);
  assert.equal(restored.pair.original,D.budget(s).total);
  assert.equal(restored.pair.options[0].price,141515.75);
  assert.equal(restored.pair.parent.index,1);
  assert.equal(restored.pair.parent.options[1].price,141405.75);
  assert.equal(restored.pair.parent.override.id,b.focus.id);
  assert.equal(Compare.nextReview(restored.pair.parent,restored.pair.parent.reviews[1]).key,'electric');
  assert.equal(restored.chat[0].text,'再加个网口');
  assert.ok(!restored.chat[1].actions);
  assert.equal(restored.pair.base.design.points.length,0);
  assert.equal(restored.pair.base.design.decisions.length,0);
  assert.equal(JSON.stringify(child),before);
  assert.equal(JSON.stringify(s),base);
  restored.pair.options[0].state.design.points.pop();
  assert.equal(draft.levels[0].options[0].state.design.points.length,41);
  assert.equal(JSON.stringify(child),before);
  assert.equal(Delivery.planFile({...s,draft}),Delivery.planFile(s));
  assert.ok(!('draft' in Projects.validate({...s,draft})));
});
test('过期或损坏的草稿不恢复，不信任候选缓存的费用、现场记录和墙网',()=>{
  const s=sample();s.projectId='draft-guard';
  const pair={...propose(s,'规划全屋电路'),index:-1,layer:'soft',base:s};
  const draft=Projects.packDraft(pair,[],'soft');
  const recover=(p=draft,base=s)=>Projects.unpackDraft(base,p);
  assert.equal(recover().pair.index,-1);
  const fake=simple(draft);
  fake.levels[0].options[0].price=1;
  assert.equal(recover(fake).pair.options[0].price,pair.options[0].price);
  for(const change of [x=>x.projectId='another',x=>x.design.prices['floor-master']=99,x=>x.design.brief='新要求',
    x=>x.furniture[0].cx+=1,x=>x.geometry.openings.doors.pop(),x=>x.geometry.walls[0][0]+=1,
    x=>x.design.tasks.layout={stamp:'other',time:1000}]){
    const alt=simple(s);change(alt);
    assert.equal(recover(draft,alt),null);
  }
  for(const change of [p=>p.levels[0].index=2,p=>p.levels[0].options[0].state.geometry.walls.pop(),
    p=>p.levels[0].options[0].state.design.tasks.layout={time:1234},p=>p.levels[0].options[0].state.projectId='other',
    p=>p.levels[0].options[0].state.design.points[0].x='错误坐标',p=>p.view='invalid',p=>p.levels[0].reviews={0:'不是清单'},
    p=>p.levels[0].reviews=false,p=>p.levels[0].lastView='fake',p=>p.levels[0].reference=[{}],
    p=>p.levels[0].override={kind:'point',id:'p1',ids:3},p=>p.levels[0].options[0].focus={kind:'room'}]){
    const alt=simple(draft);change(alt);assert.equal(recover(alt),null);
  }
  assert.ok(recover());
});

test('一句话先按偏好选版再追加，关联的工位、点数和价格都跟所选方案走',()=>{
  const s=sample(),pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s,index:0};
  const before=JSON.stringify(pair);
  for(const [t,index,n,kind] of [
    ['保留电视柜，再加个网口',1,1,'network'],['不想换电视柜，加两个插座',1,2,'outlet'],
    ['省钱优先，多加一个网口',1,1,'network'],['我想保留电视柜再加一个网口',1,1,'network'],
    ['桌子要宽一些，顺便帮我加个插座',0,1,'outlet']
  ]){
    const r=Compare.resolvePreference(pair,t);
    assert.equal(r.index,index,t);
    assert.equal(Compare.resolvePreference({...pair,options:[...pair.options].reverse()},t).index,1-index);
    assert.ok(r.edit,t);
    const chosen=pair.options[r.index];
    const next=first(chosen.state,r.edit,chosen.focus);
    assert.equal(next.design.points.length,40+n);
    assert.equal(next.furniture.find(f=>f.type==='tvstand').w,index?2400:1550);
    for(const pt of next.design.points.slice(-n)){
      assert.equal(pt.itemId,chosen.focus.id);
      assert.equal(pt.kind,kind);
    }
    if(kind==='network')assert.equal(D.budget(next).total,141515.75);
    assert.equal(next.design.decisions.length,0);
  }
  assert.equal(JSON.stringify(pair),before);
  assert.match(Compare.advice({...pair,options:[...pair.options].reverse()}),/看 B.*2200 mm.*B 的桌面多 400 mm.*1550 mm.*A 将电视和沙发换边/);
  for(const t of ['保留电视柜，别加网口','优先省钱，再加插座并采纳','桌面更宽，不想加插座','优先省钱，删除电视柜再加插座',
    '优先省钱，加网口后撤销','保留电视柜，加网口再锁定书桌','保留电视柜，加个插座并导出','保留电视柜，采纳方案 B']){
    assert.equal(Intent.priorityEdit(t),null,t);
    const r=Compare.resolvePreference(pair,t);
    assert.ok(r&&!r.edit&&!r.retry&&r.index===undefined,t);
  }
  pair.options[0].price=pair.options[1].price;
  const tie=Compare.resolvePreference(pair,'优先省钱，加网口');
  assert.ok(!tie.edit&&tie.index==null);
  assert.match(tie.text,/费用相同/);
});
test('沿用原柜允许换向，要求留在原位时重算并解释让出的空间，锁定始终有效',()=>{
  const s=sample(),goal='一家三口，预算15万，喜欢原木，客厅要双人办公';
  const cabinet=state=>state.furniture.find(f=>f.type==='tvstand');
  const pose=({cx,cy,rot,w,d})=>[cx,cy,rot,w,d];
  const ref=pose(cabinet(s)),pair={...propose(s,goal),base:s,index:1};
  const before=JSON.stringify(pair);
  for(const text of ['保留电视柜','原来的电视柜不换','不用换电视柜','电视柜已经买好了','别换电视柜','电视柜不要换']){
    const q=Intent.parse(s,goal+'，'+text);
    assert.equal(q.cabinet,'reuse',text);
    assert.equal(Intent.priority(text),'cabinet',text);
    const {options}=Planner.proposals(s,q);
    assert.ok(options.every(o=>cabinet(o.state).w===2400),text);
    assert.deepEqual(pose(cabinet(options[0].state)),ref);
    assert.notDeepEqual(pose(cabinet(options[1].state)),ref);
    assert.match(Compare.difference(options,s),/A 的桌面多 400 mm，需要移走茶几。B 将电视和沙发换边/);
  }
  for(const text of ['电视柜不动','电视柜原位不动','电视柜位置不动','保持电视柜的位置','不要动电视柜','电视柜不能移动','电视柜不要挪动','原电视柜保持不变']){
    assert.equal(Intent.priority(text),'fixed',text);
    assert.equal(Intent.parse(s,goal+'，'+text).cabinet,'fixed',text);
  }
  const req=Compare.resolvePreference(pair,'电视柜位置不动，再加个网口');
  assert.match(req.text,/两版都要移走茶几。A 的桌面多 400 mm/);
  assert.deepEqual(simple(req.prompts),['再加个网口']);
  assert.equal(req.retry.options.length,2);
  const again={...req.retry,base:s,index:0,parent:pair};
  for(const o of again.options){
    assert.deepEqual(pose(cabinet(o.state)),ref);
    assert.match(o.title,/原柜不动/);
    assert.ok(!o.state.furniture.some(f=>f.type==='coffeetable'));
    assert.equal(o.state.design.points.length,40);
    assert.equal(o.state.design.decisions.length,0);
  }
  assert.match(Compare.advice(again),/两版都要移走茶几/);
  assert.ok(!Compare.resolvePreference(again,'电视柜不动').retry);
  assert.equal(Compare.resolvePreference(again,'电视柜不动，补一个网口').edit,'补一个网口');
  for(const obj of [{parent:pair},{archived:0},{request:'给我两套全屋方案'}]){
    const blocked=Compare.resolvePreference({...pair,...obj},'电视柜不动');
    assert.ok(!blocked.retry&&!blocked.edit);
    assert.match(blocked.text,/保留当前预览/);
  }
  assert.equal(JSON.stringify(pair),before);
  const locked=first(s,'锁定电视柜');
  const {options}=propose(locked,goal+'，保留电视柜');
  for(const o of options)assert.deepEqual(simple(cabinet(o.state)),simple(cabinet(locked)));
});
test('从 B 追加后采纳仍能重看当初两版，不能让旧 B 覆盖新增网口或现场信息',()=>{
  const s=sample();s.projectId='derived-pair';
  const pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s,index:1,layer:'layout'};
  const b=pair.options[1];
  const edit={...propose(b.state,'再加个网口',b.focus),base:s,index:0,layer:'layout',parent:pair};
  const restored=Projects.unpackDraft(s,Projects.packDraft(edit,[],'electric')).pair;
  const saved=restored.options[0];
  const current=D.clone(saved.state);
  D.recordDecision(current,saved);
  const archive=Projects.archive(current,restored);
  assert.ok(archive.adjusted);
  assert.equal(archive.chosen,1);
  assert.equal(archive.options[1].state.design.points.length,40);
  const before=JSON.stringify(current);
  const history=Projects.recall(current,simple(archive));
  assert.ok(history.sameDrawing&&history.readOnly&&history.adjusted);
  assert.match(Compare.advice(history),/电视柜缩短到 1550 mm/);
  assert.doesNotMatch(Compare.advice(history),/移走书桌|移走办公椅/);
  assert.equal(Compare.preference(history,'cabinet').index,1);
  assert.equal(history.reference.length,s.furniture.length);
  assert.equal(history.original,141515.75);
  assert.deepEqual(simple(history.options.map(o=>o.price)),[141702.75,141405.75]);
  assert.equal(JSON.stringify(current),before);
  assert.equal(JSON.parse(Delivery.planFile(current)).design.points.length,41);
  assert.ok(!JSON.stringify(current).includes('沿墙长桌 · 缩短电视柜'));
});

test('软装核对按采购表的物件计数，不把补录费用、家电与面层混进来',()=>{
  const s=sample(),pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s,index:1};
  const b=pair.options[1].state,all=Brief.purchase(b),soft=Brief.purchase(b,D.budget(b),'soft');
  assert.equal(all.items.length,49);
  assert.equal(soft.items.length,36);
  assert.equal(soft.cost,48325);
  assert.equal(soft.pending.length,36);
  const row=Brief.review(b).rows.find(r=>r.id==='soft');
  assert.match(row.note,/待选购 36 件.*三人沙发.*4,500.00/);
  assert.equal(row.targets[0].layer,'soft');
  assert.equal(row.targets[1].layer,'shopping');
  assert.equal(row.targets[2].id,soft.top.id.slice(5));
  assert.equal(Compare.nextReview(pair,['choices','living','workPower','electric','finish']).key,'soft');
  const changed=D.clone(b);
  changed.design.extras.push({id:'shipping',name:'配送费',group:'soft',qty:1,price:500});
  const sofa=changed.furniture.find(f=>f.id===row.targets[2].id);
  sofa.status='已到货';
  const check=Brief.purchase(changed,D.budget(changed),'soft');
  assert.equal(check.pending.length,35);
  assert.equal(check.cost,soft.cost);
  assert.notEqual(check.top.id,soft.top.id);
  assert.equal(D.budget(changed).byGroup.soft,48825);
  for(const t of ['看看采购清单','采购表','哪些家具还没买？','利旧清单','查看家具采购','看看软装采购清单'])assert.ok(Intent.shoppingRequest(t),t);
  for(const t of ['不要看采购表','帮我把书桌加入采购清单','采购价3000元','预算明细','给我软装方案'])assert.ok(!Intent.shoppingRequest(t),t);
});
test('保留柜体不擅自清零，明确利旧与不计购置费时再调整报价、清单和复核状态',()=>{
  const s=sample(),pair={...propose(s,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base:s,index:0};
  const select=Compare.resolvePreference(pair,'保留电视柜');
  assert.equal(select.index,1);
  assert.match(select.text,/仍计入 ¥1,480/);
  const b=pair.options[1],original=b.state;
  const tv=x=>x.furniture.find(f=>f.type==='tvstand');
  const key='item-'+tv(original).id;
  const before=JSON.stringify(original),sig=D.signatures(original);
  const kept=first(original,'电视柜利旧',b.focus);
  assert.equal(tv(kept).status,'利旧');
  assert.equal(D.budget(kept).total,141405.75);
  assert.ok(!Object.hasOwn(kept.design.prices,key));
  assert.equal(Brief.purchase(kept).kept,1480);
  assert.match(Brief.purchase(kept).note,/利旧费用仍在估算内/);
  for(const t of [select.prompts[0],'客厅电视柜利旧，不再计购置费','保留电视柜，不计购置费','已经买好的电视柜不用再算钱']){
    const r=Compare.resolvePreference(pair,t);
    assert.equal(r.index,1,t);
    const o=propose(b.state,r.edit,b.focus).options[0],next=o.state;
    assert.equal(o.layer,'soft');
    assert.equal(o.focus.id,tv(original).id);
    assert.match(o.notes.join(' '),/参考价 ¥1,480.00 调为 ¥0.00/);
    assert.equal(o.price,139925.75);
    assert.equal(tv(next).status,'利旧');
    assert.equal(next.design.prices[key],0);
    assert.equal(next.design.target,150000);
    assert.deepEqual(simple(next.design.points),simple(original.design.points));
    assert.equal(next.design.brief,original.design.brief);
    assert.equal(Brief.purchase(next).kept,0);
    const purchase=Brief.purchase(next,D.budget(next),'soft');
    assert.equal(purchase.pending.length,35);
    assert.equal(purchase.cost,46845);
    const nextSig=D.signatures(next);
    for(const k of ['layout','survey','electric','finish','hidden'])assert.equal(nextSig[k],sig[k]);
    for(const k of ['buy','handover'])assert.notEqual(nextSig[k],sig[k]);
    const report=Delivery.reports(next,D.budget(next));
    const item=report['家具与设备'].find(r=>r[1]==='电视柜');
    assert.equal(item[6],0);
    assert.equal(item[7],'利旧');
    assert.equal(report['费用明细'].find(r=>r[2]==='电视柜')[6],0);
    assert.ok(propose(next,r.edit).readOnly);
    const restored=Projects.validate(JSON.parse(Delivery.planFile(next)));
    assert.equal(tv(restored).status,'利旧');
    assert.equal(D.budget(restored).total,139925.75);
  }
  assert.equal(JSON.stringify(original),before);
  const extra=first(original,'加一个网口',b.focus);
  const both=first(extra,'电视柜利旧，不计购置费',b.focus);
  assert.equal(D.budget(both).total,140035.75);
  assert.equal(both.design.points.length,41);
  assert.equal(both.design.points.at(-1).itemId,b.focus.id);
});
test('利旧要指定唯一对象，保留手填金额、锁定和其他物件，排除混合及否定表述',()=>{
  const s=sample(),f=s.furniture.find(f=>f.type==='tvstand');
  const key='item-'+f.id;s.design.prices[key]=2060.45;
  const existing=D.budget(s);
  const a=first(s,'电视柜利旧');
  assert.equal(D.budget(a).total,existing.total);
  assert.equal(a.design.prices[key],2060.45);
  const style=first(a,'全屋换成现代简约风');
  assert.equal(style.furniture.find(it=>it.id===f.id).color,f.color);
  const b=propose(a,'这件利旧，不计购置费',{kind:'furn',id:f.id}).options[0];
  assert.match(b.notes.join(' '),/继续利旧.*手填价 ¥2,060.45/);
  assert.equal(b.price,D.amount(existing.total-2060.45));
  assert.equal(a.design.prices[key],2060.45);
  const query=propose(s,'衣柜利旧，不计费用');
  assert.ok(query.items.length>1);
  const id=query.items[1],selected=first(s,'衣柜利旧，不计费用',selection('furn',id));
  assert.deepEqual(simple(selected.furniture.filter(it=>it.status==='利旧').map(it=>it.id)),[id]);
  assert.equal(selected.design.prices['item-'+id],0);
  assert.equal(selected.design.prices[key],2060.45);
  assert.ok(propose(s,'这件利旧').ask);
  assert.ok(propose(s,'主卧电视柜利旧，不计购置费').readOnly);
  const locked=first(s,'锁定电视柜');
  assert.equal(propose(locked,'电视柜利旧，不计购置费').lockedId,f.id);
  for(const t of ['电视柜不利旧','不要利旧电视柜','不保留电视柜，不计购置费','保留电视柜','电视柜利旧吗？','保留电视柜，再加网口','电视柜和衣柜利旧','电视柜利旧，采纳','家具全部利旧','利旧清单','电视柜利旧，费用按500元']){
    assert.equal(Intent.reuseRequest(s,t),null,t);
    assert.notEqual(Intent.parse(s,t).intent,'reuse',t);
  }
});

test('实际报价只改变指定物件的单价，报价、参考价、限价与目标预算各自独立',()=>{
  const s=first(sample(),'一家三口，预算15万，喜欢原木，客厅双人办公');
  const ref=s.furniture.find(f=>f.type==='desk'&&D.roomName(s,D.roomAt(s,f.cx,f.cy))==='客厅');
  const key='item-'+ref.id,base=D.budget(s),before=JSON.stringify(s);
  const chosen=selection('furn',ref.id);
  for(const sentence of ['客厅书桌单价改成 980.50 元','请把这张单价改为980.5元','客厅书桌采购价是980.50元','客厅的书桌按980.50元算','这件报价 980.5 元']){
    const a=propose(s,sentence,chosen).options?.[0];
    assert.ok(a,sentence);
    assert.equal(a.price,D.amount(base.total-D.itemRate(ref)+980.5));
    assert.equal(a.state.design.prices[key],980.5);
    assert.equal(a.state.design.target,150000);
    assert.equal(a.state.design.brief,s.design.brief);
    assert.equal(a.state.design.residents,s.design.residents);
    assert.deepEqual(simple(a.state.furniture),simple(s.furniture));
    assert.deepEqual(simple(a.state.design.points),simple(s.design.points));
    assert.equal(D.money(a.state.design.prices[key]),'¥980.50');
    const back=first(a.state,'恢复参考价',a.focus);
    assert.ok(!Object.hasOwn(back.design.prices,key));
    assert.equal(D.budget(back).total,base.total);
    assert.equal(propose(a.state,'客厅书桌预算 1000 元').options,undefined);
    assert.match(propose(a.state,'客厅书桌预算 1000 元').ask,/单件 ¥980.50。已列金额在限价内/);
    const table=Delivery.reports(a.state,D.budget(a.state));
    assert.ok(table['家具与设备'].some(r=>r[0]==='客厅'&&r[1]===ref.name&&r[6]===980.5));
    assert.ok(table['费用明细'].some(r=>r[1]==='客厅'&&r[2]===ref.name&&r[5]===980.5&&r[8]==='手填'));
  }
  const user=first(s,'三人沙发报价 ￥2,560.29');
  assert.equal(user.design.residents,s.design.residents);
  assert.equal(user.design.prices['item-'+s.furniture.find(f=>f.name==='三人沙发').id],2560.29);
  assert.ok(propose(s,'衣柜单价改成785元').items.length>1);
  assert.ok(propose(s,'这件单价改成500元').ask);
  assert.ok(propose(s,'主卧电视柜单价改成1200').readOnly);
  assert.ok(propose(first(s,'锁定电视柜'),'电视柜报价 1234 元').lockedId);
  for(const text of ['书桌价格不要改成2600','不把电视柜单价改为1300','书桌单价改为 1000.345 元','冰箱单价改为 1800 W','两张书桌单价改为 600 元','衣柜和冰箱单价改成￥700','我想把冰箱单价改为-10元','电视柜单价改到 10000000','书桌单价改为1000且采纳']){
    assert.ok(propose(s,text,chosen).readOnly,text);
  }
  assert.equal(JSON.stringify(s),before);
});
test('改回新购后保留原有零元报价并提示核价，明确恢复或改价后解除提醒',()=>{
  const s=sample(),tv=s.furniture.find(f=>f.type==='tvstand'),key='item-'+tv.id;
  const reused=first(s,'电视柜利旧，不计购置费');
  assert.equal(Brief.purchase(reused).unpriced.length,0);
  assert.equal(reused.design.prices[key],0);
  const newItem=first(reused,'电视柜不利旧了');
  const price=Brief.purchase(newItem);
  assert.equal(price.unpriced.length,1);
  assert.equal(price.unpriced[0].id,key);
  assert.equal(price.unpriced[0].status,'待选购');
  assert.equal(newItem.design.prices[key],0);
  assert.match(price.note,/单价为零/);
  assert.ok(D.issues(newItem).some(issue=>issue.view==='budget'&&issue.sel.id===tv.id));
  assert.ok(D.checkIn(newItem).actions.some(a=>a.key==='quote-check'));
  assert.ok(Delivery.reports(newItem,D.budget(newItem))['待确认事项'].some(r=>r[0]==='预算'&&r[1].includes('电视柜')));
  const row=Brief.review(newItem).rows.find(r=>r.id==='budget');
  assert.ok(row.attention);
  assert.equal(row.targets[0].filter,'待核价');
  for(const text of ['查看零元物件','待核价清单','核对0元家具'])assert.ok(Intent.shoppingRequest(text));
  for(const next of [first(newItem,'电视柜恢复参考价'),first(reused,'电视柜改为新购，恢复参考价')]){
    assert.equal(D.budget(next).total,D.budget(s).total);
    assert.ok(!Object.hasOwn(next.design.prices,key));
    assert.equal(Brief.purchase(next).unpriced.length,0);
    assert.ok(!D.issues(next).some(issue=>issue.label.includes('单价为零')));
  }
  const real=first(reused,'电视柜改为新购，按 1800.50 元算');
  assert.equal(real.design.prices[key],1800.5);
  assert.equal(real.furniture.find(f=>f.id===tv.id).status,'待选购');
  assert.equal(Brief.purchase(real).unpriced.length,0);
  assert.equal(Brief.purchase(first(reused,'电视柜报价500元')).kept,500);
  assert.equal(Brief.purchase(reused).kept,0);
});

test('按点号查询、录入高度和铭牌功率时，同组同时生效，不移动设备也不重复计费',()=>{
  const s=propose(sample(),'一家三口，预算15万，喜欢原木，客厅双人办公').options[1].state;
  const pt=(a,code)=>a.design.points.find(p=>p.code===code);
  const original=JSON.stringify(s),b=D.budget(s),sig=D.signatures(s);
  assert.match(propose(s,'定位 p11').ask,/P11 · 客厅 · 普通插座.*\n.*\n关联书桌/);
  assert.match(propose(s,'n04在哪里？').ask,/弱电网络/);
  assert.ok(propose(s,'D01').readOnly);
  const a=propose(s,'P11、P12 距地 34 厘米').options[0];
  assert.equal(a.price,b.total);
  assert.equal(a.focus.ids.length,2);
  assert.ok(propose(a.state,'高度改为400 mm',a.focus).readOnly);
  for(const code of ['P11','P12']){
    assert.equal(pt(a.state,code).height,340);
    assert.equal(pt(s,code).height,null);
  }
  const c=first(a.state,'D01 功率 1.8 kW，距地 0.41 米');
  assert.equal(pt(c,'D01').watts,1800);
  assert.equal(pt(c,'D01').height,410);
  assert.equal(pt(c,'D01').itemId,pt(s,'D01').itemId);
  assert.equal(D.budget(c).total,b.total);
  assert.deepEqual(c.furniture,s.furniture);
  assert.equal(c.design.points.length,s.design.points.length);
  assert.equal(c.design.decisions.length,0);
  assert.equal(c.design.brief,s.design.brief);
  assert.equal(c.design.target,150000);
  assert.notEqual(D.signatures(c).electric,sig.electric);
  assert.equal(D.signatures(c).buy,sig.buy);
  assert.equal(D.signatures(c).layout,sig.layout);
  const csv=Delivery.reports(c,D.budget(c))['电路需求'];
  assert.deepEqual(simple(csv.find(r=>r[0]==='D01').slice(6,8)),[410,1800]);
  assert.equal(csv.find(r=>r[0]==='P12')[6],340);
  const d=first(c,'这个点位功率清空',selection('point',pt(c,'D01').id));
  assert.equal(pt(d,'D01').watts,null);
  assert.equal(pt(d,'D01').height,410);
  for(const request of ['P11、P98 距地 340 mm','P11 距地 340','P11 高度 300 W','D01 功率 1800 mm','D01 功率 1.7 kW，功率2 kW','D01 功率 -2 kW','P11 距地 20001 mm','P11 高度 2.3 mm','P11 距地 320mm 并采纳','S01 控制 P02','L01 控制 L02','D01 功率不要改成2000W']){
    const result=propose(s,request);
    assert.ok(result.ask&&result.readOnly&&!result.options,request);
  }
  assert.equal(JSON.stringify(s),original);
});
test('设备名录入只匹配唯一的现有设备电源，重复、缺失或房间不符不新增设备或费用',()=>{
  const s=sample(),p=first(s,'规划全屋电路');
  for(const command of ['洗衣机功率 1800W','洗衣阳台洗衣机额定功率1.8千瓦','洗衣机的功率改为1800 瓦']){
    const a=first(p,command);
    const target=a.furniture.find(f=>f.type==='washer');
    assert.equal(a.design.points.find(pt=>pt.itemId===target.id).watts,1800);
    assert.equal(a.design.points.length,p.design.points.length);
    assert.deepEqual(a.furniture,p.furniture);
    assert.equal(D.budget(a).total,D.budget(p).total);
    assert.ok(propose(a,command).readOnly);
  }
  assert.ok(propose(s,'洗衣机功率1800W').readOnly);
  assert.ok(propose(p,'厨房洗衣机功率1800W').readOnly);
  const f=p.furniture.find(item=>item.type==='washer');
  const copy={...f,id:f.id+'-other'};
  p.furniture.push(copy);
  assert.ok(propose(p,'洗衣机功率1800W').readOnly);
  assert.ok(first(p,'洗衣机功率1800W',selection('furn',f.id)));
  assert.ok(propose(p,'洗衣机功率1800W',selection('furn',copy.id)).readOnly);
});
test('开关控制意向变更会核对跨房间与原灯位，清单和会审数据跟随同一个快照',()=>{
  const s=first(sample(),'按家具规划全屋电路');
  assert.equal(D.controls(s).count,11);
  assert.equal(D.controls(s).unassigned.length,0);
  const result=propose(s,'S01 控制 L03').options[0],a=result.state;
  assert.match(result.warnings.join(' '),/跨空间控制/);
  assert.match(result.warnings.join(' '),/L01 将不再关联/);
  assert.equal(D.controls(a).unassigned[0].code,'L01');
  assert.match(propose(a,'S01 控制什么？').ask,/L03/);
  assert.match(propose(a,'L03 谁控制').ask,/S01、S03/);
  assert.ok(D.issues(a).some(i=>i.label.includes('L01')&&i.sel?.kind==='point'));
  assert.match(Brief.review(a).rows.find(r=>r.id==='electric').note,/1 个灯位需确认控制方式/);
  assert.equal(Delivery.reports(a,D.budget(a))['电路需求'].find(r=>r[0]==='S01')[8],'L03');
  assert.equal(D.budget(a).total,D.budget(s).total);
  assert.ok(propose(a,'S01 控制 L03').readOnly);
  assert.equal(D.controls(first(a,'S01 改为控制 L01')).unassigned.length,0);
});

test('采购询问同时限定品类和状态，与清单共用物件、件数和小计，完整项目保持原样',()=>{
  const pair=propose(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公');
  const s=first(pair.options[1].state,'电视柜利旧，不计购置费');
  const before=JSON.stringify(s);
  const check=(command,group,filter,expected)=>{
    const parsed=Intent.shoppingRequest(command);
    assert.deepEqual(simple(parsed),{group,filter},command);
    const catalog=Brief.purchase(s,D.budget(s),parsed.group,parsed.filter);
    assert.equal(catalog.visibleValue,expected,command);
    assert.ok(catalog.visible.every(row=>row.id.startsWith('item-')&&(!group||row.group===group)));
    return catalog;
  };
  check('看看采购清单','','','49 件 · ¥71,575.00');
  check('看看软装采购清单','soft','','36 件 · ¥46,845.00');
  check('查看全屋硬装采购表','hard','','10 件 · ¥17,430.00');
  check('家电有哪些要买','equipment','待选购','3 件 · ¥7,300.00');
  check('看看哪些还没买','','待选购','48 件 · ¥71,575.00');
  check('家电已到货清单','equipment','已到货','0 件 · ¥0.00');
  check('查看固定厨卫的利旧清单','hard','利旧','0 件 · ¥0.00');
  const reused=check('看看软装利旧清单','soft','利旧','1 件 · ¥0.00');
  assert.equal(reused.visible[0].name,'电视柜');
  assert.equal(reused.value,'36 件 · ¥46,845.00');
  assert.equal(Brief.review(s).rows.find(row=>row.id==='soft').targets[1].group,'soft');
  assert.equal(JSON.stringify(s),before);
  const item=s.furniture.find(f=>f.type==='tvstand');
  item.status='待选购';
  check('家电待核价清单','equipment','待核价','0 件 · ¥0.00');
  check('看看软装待核价清单','soft','待核价','1 件 · ¥0.00');
  check('软装还需要买什么','soft','待选购','36 件 · ¥46,845.00');
});

test('直接读取间序交付包只访问目录和根方案，导入后的图纸、报价和点位与单独 JSON 一致',async()=>{
  const zip=require('../zip-store');
  const b=propose(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公').options[1].state;
  const s=first(b,'电视柜利旧，不计购置费');
  s.projectId='zipped-project';
  const original=Delivery.planFile(s);
  const blob=await zip.build([{name:'图纸/平面布置.png',data:new Uint8Array(2**20)},
    {name:'plan.json',data:original},{name:'设计交底书.html',data:'<html>仅供浏览</html>'}]);
  const reads=[];
  const file={size:blob.size,slice(start,end){reads.push([start,end]);return blob.slice(start,end);}};
  const text=await zip.readPlan(file);
  assert.equal(text,original);
  assert.equal(reads.length,4);
  assert.ok(reads.every(([a])=>a>=2**20));
  const copy=Projects.validate(JSON.parse(text));
  assert.equal(D.budget(copy).total,139925.75);
  assert.equal(copy.furniture.length,49);
  assert.equal(copy.design.points.length,40);
  assert.equal(Brief.purchase(copy).reused[0].name,'电视柜');
  assert.deepEqual(simple(Delivery.reports(copy,D.budget(copy))),simple(Delivery.reports(s,D.budget(s))));
});
test('不完整的 ZIP、非项目包、重复根方案和损坏内容均不进入项目导入',async()=>{
  const zip=require('../zip-store');
  const item={name:'plan.json',data:Delivery.planFile(sample())};
  const blob=await zip.build([item]);
  for(const f of [new Blob(),blob.slice(0,19),blob.slice(3),blob.slice(0,-1),
    await zip.build([item,item]),await zip.build([{...item,name:'其他/plan.json'}]),await zip.build([{name:'说明.txt',data:'请另选'}])]){
    await assert.rejects(zip.readPlan(f),/交付包|plan.json/);
  }
  const bytes=new Uint8Array(await blob.arrayBuffer());
  for(const i of [0,6,8,14,18,22,26,28,30,39,bytes.length-22,bytes.length-14,bytes.length-6]){
    const changed=bytes.slice();changed[i]^=1;
    await assert.rejects(zip.readPlan(new Blob([changed])),/交付包|plan.json/);
  }
  const bad=await zip.build([{name:'plan.json',data:'{"title":"没有图纸"}'}]);
  const text=await zip.readPlan(bad);
  assert.throws(()=>Projects.validate(JSON.parse(text)),/无效/);
});

test('只读点位核对使用实际空间和点号，明确新增、上限和询问不混淆',()=>{
  const pair=propose(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公');
  const s=pair.options[1].state;
  const original=JSON.stringify(s),focus=selection('room','laundry');
  for(const [text,roomId,filter,expected] of [
    ['客厅有几个网口？','living','network','N03、N04'],['看看这里的电路清单','laundry','all','L05、S05、D01'],
    ['哪些设备功率没填','','watts','D01、D02'],['查看主卧开关位置','master','switch','S01'],
    ['查看主卧飘窗点位清单','bay1','all',''],['看看主卧点位清单','master','all','L01、S01、P01、P02'],
    ['查看厨房点位','kitchen','all','L07、S07'],['核对厨房台面用电','kitchen','outlet',''],
    ['核对餐厅电源','dining','supply','D02、P07'],['客厅有插座吗？','living','outlet','P09、P10、P11、P12'],
    ['看看厨房插座位置','kitchen','outlet',''],['家里有几个网口','','network','N01、N02、N03、N04']
  ]){
    const q=Intent.powerRequest(s,text,focus);
    assert.deepEqual(simple(q),{roomId,filter},text);
    const read=D.pointReview(s,roomId,filter);
    assert.equal(read.visible.map(p=>p.code).join('、'),expected);
    assert.ok(read.brief.includes(expected));
    assert.ok(propose(s,text,focus).readOnly);
  }
  const choices=Intent.powerRequest(s,'看看阳台点位清单',pair.options[1].focus);
  assert.deepEqual(simple(choices.ambiguous.map(r=>r.id)),['laundry','balcony']);
  assert.equal(Intent.powerRequest(s,'看看阳台点位清单',focus).roomId,'laundry');
  assert.equal(Intent.powerRequest(s,'看看这里的电路清单',pair.options[1].focus).roomId,'living');
  assert.ok(Intent.powerRequest(s,'看看这里的电路清单').ask);
  assert.equal(D.pointReview(s).lists.all.length,40);
  assert.equal(D.pointReview(s).lists.supply.length,14);
  assert.equal(D.pointReview(s).lists.outlet.length,12);
  assert.match(propose(s,'哪些房间没有普通插座').ask,/厨房.*设备电源另计/);
  assert.match(propose(s,'客厅最多2个插座').ask,/多出 2 处/);
  assert.match(propose(s,'厨房插座够用吗').ask,/无法判断/);
  for(const text of ['别再加两个插座','不需要加厨房插座','台面需要3个插座吗','厨房最多2个插座','哪里可以再加一个网口？']){
    assert.ok(!propose(s,text,focus).options,text);
  }
  for(const text of ['厨房加三个插座','客厅新增一个网口','P11 距地 34 厘米','S01 控制 L03','根据家具规划全屋电路','厨房台面共需 3 个普通插座'])assert.equal(Intent.powerRequest(s,text),null,text);
  const extra=first(s,'再加个网口',pair.options[1].focus);
  assert.equal(D.pointReview(extra,'living','network').visible.map(p=>p.code).join('、'),'N03、N04、N05');
  assert.equal(JSON.stringify(s),original);
});
test('缺功率、高度、位置与开关控制按当前图重新判定，零值保留，原费用不变',()=>{
  const s=first(sample(),'按家具规划全屋电路');
  const before=D.budget(s);
  const a=first(s,'D01 功率 0W，距地 0mm');
  assert.equal(D.pointReview(a,'','watts').visible.map(p=>p.code).join('、'),'D02');
  assert.equal(D.pointReview(a,'','height').visible.length,s.design.points.length-1);
  assert.equal(D.pointReview(a,'laundry','watts').visible.length,0);
  assert.deepEqual(simple(Delivery.reports(a,D.budget(a))['电路需求'].find(r=>r[0]==='D01').slice(6,8)),[0,0]);
  const cross=propose(a,'S01 控制 L03').options[0];
  for(const [command,list] of [['查看控制待核','L01、S01'],['看看跨空间控制','S01'],['看看位置待核的点位','']]){
    const {roomId,filter}=Intent.powerRequest(cross.state,command);
    assert.equal(D.pointReview(cross.state,roomId,filter).visible.map(p=>p.code).join('、'),list);
  }
  assert.equal(D.pointReview(cross.state,'master','control').visible.length,2);
  assert.equal(D.pointReview(cross.state,'kid','control').visible.length,0);
  const fixed=first(cross.state,'S01 改为控制 L01');
  assert.equal(D.pointReview(fixed,'','control').visible.length,0);
  assert.equal(D.currentWarnings(fixed,cross.warnings).some(w=>/跨空间|不再关联/.test(w)),false);
  assert.equal(D.budget(fixed).total,before.total);
  const pt=fixed.design.points.find(p=>p.code==='D01');
  fixed.furniture.find(f=>f.id===pt.itemId).cx+=160;
  assert.equal(D.pointReview(fixed,'','moved').visible[0].code,'D01');
});
test('厨房普通插座避让水槽、灶具、门扇、门口与房间边界，按实际放下的点数计价',()=>{
  const pair=propose(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公');
  const s=pair.options[1].state,b=D.budget(s),r=room(s,'kitchen'),original=JSON.stringify(s);
  const blocked=D.clearances({...s,furniture:s.furniture.filter(f=>['ksink','stove','fridge','ovencol'].includes(f.type))}).concat(D.approaches(s));
  assert.ok(blocked.some(rect=>D.overlap([1317,7695,1517,7895],rect)));
  assert.match(D.kitchenNeeds(s)[0].note,/小家电/);
  assert.match(Brief.review(s).rows.find(r=>r.id==='electric').note,/厨房尚未标出/);
  assert.ok(Compare.nextReview({...pair,base:sample(),index:1},['choices','living','workPower']).prompts.includes('核对厨房台面用电'));
  for(const cmd of ['厨房加三个插座','厨房加12个插座','厨房加十二个插座','厨房加１２个普通插座']){
    const n=cmd.includes('三')?3:12;
    const q=Intent.parse(s,cmd);
    assert.equal(q.n,n,cmd);
    const o=Planner.proposals(s,q).options[0],added=o.state.design.points.slice(s.design.points.length);
    assert.equal(added.length,n===3?3:6);
    for(const pt of added){
      const box=[pt.x-100,pt.y-100,pt.x+100,pt.y+100];
      assert.ok(D.fits(r,box));
      assert.ok(D.wallMounts(s)(pt.x,pt.y,true));
      assert.ok(!blocked.some(rect=>D.overlap(box,rect)));
      assert.equal(pt.height,null);
      assert.equal(pt.watts,null);
    }
    const lines=D.budget(o.state).lines;
    assert.equal(o.price,D.amount(b.total+added.length*D.kinds.outlet.price));
    assert.equal(lines.length,b.lines.length+added.length);
    assert.deepEqual(simple(o.state.design.points.slice(0,s.design.points.length)),simple(s.design.points));
    if(n>added.length)assert.match(o.warnings.join(' '),/还有 6 处待定位（普通插座 × 6），未计入估算/);
    else assert.doesNotMatch(o.warnings.join(' '),/待定位/);
  }
  for(const bad of ['厨房加0个插座','厨房加三百个插座','厨房加100个插座','厨房加2.5个插座','厨房加-3个插座']){
    const result=propose(s,bad);
    assert.ok(result.readOnly&&!result.options,bad);
  }
  assert.equal(JSON.stringify(s),original);
});
test('按厨房台面总数补缺、追加和改用途，保留原点及所有报价，设备说明不触发其他操作',()=>{
  const s=first(sample(),'厨房加两个插座');
  const prior=s.design.points[0];
  prior.height=333;prior.note='定制面板';s.design.prices['point-'+prior.id]=145.35;
  const b=D.budget(s),sig=D.signatures(s);
  const command='厨房台面共需3个普通插座，用于咖啡机、热水壶';
  const o=propose(s,command).options[0],a=o.state;
  assert.equal(o.price,D.amount(b.total+105));
  assert.equal(o.focus.ids.length,3);
  assert.deepEqual(simple(a.design.points.slice(0,2)),simple(s.design.points));
  assert.deepEqual(simple(a.rooms.kitchen.counterUse),{count:3,devices:'咖啡机、热水壶'});
  assert.equal(D.kitchenNeeds(a)[0].attention,false);
  assert.equal(D.kitchenNeeds(a)[0].placed.length,3);
  assert.equal(D.signatures(a).finish,sig.finish);
  assert.notEqual(D.signatures(a).electric,sig.electric);
  assert.ok(propose(a,command).readOnly);
  assert.ok(propose(a,'厨房台面要三个插座').readOnly);
  const extra=first(a,'厨房台面再加一个插座');
  assert.equal(extra.design.points.length,4);
  assert.equal(extra.rooms.kitchen.counterUse.devices,'咖啡机、热水壶');
  const less=first(a,'这里台面共需1个插座',selection('room','kitchen'));
  assert.equal(less.design.points.length,3);
  assert.match(D.kitchenNeeds(less)[0].note,/保留多出/);
  const rename=first(a,'厨房台面一共要3个插座，用于冰箱、洗衣机1800W、预算8万');
  assert.deepEqual(rename.furniture,a.furniture);
  assert.deepEqual(rename.design.points,a.design.points);
  assert.equal(rename.design.target,a.design.target);
  assert.equal(D.budget(rename).total,D.budget(a).total);
  assert.notEqual(D.signatures(rename).electric,D.signatures(a).electric);
  assert.equal(D.signatures(rename).finish,D.signatures(a).finish);
  const imported=Projects.validate(JSON.parse(Delivery.planFile(a)));
  assert.deepEqual(simple(imported.rooms.kitchen.counterUse),simple(a.rooms.kitchen.counterUse));
  for(const bad of [null,false,{}, {count:-1,devices:''},{count:100,devices:''},{count:2,devices:['洗碗机']},{count:2,devices:'a'.repeat(101)}]){
    const data=D.clone(a);data.rooms.kitchen.counterUse=bad;
    assert.throws(()=>Projects.validate(data),/无效/);
  }
});
test('厨房无柜或台面放不下时可保留需求，缺口进入复核和导出，现场变更不移走手填点位',()=>{
  const s=sample();
  s.furniture=s.furniture.filter(f=>f.type!=='counter');
  const price=D.budget(s).total;
  const none=propose(s,'厨房台面需要3个插座').options[0];
  assert.equal(none.price,price);
  assert.equal(none.state.design.points.length,0);
  assert.equal(D.kitchenNeeds(none.state)[0].missing,3);
  assert.match(none.warnings.join(' '),/橱柜台面/);
  assert.ok(propose(none.state,'厨房台面需要3个插座').readOnly);
  const option=propose(sample(),'厨房台面共需12个插座，用于咖啡机').options[0],a=option.state;
  const issues=Delivery.reports(a,D.budget(a))['待确认事项'];
  assert.ok(issues.some(([kind,desc])=>kind==='用电'&&/咖啡机.*6 处待定位，未计入估算/.test(desc)));
  const adjusted=first(a,'厨房台面总共要六个插座');
  assert.equal(D.kitchenNeeds(adjusted)[0].missing,0);
  assert.ok(!D.currentWarnings(adjusted,option.warnings).some(w=>w.includes('待定位')));
  const p=adjusted.design.points[0];
  p.x=1417;p.y=7795;
  assert.equal(D.kitchenNeeds(adjusted)[0].missing,1);
  assert.ok(D.issues(adjusted).some(i=>i.sel?.id===p.id&&i.label.includes('重叠')));
  const more=first(adjusted,'厨房台面总共要六个插座');
  assert.equal(more.design.points[0].id,p.id);
  assert.equal(more.design.points[0].x,1417);
  assert.equal(more.design.points[0].y,7795);
});

test('连续修改的说明对齐原方案、当前台面需求和所选分支，回退仍可查看旧目标',()=>{
  const base=sample(),root={base,index:0,...propose(base,'厨房台面要三个插座')};
  const add=(prior,request,selection)=>{
    const result=propose(prior.options[prior.index].state,request,selection);
    const o=result.options[0];
    o.notes=D.revisionNotes(prior,o);
    return {...result,parent:prior,base:prior.base,index:0};
  };
  const more=add(root,'厨房台面共需十二个插座');
  const met=add(more,'厨房台面总共要六个插座');
  assert.match(root.options[0].notes.join(' '),/计划 3 处/);
  assert.match(more.options[0].notes.join(' '),/计划 12 处.*6 处待定位/);
  const notes=met.options[0].notes.join(' ');
  assert.match(notes,/计划 6 处.*新增 6 处用电需求，普通插座 × 6/);
  assert.doesNotMatch(notes,/计划 3 处|计划 12 处|待定位|新增 3 处/);
  assert.equal(met.options[0].price-root.options[0].price,315);
  const family={base,index:1,...propose(base,'一家三口，预算15万，喜欢原木，客厅要双人办公')};
  const net=add(family,'再加个网口',family.options[1].focus);
  const old=add(net,'电视柜利旧，不计购置费');
  assert.match(net.options[0].notes[0],/方案 B.*增加 ¥110/);
  assert.match(old.options[0].notes[0],/方案 B.*减少 ¥1,370/);
  assert.equal(old.options[0].notes.filter(n=>n.includes('处用电需求，')).length,1);
  assert.match(old.options[0].notes.join(' '),/新增 41 处用电需求/);
  assert.doesNotMatch(old.options[0].notes.join(' '),/增加 ¥110/);
});

test('采纳后继续按实际筛选逐项浏览，重看和进度查询都不代填项目或现场记录',()=>{
  const picked=propose(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公').options[1];
  D.recordDecision(picked.state,picked);
  const s=Projects.validate(JSON.parse(Delivery.planFile(picked.state)));
  const before=JSON.stringify(s),seen=new Set();
  const step=()=>D.checkIn(s,{seen});
  for(const [key,filter,label] of [
    ['electric-list','height',/40 处安装高度/],
    ['electric-list','watts',/2 处设备功率/],
    ['electric-list','outlet',/厨房台面用电/],
    ['materials','',/硬装选材/],
    ['shopping','待选购',/49 件/],
    ['budget','',/费用/],
    ['site','',/现场复尺/]
  ]){
    const item=step().unseen[0];
    assert.equal(item.key,key);
    assert.equal(item.filter,filter);
    assert.match(item.label,label);
    assert.equal(step().actions[0].topic,item.topic);
    if(filter==='outlet')assert.equal(item.roomId,'kitchen');
    if(filter==='watts')assert.equal(D.pointReview(s,item.roomId,item.filter).visible.length,2);
    seen.add(item.topic);
  }
  assert.equal(step().unseen.length,0);
  assert.equal(step().tasks,0);
  assert.equal(step().actions[0].filter,'height');
  assert.equal(D.checkIn(s).unseen.length,7);
  assert.equal(JSON.stringify(s),before);
});

test('调整点位和采购后重算主题，区分真实缺项、零值、利旧和保留用电要求',()=>{
  const s=first(sample(),'一家三口，预算15万，喜欢原木，客厅要双人办公');
  const d=s.design,find=filter=>D.checkIn(s).topics.find(a=>a.filter===filter);
  for(const p of d.points){p.height=0;if(p.kind==='appliance')p.watts=0;}
  assert.equal(find('height'),undefined);
  assert.equal(find('watts'),undefined);
  assert.equal(find('control'),undefined);
  const sw=d.points.find(p=>p.kind==='switch');
  delete sw.controls;
  assert.match(find('control').label,/2 处灯控/);
  const item=s.furniture.find(f=>f.type==='tvstand');
  item.status='利旧';d.prices['item-'+item.id]=0;
  assert.equal(find('待核价'),undefined);
  assert.match(find('待选购').label,/48 件/);
  item.status='待选购';
  assert.equal(find('待核价').key,'quote-check');
  d.points=[];
  assert.equal(D.checkIn(s).topics.some(a=>a.key==='auto-points'),true);
  assert.equal(D.checkIn(s,{skipPower:true}).topics.some(a=>a.key==='auto-points'||a.key==='electric-list'),false);
});

test('空白项目和初始样板保留首次引导，手工布置、点位和报价无需采纳记录也能接续',()=>{
  const s=sample();s.isSample=true;
  assert.equal(D.hasWork(s),false);
  const manual=simple(s);
  manual.isSample=false;
  const file=Projects.validate(JSON.parse(Delivery.planFile(manual)));
  assert.equal(file.design.decisions.length,0);
  assert.equal(D.hasWork(file),true);
  file.furniture=[];
  assert.equal(D.hasWork(file),false);
  s.design.prices['item-'+s.furniture[0].id]=1234;
  assert.equal(D.hasWork(s),true);
  file.design.points.push(D.point(file,'outlet',500,500));
  assert.equal(D.hasWork(file),true);
  assert.equal(D.checkIn(file).tasks,0);
});

test('从 B 补网口再利旧，区分这次调整、原来两版和整份原方案的差额',()=>{
  const base=sample();
  const root={...propose(base,'一家三口，预算15万，喜欢原木，客厅要双人办公'),base,index:1};
  const b=root.options[1];
  const net={...propose(b.state,'再加个网口',b.focus),index:0,base,parent:root};
  const kept={...propose(net.options[0].state,'电视柜利旧，不计购置费'),index:0,base,parent:net};
  const before=JSON.stringify(kept);
  assert.deepEqual(simple(Compare.costSteps(net).map(s=>[s.key,s.diff])),[['B',110],['base',25851.34]]);
  assert.deepEqual(simple(Compare.costSteps(kept).map(s=>[s.key,s.from,s.diff])),[
    ['last',141515.75,-1480],['B',141405.75,-1370],['base',115664.41,24371.34]
  ]);
  assert.deepEqual(simple(Compare.costSteps(kept)[0].groups),[['软装',-1480]]);
  const reason=t=>{
    const cmd=Intent.followUp(t);
    assert.equal(cmd.type,'cost');
    return Compare.costReason(kept,cmd.reference);
  };
  assert.match(reason('这次省了多少钱？'),/调整后比上一版 少 ¥1,480。.*电视柜.*1,480 → ¥0.*相对方案 B，已列费用减少 ¥1,370。/s);
  assert.match(reason('比方案 B 省了多少'),/比方案 B 少 ¥1,370。.*网络口.*增加 ¥110/s);
  assert.match(reason('相对 A 差多少钱'),/比方案 A 少 ¥1,667/);
  assert.match(reason('跟原方案比呢？'),/比原方案 多 ¥24,371.34/);
  assert.match(reason('和上一版差多少'),/比上一版 少 ¥1,480/);
  assert.match(reason('A 和 B 差多少钱'),/未计入后续追加。.*B 比 A 少 ¥297/s);
  assert.equal(Intent.followUp('这两个桌面长度差多少厘米'),null);
  assert.equal(JSON.stringify(kept),before);
  assert.equal(Compare.costSteps({...kept,index:-1}).length,0);
});
