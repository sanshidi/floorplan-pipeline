/* 现场问题可从自然语言或图上选区新建。只有用户在表单中明确复验，才写入当前版本的复验记录。 */
const Site=(()=>{
  const D=Design;
  const stageName=id=>D.checklist.find(t=>t[0]===id)?.[1]||'现场复尺';
  const date=v=>v?new Date(v).toLocaleDateString('zh-CN'):'';
  const refKey=ref=>ref?ref.kind+':'+ref.id:'';
  const roomName=(s,x,y)=>D.roomName(s,D.roomAt(s,x,y));
  const targets=s=>[
    {value:'',label:'整屋',ref:null},
    ...s.geometry.rooms.map(r=>({value:'room:'+r.id,label:D.roomName(s,r),ref:{kind:'room',id:r.id}})),
    ...s.design.points.map(p=>({value:'point:'+p.id,label:roomName(s,p.x,p.y)+' · '+p.code+' '+D.kinds[p.kind].name,ref:{kind:'point',id:p.id}})),
    ...s.furniture.map(f=>({value:'furn:'+f.id,label:roomName(s,f.cx,f.cy)+' · '+f.name+' '+Math.round(f.w)+' × '+Math.round(f.d)+' mm',ref:{kind:'furn',id:f.id}}))
  ];
  function parse(s,text,sel=null){
    const t=text.normalize('NFKC').trim();
    const code=t.match(/R\d{2,5}/i)?.[0].toUpperCase();
    if(code&&/整改|复验|处理|修改|更新|现场|查看|跟进/.test(t)){
      const item=s.design.defects.find(d=>d.code===code);
      return item?{edit:item.id}:{ask:'未找到现场记录 '+code+'。可以先查看整改清单。'};
    }
    if(/^(?:看看|查看|打开|检查|还有|有哪些|列出|继续)?(?:现场跟进|现场记录|现场问题|整改|待整改|待复验|复验)(?:清单|记录|列表|问题|进度|事项|情况|还有哪些|怎么办|还有多少)?[?！!。]*$/.test(t))return {list:true};
    const prefix=/^(?:(?:帮我|请|先|给我|新增|记下|记录一下|记录|登记|添加|新建|创建)(?:一条|一个|个|下)?){0,3}(?:现场整改|现场问题|整改问题|整改单|整改|现场记录|工地问题)[\s,:，。]*/;
    if(!prefix.test(t))return null;
    const raw=t.replace(prefix,'').trim();
    const pointCode=raw.match(/(?:^|[^a-z0-9])([PDSLTN]\d{2,5})(?![a-z0-9])/i)?.[1].toUpperCase();
    const pt=pointCode&&s.design.points.find(p=>p.code===pointCode);
    if(pointCode&&!pt)return {ask:'图上找不到 '+pointCode+'，请核对编号再记录。'};
    const room=Intent.findRoom(s,raw);
    const ref=pt?{kind:'point',id:pt.id}:room?{kind:'room',id:room.id}:
      ['furn','point','room'].includes(sel?.kind)?{kind:sel.kind,id:sel.id}:null;
    const stage=D.checklist.find(([,name])=>raw.includes(name))?.[0]||
      (/隐蔽|封槽|管线/.test(raw)?'hidden':ref?.kind==='point'||/插座|电源|电路|网口|开关|灯位/.test(raw)?'electric':
        /防水|墙面|吊顶|地板|地砖|瓷砖|涂料|色差|空鼓/.test(raw)?'finish':
        /交接|竣工/.test(raw)?'handover':/进场|到货|采购|保修/.test(raw)?'buy':
        ref?.kind==='furn'||/摆放|布置|冲突|挡门/.test(raw)?'layout':'survey');
    const owner=raw.match(/(?:^|[，,、。\s])(?:由)?([\u4e00-\u9fffA-Za-z]{1,12})负责(?!人|方)/)?.[1]||
      raw.match(/(?:负责方|负责人)[\s:]*([^，,。\s]{1,30})/)?.[1];
    const when=raw.match(/(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})日?/);
    let due='';
    if(when){
      const iso=[when[1]||new Date().getFullYear(),when[2].padStart(2,'0'),when[3].padStart(2,'0')].join('-');
      if(Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString().startsWith(iso))due=iso;
    }
    const message=raw.split(/[,，。]/).map(v=>v.trim()).filter(v=>v&&
      !(owner&&['由'+owner+'负责',owner+'负责','负责人:'+owner,'负责方:'+owner].includes(v))&&
      !(due&&['复验','计划复验','复查','计划复查'].some(t=>v===when[0]+t||v===t+when[0]))).join('，');
    return {draft:{text:(message||raw).slice(0,450),ref,stage,owner,due}};
  }
  function rows(s,sig){
    return [['单号','节点','位置','现场问题','负责方','计划复验日','状态','处理与复验记录','登记日期','最近更新','复验日期'],
      ...s.design.defects.map(d=>[d.code,stageName(d.stage),d.location,d.text,d.owner,d.due,D.defectLabel(d,sig),
        d.result,date(d.createdAt),date(d.updatedAt),date(d.verifiedAt)])];
  }
  function list(s,sig){
    const entries=s.design.defects,open=D.outstanding(s,sig);
    const head=`<div class="row data-heading wrap"><h3>现场整改${entries.length?' · '+open.length+' 条待跟进':''}</h3>
      <div class="flex"></div><button class="btn outline" data-report-issue>${icon('plus')}记录问题</button></div>`;
    if(!entries.length)return head;
    const existing=new Set(targets(s).map(v=>v.value));
    const ordered=[...open,...entries.filter(d=>!open.includes(d))];
    return head+`<div class="defects">${ordered.map(item=>{
      const status=D.defectLabel(item,sig),verified=status==='已复验';
      const locate=item.ref&&existing.has(refKey(item.ref));
      const label=esc(item.location)+(item.ref&&!locate?' · 原位置已移除':'');
      return `<article class="defect">
        <div class="row wrap"><strong>${item.code} · ${stageName(item.stage)}</strong>
          <span class="${verified?'lower':'warning'}">${status}</span><div class="flex"></div>
          <button class="textbtn" data-edit-defect="${item.id}">${verified?'查看记录':'处理与复验'} ${icon('chevron-right')}</button></div>
        <p>${esc(item.text)}</p><div class="row wrap">
          ${locate?`<button class="textbtn" data-locate="${item.ref.kind}" data-id="${esc(item.ref.id)}">${label} ${icon('arrow-up-right')}</button>`:`<span>${label}</span>`}
          <span>${esc(item.owner)||'待指定负责方'}</span><span>${verified?'复验于 '+date(item.verifiedAt):item.due?'计划复验 '+esc(item.due):'复验日期待定'}</span></div>
        ${item.result?`<p class="subtle">处理记录　${esc(item.result)}</p>`:''}</article>`;
    }).join('')}</div>`;
  }
  function edit(request={}){
    if(preview)return toast('请先采纳或放弃预览');
    const old=request.edit&&state.design.defects.find(d=>d.id===request.edit);
    if(request.edit&&!old)return toast('未找到原记录');
    const draft=old||request.draft||parse(state,'记录整改',ui.sel).draft;
    const stage=draft.stage||'survey',options=targets(state);
    const key=refKey(draft.ref);
    if(key&&!options.some(o=>o.value===key))options.push({value:key,ref:draft.ref,label:draft.location+' · 原位置已移除'});
    const stale=old&&D.defectLabel(old,D.signatures(state))==='变更后待复验';
    const current=stale?'review':draft.state||'open';
    let assigned=state.design.tasks[stage]?.owner||D.checklist.find(t=>t[0]===stage)[3];
    dialog(old?old.code+' · 处理与复验':'记录现场问题',`<form id="defectForm" class="dialog-content fields">
      <div class="form">
        <label>对应节点<select name="stage">${controls(D.checklist.map(([k,v])=>[k,v]),stage)}</select></label>
        <label>关联位置<select name="location">${controls(options.map(o=>[o.value,o.label]),key)}</select></label>
      </div>
      <label>现场问题<textarea name="text" rows="3" required maxlength="450" placeholder="写明现场发现的情况与待处理事项">${esc(draft.text)}</textarea></label>
      <div class="form"><label>负责方<input name="owner" maxlength="80" value="${esc(draft.owner??assigned)}"></label>
        <label>计划复验日<input name="due" type="date" value="${esc(draft.due)}"></label></div>
      <label>跟进状态<select name="state">${controls(Object.entries(D.defectStates),current)}</select></label>
      <label>处理与复验记录<textarea name="result" maxlength="450" rows="3" placeholder="记录处理结果、现场复验情况或资料编号">${esc(draft.result)}</textarea></label>
      <p class="subtle">${stale?'相关图纸已有变更，请按新版重新复验。':'按真实现场情况记录。复验完成后，仍需单独核对相应节点和竣工交接。'}</p>
      <div class="dialog-foot"><button class="btn outline" type="button" data-cancel-site>返回现场跟进</button>
        <button class="btn primary">${old?'保存跟进':'登记问题'}</button></div></form>`);
    const form=$('#defectForm'),fields=form.elements;
    const result=form.querySelector('[name="result"]'),status=form.querySelector('[name="state"]');
    const update=()=>{result.required=status.value==='closed';};
    status.onchange=update;update();
    fields.stage.onchange=()=>{
      const id=fields.stage.value;
      if(fields.owner.value===assigned||!fields.owner.value){
        assigned=state.design.tasks[id]?.owner||D.checklist.find(t=>t[0]===id)[3];
        fields.owner.value=assigned;
      }
    };
    $('[data-cancel-site]').onclick=()=>Delivery.open('tasks');
    form.onsubmit=e=>{
      e.preventDefault();
      const data=Object.fromEntries(new FormData(form));
      data.text=data.text.trim();data.owner=data.owner.trim();data.result=data.result.trim();
      if(!data.text)return fields.text.focus();
      if(data.state==='closed'&&!data.result)return result.focus();
      const location=options.find(o=>o.value===data.location);
      if(!location)return;
      if(old&&JSON.stringify([old.text,old.owner,old.due,old.result,old.stage,old.state,refKey(old.ref)])===
        JSON.stringify([data.text,data.owner,data.due,data.result,data.stage,data.state,data.location])&&!stale)
        return Delivery.open('tasks');
      let saved;
      const label=old&&refKey(old.ref)===data.location?old.location:location.label;
      mutate(()=>{saved=D.saveDefect(state,{...data,id:old?.id,location:label,ref:location.ref});});
      reply('已保存 '+saved.code+' · '+D.defectStates[saved.state]+'。'+(saved.due&&saved.state!=='closed'?'计划复验日为 '+saved.due+'。':''),['查看整改清单','检查遗漏和冲突']);
      Delivery.open('tasks');
      toast(saved.code+' · '+D.defectStates[saved.state]);
    };
  }
  return {parse,rows,list,edit};
})();
