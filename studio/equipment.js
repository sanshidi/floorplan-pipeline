/* 设备试排与预留。用电需求可以早于设备存在，后续关联时沿用原编号和现场填写的资料。 */
const Equipment=(()=>{
  const D=Design;
  const inside=(r,f)=>WallWorkbench.containsPoint(r.poly,f.cx,f.cy);
  const laundry=new Set(['washer','dryer']);
  function frontArea(f,depth=600){
    const box=D.rect(f);
    const side=[3,0,1,2][((f.rot%360)+360)%360/90];
    box[(side+2)%4]=box[side];box[side]+=side<2?-depth:depth;
    return box;
  }
  function backed(supported,f){
    const angle=f.rot*Math.PI/180,c=Math.round(Math.cos(angle)),sn=Math.round(Math.sin(angle));
    const back=-f.d/2+165;
    return [-1,0,1].every(sign=>{
      const along=sign*(f.w/2-60);
      return supported(f.cx+c*along-sn*back,f.cy+sn*along+c*back,true);
    });
  }
  function candidate(s,r){
    const supported=D.wallMounts(s),blocks=D.clearances(s,r).concat(D.approaches(s));
    const clearance=s.furniture.filter(f=>inside(r,f)&&!D.canCover(f)&&
      ['fridge','ovencol','dishwasher','washer','dryer','counter'].includes(f.type)&&f.rot%90===0).map(f=>frontArea(f));
    const openings=s.geometry.openings?.slides||[];
    const fixtures=s.furniture.filter(f=>D.canCover(f)&&!['rug','baycushion'].includes(f.type)).map(D.rect);
    return f=>{
      if(!backed(supported,f))return false;
      const b=D.rect(f);
      if(fixtures.some(box=>D.overlap(b,box,55))||clearance.some(box=>D.overlap(b,box,10)))return false;
      if(openings.some(o=>D.overlap(b,o.rect,500)))return false;
      if(D.canCover(f))return true;
      const clear=frontArea(f);
      return D.fits(r,clear)&&!blocks.some(box=>D.overlap(clear,box,20));
    };
  }

  // 只在现有直台的空段提出嵌入意向。柜体不自动拆改，不占水槽和灶具位置。
  function underWorktop(s,r,f,q){
    if(f.type!=='dishwasher'||q.noFurniture||q.protect?.includes('counter'))return null;
    const supported=D.wallMounts(s);
    const counters=s.furniture.filter(a=>a.type==='counter'&&inside(r,a)&&a.w>=f.w+40&&a.d>=f.d&&
      !a.locked&&!a.spec&&(!a.status||a.status==='待选购')&&!Object.hasOwn(s.design.prices,'item-'+a.id)&&a.rot%90===0);
    const sinks=s.furniture.filter(a=>a.type==='ksink'&&inside(r,a));
    const doors=D.clearances({...s,furniture:[]}).concat(D.approaches(s));
    const slides=s.geometry.openings?.slides||[];
    const candidates=[];
    for(const host of counters){
      const a=host.rot*Math.PI/180,c=Math.round(Math.cos(a)),sn=Math.round(Math.sin(a));
      const obstacles=doors.concat(s.furniture.filter(b=>b!==host&&!D.canCover(b)).map(D.rect));
      const range=(host.w-f.w)/2-20,off=(host.d-f.d)/2;
      const steps=Math.max(1,Math.min(200,Math.ceil(2*range/25)));
      for(let i=0;i<=steps;i++){
        const pos=-range+2*range*i/steps;
        const item={...f,counterId:host.id,rot:host.rot,
          cx:Math.round(host.cx+c*pos-sn*off),cy:Math.round(host.cy+sn*pos+c*off)};
        if(!D.underCounter(item,host)||!backed(supported,item))continue;
        const b=D.rect(item),front=frontArea(item);
        if(!D.fits(r,front)||!D.fits(r,[b[0]+2,b[1]+2,b[2]-2,b[3]-2]))continue;
        if(obstacles.some(box=>D.overlap(b,box,35)||D.overlap(front,box,25)))continue;
        if(slides.some(o=>D.overlap(b,o.rect,500)))continue;
        const dist=Math.min(5000,...sinks.map(m=>Math.hypot(m.cx-item.cx,m.cy-item.cy)));
        candidates.push({item,dist});
      }
    }
    return candidates.sort((a,b)=>a.dist-b.dist)[0]?.item;
  }
  function requirements(f){
    if(f.counterId)return '台下安装需核对柜体净高、门板、给排水和检修空间，改柜费用待询价。';
    if(laundry.has(f.type))return '核对进排水、通风散热和开门尺寸，未假设可叠放。';
    if(f.type==='dishwasher')return '请核对给排水、开门、台面和检修尺寸。';
    if(f.type==='ovencol')return '蒸烤箱按高柜试排，需核对机型、柜体散热、开门和安装费用。';
    return '设备按参考尺寸试排，需核对实际机型、安装净空和检修条件。';
  }
  function reserve(s,r,type){
    return s.design.points.find(p=>p.kind==='appliance'&&!p.itemId&&p.reserveType===type&&
      WallWorkbench.containsPoint(r.poly,p.x,p.y));
  }
  function attach(s,r,f){
    const p=reserve(s,r,f.type);
    if(!p)return null;
    delete p.reserveType;
    Object.assign(p,{itemId:f.id,anchorX:f.cx,anchorY:f.cy,anchorRot:f.rot});
    if(p.note===f.name+' · 预留')p.note=f.name;
    return p;
  }
  function propose(s,r,q,f,place,pick){
    const d=s.design,name=D.roomName(s,r),notes=[],warnings=[],highlights=[];
    const {reserve:powerOnly,watts,word}=q.device;
    const existing=s.furniture.filter(m=>m.type===f.type&&inside(r,m));
    const another=!powerOnly&&/(?:再|额外|另)(?:买|加|添|放|装|增加|放置)?(?:一|1)台|第二台/.test(q.text);
    let item=another?null:existing.find(m=>m.id===q.picked?.id)||existing[0];
    if(q.device.updatePower){
      if(watts==null)return {ask:'请给出'+word+'的铭牌功率及单位，例如“'+word+'功率改为 1800 W”。'};
      if(!item&&!reserve(s,r,f.type))return {ask:name+'还没有'+word+'或关联电源，未修改费用。',
        prompts:[name+'只预留'+word+'电源 '+watts+' W']};
    }
    if(!another&&existing.length>1&&!existing.some(m=>m.id===q.picked?.id))return {ask:name+'有多台'+word+'，请选择具体设备。',items:existing.map(m=>m.id)};
    if(!item&&!powerOnly){
      if(q.excludeFurniture)return {ask:'已保留原有布置。可以只预留设备电源。'};
      item=underWorktop(s,r,f,q);
      if(item)s.furniture.push(item);
      else item=place(f,candidate(s,r));
      if(!item){
        const why=name+'的'+word+'待定位。未找到能靠实墙并留出操作空间的机位，未计设备费。';
        const offer=!q.noElectric&&!reserve(s,r,f.type);
        return {ask:why,prompts:offer?[name+'只预留'+word+'电源'+(watts?' '+watts+' W':'')]:[]};
      }
      notes.push(name+' · '+item.name+' '+item.w+' × '+item.d+' mm'+(item.counterId?'，试放在橱柜台面下':''));
      highlights.push(item.id);
      warnings.push(requirements(item));
    }else if(item)notes.push(name+'已有'+item.name+'，沿用现有机位与设备报价');
    if(q.noElectric)notes.push('保留原有用电需求，未增加点位');
    else {
      let p=item?d.points.find(pt=>pt.kind==='appliance'&&pt.itemId===item.id):reserve(s,r,f.type);
      if(!p&&item){
        p=attach(s,r,item);
        if(p){
          notes.push('沿用 '+p.code+' 预留电源，关联到'+item.name+'，保留原单价');
          highlights.push(p.id);
          warnings.push('预留电源保留原位置，需按机位重新确认。');
        }
      }
      if(!p){
        const pos=pick(s,r,'appliance',item);
        if(pos){
          const link=item?{itemId:item.id,anchorX:item.cx,anchorY:item.cy,anchorRot:item.rot,note:item.name}:
            {reserveType:f.type,note:f.name+' · 预留'};
          p=D.point(s,'appliance',pos.x,pos.y,{group:name+' · '+D.kinds.appliance.group,...link});
          d.points.push(p);highlights.push(p.id);
          notes.push(name+' · '+p.code+' '+f.name+'电源'+(item?'，已关联机位':'，仅预留，不计设备费'));
        }else if(!item)return {ask:name+'没有找到适合图面标注的墙段。请在电路图中手动核对位置，未计价。'};
        else warnings.unshift(name+' · '+f.name+'电源待定位，未计入点位费用。');
      }
      if(p&&watts&&watts!==p.watts){
        p.watts=watts;
        if(!highlights.includes(p.id))highlights.push(p.id);
        notes.push(p.code+' 按输入记录 '+watts+' W，请对照设备铭牌核实');
      }
      if(p)warnings.push('电源仅标注需求，实际供电条件、位置和分组需请电气专业人员复核。');
    }
    if(!highlights.length)return {ask:name+'已有'+word+(q.noElectric?'机位':'电源需求')+'，没有重复添加或计费。'};
    const focus=item?{kind:'furn',id:item.id}:{kind:'room',id:r.id};
    const title=name+' · '+(powerOnly&&!item?'预留'+word+'电源':existing.includes(item)?'核对'+word+'电源':f.name);
    return {title,notes,warnings,highlights,layer:powerOnly||existing.includes(item)?'electric':'layout',focus};
  }
  // 两张方案的新增设备 ID 各自生成。只比较同一房间内唯一对应的机位。
  function distinguish(options){
    if(options.length!==2)return;
    const pair=options.map(o=>o.state.furniture.filter(f=>o.highlights.includes(f.id)&&D.appliances.has(f.type)));
    for(const f of pair[0]){
      const room=D.roomAt(options[0].state,f.cx,f.cy);
      if(!room)continue;
      const same=m=>m.type===f.type&&inside(room,m);
      const [g]=pair[1].filter(same);
      if(!g||!pair.every(list=>list.filter(same).length===1))continue;
      if(g.cx===f.cx&&g.cy===f.cy&&g.rot===f.rot)continue;
      const name=f.type==='ovencol'?'蒸烤箱':f.name;
      const side=m=>['上','右','下','左'][((m.rot%360)+360)%360/90]+'侧墙';
      const where=m=>{
        if(side(f)!==side(g))return side(m);
        const horizontal=m.rot%180===0;
        const prior=horizontal?m.cx:m.cy;
        const other=m===f?g:f;
        return side(m)+(horizontal?(prior<other.cx?'偏左':'偏右'):(prior<other.cy?'偏上':'偏下'));
      };
      const sinks=options.map(o=>o.state.furniture.filter(m=>m.type==='ksink'&&inside(room,m)));
      const useSink=f.type==='dishwasher'&&sinks.every(items=>items.length===1)&&sinks[0][0].id===sinks[1][0].id;
      for(const [i,item] of [f,g].entries()){
        const o=options[i],sink=useSink?sinks[i][0]:null;
        const distance=sink?(Math.hypot(item.cx-sink.cx,item.cy-sink.cy)/1000).toFixed(2):null;
        o.placement={name,side:where(item),sinkId:sink?.id,distance};
        o.title=name+'靠'+where(item);
        o.focus={kind:'furn',id:item.id};
        if(distance)o.notes.unshift(name+'与水槽的图上中心距约 '+distance+' m');
      }
      return;
    }
  }
  // 只改已有点位的会审数据。整组先核对再复制，不增加设备或改动已有报价。
  function pointData(s,q){
    const {codes,lookup,lamp,values,error}=q.pointData;
    const info=(ask,target)=>({ask,readOnly:true,target});
    if(error)return info(error);
    const byCode=new Map(s.design.points.map(p=>[p.code,p]));
    const missing=[...codes,...(lamp?[lamp]:[])].filter(code=>!byCode.has(code));
    if(missing.length)return info('图上找不到 '+missing.join('、')+'。请核对点号，本次没有改动。');
    const points=codes.map(code=>byCode.get(code)),p=points[0];
    const focus={kind:'point',id:p.id},target={...focus,layer:'electric'};
    if(points.length>1)focus.ids=points.map(pt=>pt.id);
    const fields={height:['距地',' mm'],watts:['功率',' W']};
    const display=(key,n)=>n==null?'待核':n+fields[key][1];
    const label=pt=>pt.code+' · '+D.roomName(s,D.roomAt(s,pt.x,pt.y))+' · '+D.kinds[pt.kind].name;
    if(lookup){
      const item=s.furniture.find(f=>f.id===p.itemId);
      const controlled=s.design.points.find(pt=>pt.id===p.controls&&pt.kind==='light');
      const switches=s.design.points.filter(pt=>pt.kind==='switch'&&pt.controls===p.id);
      const details=[label(p),p.group,item?'关联'+item.name+(D.linkChanged(s,p)?'，位置已变化':''):p.itemId?'关联物件已移除':'',
        p.kind==='switch'?'控制灯位 '+(controlled?.code||'待定'):'',
        p.kind==='light'?'关联开关 '+(switches.map(pt=>pt.code).join('、')||'待定'):'',
        '距地 '+display('height',p.height)+' · 功率 '+display('watts',p.watts),p.note!==item?.name?p.note:''];
      return info(details.filter(Boolean).join('\n'),target);
    }
    if(!D.isMeasured(s)||s.design.review||s.design.dirty)return info('请先核对比例与房间边界，原点位数据已保留。');
    if(lamp&&p.kind!=='switch')return info('请分别指定开关和灯位编号。其他点位不记录开关控制。');
    if(lamp&&byCode.get(lamp).kind!=='light')return info(lamp+' 并非灯位，请核对编号。');
    const state=D.clone(s),notes=[],highlights=[];
    const map=new Map(state.design.points.map(pt=>[pt.id,pt]));
    for(const pt of points){
      const copy=map.get(pt.id),changes=[];
      if(lamp){
        const light=byCode.get(lamp);
        if(copy.controls===light.id)return info(pt.code+' 已关联 '+lamp+'，保留现有控制意向。',target);
        const previous=map.get(copy.controls);
        changes.push('控制灯位 '+(previous?.code||'待定')+' → '+lamp);
        copy.controls=light.id;highlights.push(light.id);focus.link=light.id;
      }
      for(const [key,value] of Object.entries(values||{})){
        if((copy[key]??null)===value)continue;
        changes.push(fields[key][0]+' '+display(key,copy[key])+' → '+display(key,value));
        copy[key]=value;
      }
      if(changes.length){notes.push(label(pt)+'　'+changes.join('，'));highlights.push(pt.id);}
    }
    if(!notes.length)return info(codes.join('、')+' 已是这些数值，点位和费用未变。',target);
    const title=(codes.length===1?p.code:notes.length+' 处点位')+' · '+(lamp?'控制意向':'会审数据');
    notes.push('按输入记录，保留点号、位置、设备与费用。');
    const warnings=['请核对现场尺寸、设备铭牌和控制意向。由电气专业人员复核并出图。'];
    if(lamp){
      const previous=D.controls(state).unassigned.find(pt=>pt.id===p.controls);
      if(previous)warnings.unshift(previous.code+' 将不再关联任何开关，请同时确认其控制方式。');
      const light=byCode.get(lamp);
      if(D.roomAt(s,p.x,p.y)?.id!==D.roomAt(s,light.x,light.y)?.id)
        warnings.unshift(p.code+' 和 '+lamp+' 不在同一空间，请确认是否需要跨空间控制。');
    }
    const price=D.budget(state).total;
    return {options:[{state,title,notes,warnings,layer:'electric',highlights,price,focus}],original:price,goal:title,request:q.text};
  }
  return {propose,attach,distinguish,pointData};
})();
