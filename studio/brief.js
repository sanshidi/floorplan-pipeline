/* 将一段生活需求分成可验证的操作。原句和用户锁定的范围优先。 */
const Brief=(()=>{
  const D=Design;
  const special=['office','dualOffice','reading','family','storage','accessible','sleep','dining','add','finish'];
  const restricted=['safety','estimate','check','deliver','undo','redo','remove','rotate','move','lock','unlock','locked','preserve','relink'];
  const whole=/全屋|整屋|整套|一整套|一套完整|全套|从头|帮我装修|一体化|整体方案|装修方案|自动设计|从零|一站式/;
  const full=/全屋(设计|方案|布置)|整套|完整(的)?(方案|设计)|装修方案|全套|整体(设计|方案)|自动设计|一站式/;
  function split(s,q){
    if(restricted.includes(q.intent)||q.unknownRoom||q.ambiguous?.length)return null;
    const t=q.text,clauses=t.split(/[。!?！？\n，,；;]|另外|同时|然后|(?:和|以及|、)(?=厨房|餐厅|客厅|主卧|次卧|洗衣阳台|休闲阳台|卫生间|书房)/).map(x=>x.trim()).filter(Boolean);
    const local=[];
    let home=q.tasks.includes('layout')||full.test(t)||/^(帮我)?(装修|设计一下|设计新家)$/.test(t);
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
      if(part.unknownRoom)return {ask:'还没有确认“'+clause+'”对应的房间。请先在图上核对空间名称。'};
      if(part.ambiguous?.length)return {ask:'“'+clause+'”对应多个空间，请先选择。',ambiguous:part.ambiguous};
      if(part.intent==='electrical'&&part.room&&!home)scope=part.room;
      if(!special.includes(part.intent)&&!D.kinds[part.intent])continue;
      if(q.excludeFurniture&&special.includes(part.intent)&&part.intent!=='finish')continue;
      if(part.intent==='accessible'&&/老人|长辈/.test(clause)&&!/适老|通行|动线|无障碍/.test(clause))continue;
      if(D.kinds[part.intent]&&(q.noElectric||(!part.room&&!part.global&&!focus)))continue;
      if(part.intent==='finish'&&keepFinish)continue;
      const a={...part,people:'',target:0,theme:null,noElectric:q.noElectric||electricity||home,
        noFurniture:q.noFurniture,protect:q.protect};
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
    if(home&&!softOnly&&!hardOnly&&!q.noFurniture){
      tasks.push({...common,intent:'layout',skipTheme:true});
    }
    tasks.push(...local);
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
    const steps=split(s,q);
    if(!steps||steps.ask)return steps;
    const original=D.budget(s).total;
    const variants=[0,1].map(variant=>{
      let active=D.clone(s);
      const notes=[],warnings=[],prompts=[],ids=new Set();
      let layer='layout',focus=null,changed=false,layoutName='';
      if(q.target)active.design.target=q.target;
      if(q.people)active.design.residents=q.people;
      if(q.target||q.people)notes.push([q.people,q.target?'目标 '+D.money(q.target):''].filter(Boolean).join(' · '));
      for(const goal of steps.tasks){
        const request={...goal};
        if(goal.autoTheme)request.theme=variant?'walnut':'oak';
        if(request.room&&!active.geometry.rooms.some(r=>r.id===request.room.id))continue;
        const part=plan(D.clone(active),request,variant);
        if(part.ask){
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
        if(special.includes(request.intent)&&part.focus)focus=part.focus;
        if(request.intent==='dualOffice'&&part.title.includes('电视柜'))layoutName=part.title;
        if(!steps.home&&steps.tasks.length===1)layer=request.noFinish?'soft':request.noFurniture&&request.intent==='style'?'hard':part.layer;
      }
      if(!changed)return {ask:warnings.join('\n'),prompts};
      if(q.noElectric)notes.push('保留原有用电点位');
      if(q.noFurniture)notes.push('保留原有家具与配色');
      if(q.noFinish)notes.push('保留原有地墙顶选材');
      const b=D.budget(active);
      if(b.remaining<0)warnings.push('已列项目仍超目标 '+D.money(-b.remaining)+'，人工等未列费用还需单独核对。');
      if(steps.home&&!active.geometry.openings?.doors?.length)warnings.push('未标出门洞，布局尚未校验开门与入户动线。');
      if(steps.home||q.people)active.design.brief=q.text.slice(0,600);
      active.design.lastGoal=q.text.slice(0,280);
      const style=active.design.style&&D.themes[active.design.style]?.name;
      const main=steps.tasks.find(p=>special.includes(p.intent));
      const devices=steps.tasks.filter(t=>t.device&&['add','appliance'].includes(t.intent));
      const equipmentTitle=!steps.home&&devices.length&&devices.length===steps.tasks.length?
        (devices.every(t=>t.device.reserve)?'设备电源预留':'设备与用电需求'):'';
      const title=layoutName||equipmentTitle||(style?style+' · ':'')+(main?main.device?main.device.word+'与整屋搭配':Intent.names[main.intent]:steps.home?active.furniture.length>s.furniture.length?variant?'紧凑布局':'舒适布局':'整屋搭配':'搭配建议');
      if(equipmentTitle&&devices.every(t=>t.device.reserve))layer='electric';
      return {state:active,title,prompts,notes:[...new Set(notes)],warnings:[...new Set(warnings)],highlights:[...ids],focus,layer,price:b.total};
    });
    const options=variants.filter(v=>v.state);
    if(!options.length)return {items:variants[0]?.items,ambiguous:variants[0]?.ambiguous,prompts:variants[0]?.prompts,ask:variants[0]?.ask||'这些要求还不能同时满足，请先指定最重要的空间。'};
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
    if(!text||/^(?:继续|下一步|现在做到哪了|接下来做什么|然后呢|好的|确认|没问题)[?？!！]*$/.test(text))return previous;
    if(!previous)return text;
    const clean=t=>t.replace(/\s+/g,'');
    if(clean(previous)===clean(text)||previous.split(/[，,。；;\n]/).some(c=>clean(c)===clean(text)))return previous;
    return previous.replace(/[，,。；;\s]+$/,'')+'，'+text;
  }
  return {split,compose,distinct,collect};
})();
