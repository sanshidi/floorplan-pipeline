/* 将一段生活需求分成可验证的操作。原句和用户锁定的范围优先。 */
const Brief=(()=>{
  const D=Design;
  const special=['office','dualOffice','reading','family','storage','accessible','sleep','dining','add','finish'];
  const restricted=['powerQuery','pointData','capacity','safety','estimate','check','deliver','undo','redo','remove','rotate','move','lock','unlock','locked','reuse','quote','preserve','relink'];
  const whole=/全屋|整屋|整套|一整套|一套完整|全套|从头|帮我装修|一体化|整体方案|装修方案|自动设计|从零|一站式/;
  const full=/全屋(设计|方案|布置)|整套|完整(的)?(方案|设计)|装修方案|全套|整体(设计|方案)|自动设计|一站式/;
  function split(s,q){
    if(q.counter||restricted.includes(q.intent)||q.unknownRoom||q.ambiguous?.length)return null;
    const t=q.command??q.text,clauses=t.split(/[。!?！？\n，,；;]|另外|同时|然后|(?:和|以及|、)(?=厨房|餐厅|客厅|主卧|次卧|洗衣阳台|休闲阳台|卫生间|书房)/).map(x=>x.trim()).filter(Boolean);
    const local=[];
    const localTrial=/试排/.test(t)&&special.includes(q.intent)&&!whole.test(t)&&!full.test(t);
    let home=(!localTrial&&q.tasks.includes('layout'))||full.test(t)||/^(帮我)?(装修|设计一下|设计新家)$/.test(t);
    const focusedPower=D.kinds[q.intent]||q.intent==='electrical';
    const powerOnly=focusedPower&&!special.some(id=>q.tasks.includes(id))&&!/硬装|软装|平面|布置方案|全案|装修方案|家具布置/.test(t);
    const family=!powerOnly&&!!q.people&&!!(q.target||q.theme||special.includes(q.intent));
    if(family||(!s.furniture.length&&q.theme&&!q.room&&!/只[看换改做]/.test(t)))home=true;
    if(powerOnly)home=false;
    const electricity=q.tasks.includes('electrical')&&!q.noElectric;
    const focus=q.selection||(q.picked?{kind:'furn',id:q.picked.id}:q.room?{kind:'room',id:q.room.id}:null);
    const keepFinish=q.noFinish||/仅软装|只改软装/.test(t);
    const keepColors=q.noFurniture||/只改硬装|仅硬装/.test(t);
    const softOnly=/软装/.test(t)&&!keepColors&&(!/硬装/.test(t)||keepFinish);
    const hardOnly=/硬装/.test(t)&&!keepFinish&&(!/软装/.test(t)||keepColors);
    let scope=null;
    for(const clause of clauses){
      const part=Intent.parse(s,clause,home&&!Intent.findRoom(s,clause)?null:focus);
      if(part.countError)return {ask:part.countError,readOnly:true};
      if(part.unknownRoom)return {ask:'还没有确认“'+clause+'”对应的房间。请先在图上核对空间名称。'};
      if(part.ambiguous?.length)return {ask:'“'+clause+'”对应多个空间，请先选择。',ambiguous:part.ambiguous};
      if(part.intent==='electrical'&&part.room&&!home)scope=part.room;
      if(!special.includes(part.intent)&&!D.kinds[part.intent])continue;
      if(q.noDining&&part.intent==='dining')continue;
      if(q.excludeFurniture&&special.includes(part.intent)&&part.intent!=='finish')continue;
      if(part.intent==='accessible'&&/老人|长辈/.test(clause)&&!/适老|通行|动线|无障碍/.test(clause))continue;
      if(D.kinds[part.intent]&&(q.noElectric||(!part.room&&!part.global&&!focus)))continue;
      if(part.intent==='finish'&&keepFinish)continue;
      const a={...part,people:'',target:0,theme:null,noElectric:q.noElectric||electricity||home,
        noFurniture:q.noFurniture,protect:q.protect,cabinet:q.cabinet};
      const list=a.device?a.devices.map(device=>{
        const intent=device.reserve?'appliance':'add';
        const room=Intent.findRoom(s,clause)||q.selection?a.room:Intent.deviceRoom(s,device.type)||a.room;
        return {...a,intent,device,itemType:device.type,room,noElectric:q.noElectric};
      }):[a];
      for(const task of list){
        const existing=local.find(p=>p.room?.id===task.room?.id&&
          (task.device?p.device?.type===task.itemType:p.intent===task.intent&&p.itemType===task.itemType));
        if(!existing)local.push(task);
        else if(existing.device?.reserve&&!task.device.reserve)Object.assign(existing,task);
      }
    }
    if(!home&&local.length===0&&!(softOnly||hardOnly||q.intent==='style'&&!q.theme||q.theme&&(keepFinish||keepColors)))return null;
    if(!home&&local.length<=1&&!electricity&&!q.theme&&!softOnly&&!hardOnly&&q.intent!=='style')return null;
    if(!home&&q.intent==='finish'&&local.length===1&&!softOnly&&!hardOnly)return null;
    if(!home&&D.kinds[q.intent]&&local.length<=1)return null;
    const multi=local.length>1||home||(electricity&&local.length);
    if(!multi&&!keepColors&&!keepFinish&&!hardOnly&&!softOnly&&!(q.intent==='style'&&!q.theme))return null;
    const global=whole.test(t)||family||local.length>1;
    const common={...q,picked:null,pt:null,room:global?null:q.room,global,people:'',target:0,theme:null,
      floor:null,ceiling:null,wall:null,noElectric:true,noFurniture:q.noFurniture,protect:q.protect};
    const tasks=[];
    const firstLayout=home&&!softOnly&&!hardOnly&&!q.noFurniture;
    // 有明确人数时先完成用户指定的活动，再用剩余空间补餐位。绝不为此移走原有物件。
    const people=q.people?D.household(q.people).count:D.living(s).count;
    const rooms=D.usable(s);
    const lounge=firstLayout&&!s.furniture.length&&!common.room&&people>=3&&!q.noDining&&
      !q.tasks.includes('dining')&&!rooms.some(r=>/^餐厅/.test(D.roomName(s,r)))&&
      rooms.find(r=>/客厅|起居/.test(D.roomName(s,r)));
    if(firstLayout)tasks.push({...common,intent:'layout',skipTheme:true,waitForDining:!!lounge});
    tasks.push(...local);
    if(lounge)tasks.push({...common,intent:'dining',global:false,room:lounge,autoDining:true,seats:4});
    if(!keepFinish||!keepColors){
      if(q.theme||home||softOnly||hardOnly||q.intent==='style'){
        tasks.push({...common,intent:'style',theme:q.theme,autoTheme:!q.theme,noFinish:keepFinish||softOnly,
          noFurniture:keepColors||hardOnly||q.noFurniture});
      }
    }
    if(!q.noElectric&&((home&&!hardOnly&&!softOnly)||electricity)){
      tasks.push({...common,intent:'electrical',room:home?common.room:scope,noElectric:false});
    }
    return tasks.length?{tasks,home}:null;
  }

  function compose(s,q,plan){
    // 用户明确说按原需求设计时，从当前项目重新试排。存档中的操作命令不得作为方案重放。
    if(q.reuseBrief){
      const saved=Intent.parse(s,s.design.brief);
      if(restricted.includes(saved.intent)||saved.unknownRoom||saved.ambiguous?.length)
        return {ask:'原要求中含有具体操作或尚未确认的空间，请先核对项目需求。',readOnly:true};
      q={...saved,tasks:[...new Set([...saved.tasks,'layout'])],theme:saved.theme||s.design.style||null,
        target:s.design.target||saved.target,people:s.design.residents||saved.people,
        noElectric:q.noElectric||saved.noElectric,noFurniture:q.noFurniture||saved.noFurniture,noFinish:q.noFinish||saved.noFinish};
    }
    const steps=split(s,q);
    if(!steps||steps.ask)return steps;
    const original=D.budget(s).total;
    const variants=[0,1].map(variant=>{
      let active=D.clone(s);
      const notes=[],warnings=[],prompts=[],reused=[],ids=new Set();
      let layer='layout',focus=null,changed=false,layoutName='';
      if(q.target)active.design.target=q.target;
      if(q.people)active.design.residents=q.people;
      if(q.target||q.people)notes.push([q.people,q.target?'目标 '+D.money(q.target):''].filter(Boolean).join(' · '));
      for(const goal of steps.tasks){
        const request={...goal,inBundle:true};
        if(goal.autoTheme)request.theme=variant?'walnut':'oak';
        if(request.room&&!active.geometry.rooms.some(r=>r.id===request.room.id))continue;
        const part=plan(D.clone(active),request,variant);
        if(part.ask){
          if(request.autoDining)continue;
          if(part.reused){reused.push(part.ask);continue;}
          if(part.items||part.ambiguous)return part;
          if(part.prompts?.length)warnings.unshift(part.ask);
          else if(!/已在当前方案|已有基础点位/.test(part.ask))warnings.push(part.ask);
          if(part.prompts)prompts.push(...part.prompts);
          continue;
        }
        changed=true;active=part.state;
        if(request.intent==='style'&&request.theme)notes.push('风格 · '+D.themes[request.theme].name);
        notes.push(...part.notes);warnings.push(...part.warnings.filter(v=>!v.startsWith('已列费用仍超')));
        for(const id of part.highlights)ids.add(id);
        if(special.includes(request.intent)&&!request.autoDining&&part.focus)focus=part.focus;
        if(request.intent==='dualOffice'&&part.title.includes('电视柜'))layoutName=part.title;
        if(!steps.home&&steps.tasks.length===1)layer=request.noFinish?'soft':request.noFurniture&&request.intent==='style'?'hard':part.layer;
      }
      if(!changed){
        const profile=[];
        if(active.design.residents!==s.design.residents)profile.push('常住成员改为'+active.design.residents);
        if(active.design.target!==s.design.target)profile.push('预算改为 '+D.money(active.design.target));
        if(!profile.length)return {ask:[...reused,...warnings].join('\n')||'当前方案已包含这些设置，可以继续提出具体调整。',readOnly:!!reused.length,prompts};
        layoutName='更新居住需求';
        notes.unshift(profile.join('，')+'。图上的布置和点位未变。');
      }
      notes.unshift(...reused);
      if(q.noElectric)notes.push('保留原有用电点位');
      if(q.noFurniture)notes.push('保留原有家具与配色');
      if(q.noFinish)notes.push('保留原有地墙顶选材');
      const b=D.budget(active);
      if(b.remaining<0)warnings.push('已列项目仍超目标 '+D.money(-b.remaining)+'，人工等未列费用还需单独核对。');
      if(steps.home&&!active.geometry.openings?.doors?.length)warnings.push('未标出门洞，布局尚未校验开门与入户动线。');
      if(steps.home||q.people||q.tasks.includes('dualOffice')||q.theme&&!q.room||priceClause(q.command??q.text))
        active.design.brief=remember(s.design.brief,q,steps.home);
      active.design.lastGoal=q.text.slice(0,280);
      const style=active.design.style&&D.themes[active.design.style]?.name;
      const main=steps.tasks.find(p=>special.includes(p.intent)&&!p.autoDining);
      const devices=steps.tasks.filter(t=>t.device&&['add','appliance'].includes(t.intent));
      const equipmentTitle=!steps.home&&devices.length&&devices.length===steps.tasks.length?
        (devices.every(t=>t.device.reserve)?'设备电源预留':'设备与用电需求'):'';
      const title=layoutName||equipmentTitle||(style?style+' · ':'')+(main?main.device?main.device.word+'与整屋搭配':Intent.names[main.intent]:steps.home?active.furniture.length>s.furniture.length?variant?'紧凑布局':'舒适布局':'整屋搭配':'搭配建议');
      if(equipmentTitle&&devices.every(t=>t.device.reserve))layer='electric';
      return {state:active,title,prompts,notes:[...new Set(notes)],warnings:[...new Set(warnings)],highlights:[...ids],focus,layer,price:b.total};
    });
    const options=variants.filter(v=>v.state);
    if(!options.length)return {readOnly:variants[0]?.readOnly,items:variants[0]?.items,ambiguous:variants[0]?.ambiguous,prompts:variants[0]?.prompts,ask:variants[0]?.ask||'这些要求还不能同时满足，请先指定最重要的空间。'};
    distinct(options);
    if(steps.tasks.every(t=>t.device))Equipment.distinguish(options);
    return {original,options,goal:steps.home?'整屋设计':'组合调整',request:q.text};
  }
  // 排除候选各自生成的随机 ID，只比较实际选材、尺寸、位置与用电需求。
  function distinct(options){
    const key=({state:s})=>JSON.stringify([s.rooms,s.design.style,s.furniture.map(f=>[f.type,f.cx,f.cy,f.w,f.d,f.color,f.rot]),
      s.design.points.map(p=>[p.kind,p.x,p.y,p.watts,p.reserveType])]);
    if(options.length===2&&key(options[0])===key(options[1]))options.pop();
  }
  // 图纸待核对时，分几次说出的要求在同一份草稿内累积。修改不直接应用到原图。
  function collect(previous='',input=''){
    const text=input.trim().replace(/^[，,。；;\s]+|[，,。；;\s]+$/g,'');
    if(!text||Intent.progress(text)||/^(?:好的|确认|没问题)[?？!！]*$/.test(text))return previous;
    if(!previous)return text;
    const clean=t=>t.replace(/\s+/g,'');
    if(clean(previous)===clean(text)||previous.split(/[，,。；;\n]/).some(c=>clean(c)===clean(text)))return previous;
    return previous.replace(/[，,。；;\s]+$/,'')+'，'+text;
  }
  const {priceClause,familyClause}=Intent;
  const styleClause=t=>/^(?:请|帮我|我|更|想要|喜欢|全屋|整屋|风格|改成|改为|换成|换为|要|用|选|偏爱|偏好|还是|保留){0,6}(?:自然原木|浅橡木|原木|现代简约|现代极简|现代|极简|中古胡桃|胡桃木?|中古|柔和奶油|奶油|日式|北欧|法式|深木|灰色?)(?:风格|风|色)?$/.test(t.replace(/\s/g,''));
  const clauses=text=>text.split(/[，,。；;\n]/).map(t=>t.trim()).filter(Boolean);
  // 专门的表单字段优先于旧摘要。若只编辑了摘要，用其中明确的新值更新表单字段。
  function editProfile(s,data){
    const d=s.design,parts=clauses(data.brief),q=Intent.parse(s,data.brief);
    let target=+data.target,residents=data.residents.trim();
    const money=target!==d.target,people=residents!==d.residents;
    if(data.brief.trim()!==d.brief){
      if(!money&&q.target&&parts.some(priceClause))target=q.target;
      if(!people&&q.people&&parts.some(familyClause))residents=q.people;
    }
    if(!money&&!people)return {target,residents,brief:data.brief.trim()};
    const kept=parts.filter(t=>!(money&&priceClause(t))&&!(people&&familyClause(t)));
    if(people&&residents&&!kept.includes(residents))kept.unshift(/^(?:\d{1,2}|[一二三四五六七八九十两])人$/.test(residents)?'常住'+residents:residents);
    if(money&&target)kept.push('预算'+target+'元');
    return {target,residents,brief:kept.join('，')};
  }
  // 追加生活要求时去掉已被明确更正的独立人数、风格或总价句，保留房间、品类与其他限制。
  function remember(previous,q,home=false){
    const text=q.text.trim();
    if(text===previous||!previous||home&&q.tasks.includes('layout'))return text.slice(0,600);
    const profile=clauses(text);
    const replace=[priceClause,familyClause,styleClause].filter(test=>profile.some(test));
    const kept=clauses(previous).filter(v=>!replace.some(test=>test(v)));
    for(const v of profile)if(!kept.includes(v))kept.push(v);
    const merged=kept.join('，');
    return merged.length<=600?merged:previous;
  }

  // 只把可编辑的生活要求带到新图。选区、坐标、物件、点号、报价和现场记录留在原项目。
  function forDrawing(s,preview,extra='',reset=false){
    if(!s?.isSample||reset)return collect('',extra);
    const d=s.design;
    let source=preview;
    while(source?.parent)source=source.parent;
    const original=source?.request||'';
    let wish=collect('',d.brief);
    if(original&&original!==wish){
      const q=Intent.parse(s,original);
      if(!restricted.includes(q.intent)&&q.intent!=='ask'&&!source.selection){
        for(const clause of original.split(/[，,。；;\n]/)){
          if(priceClause(clause)&&d.target)continue;
          if(familyClause(clause)&&d.residents||styleClause(clause)&&d.style)continue;
          wish=collect(wish,clause);
        }
      }
    }
    const q=Intent.parse(s,wish);
    if(d.residents&&!wish.includes(d.residents))wish=collect(wish,d.residents);
    if(d.style&&!q.theme&&D.themes[d.style])wish=collect(wish,D.themes[d.style].name);
    // 只替换独立的总预算句。带品类、房名或限定条件的报价原样保留。
    const overriding=extra.split(/[，,。；;\n]/).some(priceClause);
    if(overriding||d.target&&d.target!==q.target){
      wish=wish.split(/[，,。；;\n]/).filter(v=>!priceClause(v)).join('，');
      if(!overriding)wish=collect(wish,'预算'+d.target+'元');
    }
    if(clauses(extra).some(familyClause))wish=clauses(wish).filter(v=>!familyClause(v)).join('，');
    if(clauses(extra).some(styleClause))wish=clauses(wish).filter(v=>!styleClause(v)).join('，');
    return collect(wish,extra);
  }
  function limitRows(s,limits=[],cost=D.budget(s)){
    const money=n=>'¥'+n.toLocaleString('zh-CN',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2});
    const budgets=new Map();
    const items=new Map(s.furniture.map(item=>['item-'+item.id,item.type]));
    return limits.map(({label,type,group,roomId,unknown,cap},i)=>{
      const base={id:'limit'+i,label:label+'限价 '+money(cap),targets:[{label:'费用明细',layer:'budget'}]};
      if(unknown)return {...base,attention:true,value:'需确认具体空间',note:'无法确定对应的房间，请先核对房间名称。'};
      if(roomId&&!budgets.has(roomId))budgets.set(roomId,D.roomBudget(s,roomId));
      const source=roomId?budgets.get(roomId):cost;
      const lines=source.lines.filter(row=>type?items.get(row.id)===type:!group||row.group===group);
      if(!lines.length)return {...base,attention:true,value:'暂无对应费用',note:'本版未列出对应项目，未改动报价。'};
      const value=type?Math.max(...lines.map(row=>row.cost)):D.amount(lines.reduce((n,row)=>n+row.cost,0));
      const delta=D.amount(value-cap);
      const basis=type?lines.length>1?lines.length+' 件中最高单价 ':'单件 ':'已列合计 ';
      const note=delta>0?'超出 '+money(delta)+'，请核对规格和报价。':'已列金额在限价内，实际采购前仍需询价。';
      return {...base,attention:delta>0,value:basis+money(value),note};
    });
  }

  // 同一套工位判定用于新提案和需求核对，重复提交需求时复用已经满足条件的书桌。
  function workstation(s,goal){
    const location=f=>D.roomAt(s,f.cx,f.cy);
    const desks=s.furniture.filter(f=>f.type==='desk'&&location(f)&&(!goal||location(f).id===goal.id));
    const chairs=f=>s.furniture.filter(c=>['chair','officechair'].includes(c.type)&&
      D.overlap(D.rect(f),D.rect(c),500)&&location(c)?.id===location(f).id).length;
    const desk=desks.find(f=>f.w>=1700&&chairs(f)>=2)||desks.sort((a,b)=>b.w-a.w)[0];
    const count=desk?chairs(desk):0;
    const fits=!!desk&&desk.w>=1700&&count>=2;
    return {desk,count,fits};
  }
  // 只计采购表里真实存在的物件，软装补录费、地墙顶和需求点位均不算作家具。
  function purchase(s,b=D.budget(s),group='',filter=''){
    const items=b.lines.filter(l=>l.id.startsWith('item-')&&(!group||l.group===group));
    const pending=items.filter(l=>l.status==='待选购');
    const reused=items.filter(l=>l.status==='利旧');
    const ordered=items.length-pending.length-reused.length;
    const total=list=>D.amount(list.reduce((sum,l)=>sum+l.cost,0));
    const cost=total(items),kept=total(reused),unpriced=items.filter(D.needsQuote);
    const amount=n=>'¥'+n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
    const category=group==='hard'?'固定厨卫':D.groups[group]||'家具与设备';
    const label=[group||!filter?category:'',filter].filter(Boolean).join(' · ');
    const visible=filter==='待核价'?unpriced:filter?items.filter(l=>l.status===filter):items;
    const value=items.length+' 件 · '+amount(cost);
    const visibleValue=visible===items?value:visible.length+' 件 · '+amount(total(visible));
    const top=[...pending].sort((a,b)=>b.cost-a.cost)[0];
    const note=['待选购 '+pending.length+' 件',reused.length?'利旧 '+reused.length+' 件，列入 '+amount(kept):'',
      ordered?'其他状态 '+ordered+' 件':''].filter(Boolean).join('，')+'。'+
      (unpriced.length?unpriced.length+' 件未标为利旧的物件单价为零，请先核对'+unpriced[0].room+'的'+unpriced[0].name+'。':
        top?'可先核对'+top.room+'的'+top.name+'，已列 '+amount(top.cost)+'。':'')+
      (reused.length&&kept?'利旧费用仍在估算内，请核实实际报价。':'搬运和安装另核。');
    return {items,pending,reused,unpriced,top,cost,kept,value,note,category,label,visible,visibleValue};
  }
  // 根据当前图纸提供能复核的事实。方位、价格与数量始终取自这一版，不沿用生成时的判断。
  function review(s){
    const {design:d}=s,rows=[],home=D.living(s),cost=D.budget(s);
    const add=(id,label,value,note,attention=false,targets=[])=>rows.push({id,label,value,note,attention,targets});
    const location=f=>D.roomAt(s,f.cx,f.cy);
    const roomName=f=>D.roomName(s,location(f));
    const target=(f,layer='layout',label=roomName(f))=>({id:f.id,kind:'furn',label,layer});
    const dimensions=f=>Math.round(f.w)+' × '+Math.round(f.d)+' mm';
    const money=n=>'¥'+n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
    const measured=cost.ready&&!d.review;
    const text=d.brief||d.lastGoal||'';
    if(!measured)add('source','底图','空间或比例待确认','先确认一条已知长度和各个房间的边界，再核对摆放及费用。',true);
    if(home.count){
      const beds=home.beds.map(f=>roomName(f)+' '+Math.round(f.w)+' mm');
      add('sleep',home.count+' 人常住','约 '+home.places+' 个床位'+(home.missing?'，还差 '+home.missing+' 个':''),
        (beds.length?beds.join('、')+'。':'')+'床宽满 1.5 m 按双人计，分房和同住安排待确认。',!!home.missing,
        home.beds.map(f=>target(f,'layout',roomName(f)+' · '+Math.round(f.w/10)+' cm')));
      const tables=home.tables.filter(location);
      add('dining','一起吃饭',home.seats+' 把餐椅'+(home.seats<home.count?'，需确认':''),
        (tables.map(f=>roomName(f)+' '+dimensions(f)).join('、')||'未找到餐桌')+'。统计同室餐桌旁的普通椅子，拉椅和过道需复尺。',
        home.seats<home.count,tables.map(f=>target(f,'layout',roomName(f)+'餐桌')));
    }
    const clauses=text.split(/[。！？\n，,；;]|另外|同时|然后/).map(t=>t.trim()).filter(Boolean);
    const office=clauses.filter(t=>/办公|电脑|工位|书桌|工作|学习/.test(t))
      .map(t=>Intent.parse(s,t)).find(q=>q.tasks.includes('dualOffice'));
    if(office){
      const goal=office.room,scope=goal?D.roomName(s,goal):'全屋';
      const roomOK=!office.unknownRoom&&!office.ambiguous?.length;
      const {desk,count,fits}=workstation(s,goal);
      add('office',scope+'双人办公',!roomOK?'需确认空间':desk?dimensions(desk)+' · '+count+' 把椅子':'未找到书桌',
        desk?'每人桌宽约 '+Math.round(desk.w/2)+' mm。初筛按桌宽至少 1.7 m、桌旁有两把椅子计算。':'可在目标房间试排一张双人长桌。',
        !roomOK||!fits,desk?[target(desk,'layout',roomName(desk)+'书桌')]:[]);
      if(desk&&!Intent.parse(s,text).noElectric){
        const tied=d.points.filter(p=>p.itemId===desk.id&&['outlet','network'].includes(p.kind));
        const items=tied.filter(p=>!D.linkChanged(s,p));
        const outlets=items.filter(p=>p.kind==='outlet').length,net=items.length-outlets;
        const network=net===0?'未找到与书桌位置一致的网口。':
          net===1?'按双人共用一个网口初估，需核对设备接口。':'可分别接入两台设备，需核对接口和实际网络条件。';
        add('workPower','工位用电',outlets+' 个插座 · '+net+' 个网口',
          (items.length?'关联 '+items.map(p=>p.code).join('、')+'。':'')+
          (items.length<tied.length?'另有点位需跟随书桌重新定位。':'')+network,
          outlets<2||net<1||items.length<tied.length,[target(desk,'electric','查看关联点位')]);
      }
    }
    const theme=D.themes[d.style];
    if(theme){
      const rooms=D.usable(s).filter(r=>!D.isWet(D.roomName(s,r)));
      const walls=rooms.filter(r=>s.rooms[r.id]?.wall===theme.wall);
      add('finish','风格方向',theme.name,theme.label+'。'+(rooms.length?'干区 '+walls.length+' / '+rooms.length+' 个空间采用该墙面，需核对色差。':'请核对实际材料。'),
        false,[{layer:'hard',label:'查看地墙顶'}]);
    }
    const kitchens=D.kitchenNeeds(s);
    if(d.points.length||kitchens.some(k=>k.goal)||/电路|点位|用电/.test(text)&&!Intent.parse(s,text).noElectric){
      const {count:controls,missing:ungrouped,unassigned,crossed}=D.controls(s);
      const controlNote=[ungrouped?ungrouped+' 个开关没指定灯位':'',unassigned.length?unassigned.length+' 个灯位需确认控制方式':'',crossed.length?crossed.length+' 组跨空间控制需核对':''].filter(Boolean).join('，');
      const moved=d.points.filter(p=>D.linkChanged(s,p)).length;
      const missing=d.points.filter(p=>p.height==null).length;
      const kitchenNote=kitchens.map(k=>k.note).join('');
      const links=kitchens.filter(k=>k.attention).map(k=>({layer:'point-list',roomId:k.room.id,filter:'outlet',label:'核对'+k.name+'台面用电'}));
      add('electric','全屋用电',d.points.length+' 处点位 · '+controls+' 组开关控制',
        (moved?moved+' 处关联位置已变化。':'')+(missing?missing+' 处高度待定。':'')+(controlNote?controlNote+'。':'')+kitchenNote+'回路、负荷和安装条件需由电气专业人员复核。',
        !d.points.length||moved>0||missing>0||!!controlNote||!!links.length,[{layer:'electric',label:'查看电路需求'},{layer:'point-list',label:'按房间核对点位'},...links]);
    }
    const soft=purchase(s,cost,'soft');
    if(soft.items.length){
      const targets=[{layer:'soft',label:'查看软装布置'},{layer:'shopping',group:'soft',label:'打开采购清单'}];
      if(soft.top)targets.push({layer:'soft',kind:'furn',id:soft.top.id.slice(5),label:soft.top.room+soft.top.name});
      add('soft','软装物件',soft.value,soft.note,!!soft.unpriced.length,targets);
    }
    const {limits}=Intent.limitParts(s,text);
    if(limits.length)rows.push(...limitRows(s,limits,cost));
    const delta=cost.remaining,unpriced=cost.lines.filter(D.needsQuote);
    const quoteNote=unpriced.length?unpriced.length+' 件未标为利旧的物件单价为零，请查采购清单。':'';
    const quoteTarget=unpriced.length?[{layer:'shopping',filter:'待核价',label:'查看零元物件'}]:[];
    add('budget',d.target?'预算 '+D.money(d.target):'费用估算','已列 '+money(cost.total),
      (delta==null?'':(delta<0?'超出 ':'距上限还有 ')+money(Math.abs(delta))+'。')+quoteNote+'施工人工、拆改和运费等仍需单独询价。',
      delta<0||!!unpriced.length,[...quoteTarget,{layer:'budget',label:'费用明细'}]);
    return {text,rows};
  }
  return {split,compose,distinct,collect,remember,priceClause,editProfile,forDrawing,limitRows,workstation,purchase,review};
})();
