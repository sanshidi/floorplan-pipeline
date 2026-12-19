/* 所有交付物和界面从同一快照派生。 */
'use strict';
const Delivery=(()=>{
  const D=Design;
  const tabs={overview:'方案概览',electric:'电路点位',hard:'硬装选材',soft:'家具采购',budget:'费用明细',tasks:'现场跟进'};
  const colors={hard:'#1a755c',electric:'#d69a52',soft:'#94bba7',equipment:'#7994b2',other:'#b8bcb6'};
  const caveat='本方案用于设计沟通和现场复核。图纸、点位与参考价不可直接用于施工或结算。';
  const assumptions='地面含设定损耗，墙面默认按周长乘层高估算，未扣门窗或开放边。电路按需求点计费，未核算配电与线管工程量。拆除、防水、人工、运费等需按实际报价另列。';
  let tab='overview',group='',costRoom='',shopStatus='',shopGroup='',exporting=false;
  // 仅在本次交付窗口内共享选择，切换标签或从 CAD 返回不会丢失。关闭后不写回项目。
  let cadProject=null;
  let pointRoom='',pointFilter='all',tour=null;
  const includeCad=()=>cadProject===state&&Cad.ready(state);
  const packageLabel=()=>includeCad()?'下载含 CAD 的交付包':'下载交付包';
  const price=n=>Number(n).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  const stamped=(s,id,sig)=>D.outstanding(s,sig,id).length?'整改待跟进':
    D.complete(s,id,sig)?'已核对':s.design.tasks[id]?.stamp?'变更后待复核':'待核对';
  const itemLines=b=>b.lines.filter(l=>l.id.startsWith('item-'));
  const itemByLine=(s,l)=>s.furniture.find(f=>f.id===l.id.slice(5));
  const nameOf=(s,x,y)=>D.roomName(s,D.roomAt(s,x,y));
  function pointRows(s,points=s.design.points){
    return points.map(p=>{
      const f=s.furniture.find(f=>f.id===p.itemId);
      const light=s.design.points.find(l=>p.controls===l.id&&l.kind==='light');
      return [p.code,nameOf(s,p.x,p.y),D.kinds[p.kind].name,p.group,Math.round(p.x),Math.round(p.y),
        p.height??'待核',p.watts??'',light?.code||(p.kind==='switch'?'待定':''),f?.name||(p.itemId?'物件已移除':''),p.note||''];
    });
  }
  function finishRows(s,b){
    return s.geometry.rooms.map(r=>{
      const info=s.rooms[r.id],floor=b.lines.find(l=>l.id==='floor-'+r.id),wall=b.lines.find(l=>l.id==='wall-'+r.id);
      const wallName=WALL_FINISHES.find(w=>w.id===info.wall)?.name||'待选';
      return [D.roomName(s,r),b.ready?D.amount(area(r.poly)):'待核',MATS[info.mat]?.name||'待选',floor?.qty??'待核',
        r.counted===false?'—':wallName,r.counted===false?'—':wall?.qty??'待核',r.counted===false?'—':D.ceilings[info.ceiling||'paint'].name];
    });
  }
  function reports(s,b){
    const sig=D.signatures(s);
    return {
      '费用明细':[['分类','空间','项目','数量','单位','单价（元）','小计（元）','计算依据','价格来源'],...b.lines.map(l=>[D.groups[l.group],l.room,l.name,l.qty,l.unit,l.price,l.cost,l.detail,Object.hasOwn(s.design.prices,l.id)||l.id.startsWith('extra-')?'手填':'参考']),
        ['总计','','','','','',b.total,b.ready?'按已列项目汇总':'比例或边界待核，未含地墙顶','']],
      '电路需求':[['编号','空间','类型','分组意向','X / mm','Y / mm','距地 / mm','功率 / W','控制灯位','关联物件','备注'],...pointRows(s)],
      '地墙顶':[['空间','净面积 ㎡','地面','含损耗 ㎡','墙面','墙面估算 ㎡','顶面'],...finishRows(s,b)],
      '家具与设备':[['空间','品名','尺寸和规格','方向 °','颜色','数量','单价（元）','状态'],...itemLines(b).map(l=>{
        const f=itemByLine(s,l);
        return [l.room,l.name,l.detail,f.rot,f.color,l.qty,l.price,l.status];
      })],
      '现场复核':[['节点','负责方','核对内容','状态','备注','核对时间'],...D.checklist.map(([id,name,detail,owner])=>{
        const t=s.design.tasks[id]||{};
        return [name,t.owner||owner,detail,stamped(s,id,sig),t.note,t.time?new Date(t.time).toLocaleString('zh-CN'):''];
      })],
      ...(s.design.defects.length?{'整改跟进':Site.rows(s,sig)}:{}),
      '待确认事项':[['范围','说明'],...D.issues(s).map(i=>[({base:'底图',layout:'平面',soft:'布置',electric:'用电',budget:'预算',tasks:'现场'})[i.view],i.label])]
    };
  }
  function jump(kind,id,title){
    return `<button class="link-btn" data-locate="${kind}" data-id="${esc(id)}" title="在画布中定位并编辑">${esc(title)}${icon('arrow-up-right')}</button>`;
  }
  const table=(headers,body)=>`<div class="table-wrap"><table><thead><tr>${headers.map(k=>`<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
  const notice=(msg,action)=>`<div class="empty">${icon('clipboard-list')}<p>${esc(msg)}</p>${action||''}</div>`;
  function decisionNotes(s,print=false){
    const latest=s.design.decisions.at(-1);
    if(!latest)return '';
    const changed=latest.stamp!==D.signatures(s).handover;
    const title=esc(latest.title)+(changed?' · 此后有修改，以当前图纸为准':'');
    const notes=latest.notes.slice(0,6).map(t=>`<li>${esc(t)}</li>`).join('');
    const warnings=latest.warnings.map(t=>`<p class="warning">待核对 · ${esc(t)}</p>`).join('');
    const body=`<ul>${notes}</ul>${warnings}`;
    return print?`<h2>最近采纳的设计 · ${title}</h2>${body}`:
      `<details class="decision-note"><summary>设计取舍 · ${title}</summary>${body}</details>`;
  }
  function overview(s,b){
    const issues=D.issues(s);
    const sig=D.signatures(s),done=D.checklist.filter(([id])=>D.complete(s,id,sig)).length;
    return `<div class="overview-grid"><div>
      <div class="section-head"><h3>已列费用估算</h3><button data-delivery="budget">查看明细 ${icon('chevron-right')}</button></div>
      <div class="big-price">${D.money(b.total)}</div>
      <div class="subtle">${b.remaining==null?'<button class="textbtn" data-action="profile">设置预算目标</button>':'目标 '+D.money(s.design.target)+' · '+(b.remaining<0?'已超出 '+D.money(-b.remaining):'还剩 '+D.money(b.remaining))}</div>
      <div class="distribution">${Object.entries(b.byGroup).map(([k,v])=>`<span style="background:${colors[k]};width:${100*v/(b.total||1)}%"></span>`).join('')}</div>
      <div class="by-group">${Object.entries(b.byGroup).map(([k,v])=>`<button data-cost-group="${k}"><span style="background:${colors[k]}"></span>${D.groups[k]}<b>${D.money(v)}</b>${icon('chevron-right')}</button>`).join('')}</div>
      </div><div>
        <div class="section-head"><h3>交付前待确认 · ${issues.length}</h3></div>
        <div class="issue-list">${issues.map((i,k)=>`<button data-issue="${k}">${icon('circle-alert')}<span>${esc(i.label)}</span>${icon('chevron-right')}</button>`).join('')||'<p class="subtle">自动检查没有发现已知遗漏。请继续完成现场复核。</p>'}</div>
        <div class="section-head"><h3>现场跟进 · ${done} / ${D.checklist.length}</h3><button data-delivery="tasks">跟进记录 ${icon('chevron-right')}</button></div>
        <div class="progress">${D.checklist.map(([id])=>`<span class="${D.complete(s,id,sig)?'done':''}"></span>`).join('')}</div>
        <p class="subtle">方案发生变化时，受影响的核对记录会提示复核。</p>
      </div></div>${decisionNotes(s)}<div class="fineprint">${assumptions}</div>`;
  }
  function groupRows(s){
    const grouped=new Map();
    for(const p of s.design.points){
      if(!grouped.has(p.group))grouped.set(p.group,[]);
      grouped.get(p.group).push(p);
    }
    return [...grouped].map(([name,pts])=>{
      const known=pts.filter(p=>Number.isFinite(p.watts));
      return [name,pts.map(p=>p.code).join('、'),known.length+' / '+pts.length,
        known.length?D.amount(known.reduce((v,p)=>v+p.watts,0))+' W':'未填'];
    });
  }
  function kitchenPanel(item,expanded){
    const {name,room,goal,note,placed,outlets,hasCounter}=item;
    const total=goal?.count??'';
    const heading=note||name+'台面已有 '+placed.length+' 处普通插座，按使用习惯核对数量。';
    if(!expanded)return `<div class="counter-callout"><span>${esc(heading)}</span>
      <button type="button" class="textbtn" data-counter-room="${esc(room.id)}">核对台面用电 ${icon('arrow-right')}</button></div>`;
    const summary=hasCounter?'图上台面区域内有 '+placed.length+' 处'+(placed.length?'（'+placed.map(p=>p.code).join('、')+'）':'')+'，本房间共有 '+outlets.length+' 处普通插座。':
      '当前还没有橱柜台面。可以先记录需求，核实位置后再试排。';
    return `<form class="counter-use" data-counter-use="${esc(room.id)}">
      <strong>台面上会用哪些小家电？</strong>
      <p>${esc(summary)}${goal&&item.missing?'仍有 '+item.missing+' 处待定位。':''}</p>
      <div class="counter-fields">
        <label>常用小家电（选填）<input name="devices" maxlength="100" placeholder="如电饭煲、咖啡机" value="${esc(goal?.devices||'')}"></label>
        <label>插座总数<input name="count" type="number" min="0" max="99" inputmode="numeric" required placeholder="几处" value="${total}"></label>
        <button type="submit" class="btn primary">预览需求</button>
      </div>
      <small>只在已画出的台面范围试排缺少的插座。保留原点位，用途不计家电费，不推算功率。</small>
    </form>`;
  }
  function power(s,b,readOnly=false){
    const kitchens=['all','outlet','supply'].includes(pointFilter)?D.kitchenNeeds(s,pointRoom):[];
    if(!s.design.points.length&&!kitchens.some(k=>k.goal||pointRoom))return notice('还没有用电点位，先根据房间与家具生成用电需求。',readOnly?'':'<button class="btn primary" data-auto-power>规划用电需求</button>');
    const {name,label,key,lists,visible,reasons}=D.pointReview(s,pointRoom,pointFilter);
    const grouped=groupRows({design:{points:visible}});
    const rooms=[['','全屋'],...s.geometry.rooms.map(r=>[r.id,D.roomName(s,r)])];
    const filters=Object.entries(D.pointFilters).map(([id,text])=>[id,text+' · '+lists[id].length]);
    const help=readOnly?'点编号查看位置，采纳后可编辑属性。':'点编号可定位并修改属性。';
    const rows=pointRows(s,visible).map((r,i)=>{
      const p=visible[i],code=readOnly?
        `<button class="link-btn" data-preview-point="${esc(p.id)}" title="在图上定位">${esc(p.code)}${icon('arrow-up-right')}</button>`:jump('point',p.id,p.code);
      const links=p.kind==='light'?s.design.points.filter(x=>x.kind==='switch'&&x.controls===p.id).map(x=>x.code).join('、'):r[8];
      const hint=[reasons.get(p.id),D.linkChanged(s,p)?'位置待核':''].filter(Boolean).join(' · ');
      const detail=[...new Set(r.slice(9).filter(Boolean))].join(' · ');
      const watts=r[7]!==''?r[7]+' W':p.kind==='appliance'?'待核':'';
      return `<tr><td>${code}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td>
        <td>${r[6]==='待核'?'待核':esc(r[6])+' mm'}</td>
        <td${watts?'':' class="no-value"'}>${esc(watts||'—')}</td>
        <td data-relation="${p.kind==='light'?'受控于':'控制'}"${links?'':' class="no-value"'}>${esc(links||'—')}</td>
        <td class="point-detail${detail||hint?'':' no-value'}">${esc(detail||(!hint?'—':''))}${hint?`<small class="warning">${esc(hint)}</small>`:''}</td></tr>`;
    }).join('');
    return `<div class="power-summary">
      <div class="row wrap data-heading"><h3>${esc(name)} · ${esc(label)} ${visible.length} 处</h3><div class="flex"></div>
        ${readOnly?'':'<button data-auto-power class="textbtn">补齐全屋点位</button>'}</div>
      <div class="power-filters"><label>空间<select data-point-room aria-label="按空间筛选点位">${controls(rooms,pointRoom)}</select></label>
        <label>核对内容<select data-point-filter aria-label="按核对内容筛选点位">${controls(filters,key)}</select></label></div>
      ${kitchens.map(item=>kitchenPanel(item,!!pointRoom&&key==='outlet')).join('')}
      <p class="subtle">${help}虚线表示开关控制，实际回路、保护及供电条件须由电气专业人员复核。</p>
      ${grouped.length?`<details class="groups"><summary>当前 ${grouped.length} 个分组和已填功率</summary>${grouped.map(([g,codes,count,value])=>`<div><span>${esc(g)} · ${esc(codes)}</span><span>已填 ${count}　${esc(value)}</span></div>`).join('')}</details>`:''}</div>
      ${rows?table(['编号','空间','类型','分组意向','距地','功率','开关 / 灯位','关联 / 备注'],rows):notice('没有符合条件的点位。可更换空间或核对内容。')}`;
  }
  function bindPointFilters(){
    const room=$('[data-point-room]'),filter=$('[data-point-filter]');
    if(!room||!filter)return;
    for(const link of all('[data-counter-room]'))link.onclick=()=>points(link.dataset.counterRoom,'outlet');
    for(const form of all('[data-counter-use]'))form.onsubmit=e=>{
      e.preventDefault();
      const id=form.dataset.counterUse,count=form.elements.namedItem('count').valueAsNumber;
      if(!form.reportValidity()||!Number.isInteger(count))return;
      const devices=form.elements.namedItem('devices').value.trim();
      closeDialog();
      submitGoal('这里台面共需 '+count+' 个普通插座',{selection:{kind:'room',id},counterDevices:devices}).catch(notifyError);
    };
    room.onchange=filter.onchange=()=>{
      pointRoom=room.value;pointFilter=filter.value;
      if(preview)points(pointRoom,pointFilter);
      else refresh(true);
    };
  }
  function points(roomId='',filter='all'){
    if(!preview)return open('electric',roomId,filter);
    pointRoom=roomId;pointFilter=filter;
    previewList('电路点位',power(state,null,true),'筛选只作用于本次查看。需要调整时，可直接告诉我点号与实测值。');
    bindPointFilters();
    for(const button of all('[data-preview-point]'))button.onclick=()=>inspectEvidence({kind:'point',layer:'electric',id:button.dataset.previewPoint}).catch(notifyError);
  }
  function finishes(s,b){
    if(!s.geometry.rooms.length)return notice('先让墙线形成闭合空间，再选择材料。',actionBtn('correct','返回核对墙体'));
    return `<div class="data-heading row"><h3>地面、墙面与顶面</h3><div class="flex"></div><button class="textbtn" data-action="profile">层高 ${s.design.height} mm · 地面损耗 ${s.design.loss}% ${icon('settings-2')}</button></div>
      <p class="subtle">点空间名称修改材料和墙面净量。未手填净量时，按周长 × 层高估算。飘窗台单列。</p>
      ${table(['空间','净面积 ㎡','地面','含损耗 ㎡','墙面','墙面 ㎡','顶面'],finishRows(s,b).map((r,i)=>`<tr><td>${jump('room',s.geometry.rooms[i].id,r[0])}</td>${r.slice(1).map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join(''))}`;
  }
  function shopping(s,b,readOnly=false){
    const allItems=itemLines(b);
    if(!allItems.length)return notice('家具与设备清单会随平面布置更新。',readOnly?'':'<button class="btn outline" data-library>打开家具库</button>');
    const {items,visible:rows,unpriced,label,visibleValue}=Brief.purchase(s,b,shopGroup,shopStatus);
    const groups=[['','全部 · '+allItems.length],...['soft','equipment','hard'].map(key=>[key,
      (key==='hard'?'固定厨卫':D.groups[key])+' · '+allItems.filter(l=>l.group===key).length])];
    const options=[['','全部 · '+items.length],...shoppingSteps.map(status=>[status,status+' · '+items.filter(l=>l.status===status).length])];
    if(unpriced.length||shopStatus==='待核价')options.push(['待核价','待核价 · '+unpriced.length]);
    const help=readOnly?'预览中的物件可以点名称定位，采纳后再登记采购状态。':'点品名修改规格和单价，右侧登记采购状态。';
    return `<div class="data-heading row wrap purchase-summary"><h3>${esc(label)} · ${visibleValue}</h3>
      <div class="purchase-filters">
        <label>品类<select aria-label="按采购品类筛选" data-shop-group>${controls(groups,shopGroup)}</select></label>
        <label>状态<select aria-label="按采购状态筛选" data-shop-filter>${controls(options,shopStatus)}</select></label>
      </div></div>
      <p class="subtle">${shopGroup==='hard'?'只列固定厨卫物件，地墙顶另见硬装选材。':''}${help}状态变动保留原单价。</p>
      ${unpriced.length?`<div class="caveat">${unpriced.length} 件物件单价为零，尚未标为利旧。请核实是否免购置费。${shopStatus!=='待核价'?'<button type="button" class="textbtn" data-check-rate>只看待核价</button>':''}</div>`:''}
      ${!rows.length?notice(shopStatus==='待核价'?'当前品类没有需要核对的零元物件。':'没有符合条件的物件。可切换品类和状态查看。'):table(['品名','空间','规格与备注','单价（元）','采购状态'],rows.map(l=>{
        const f=itemByLine(s,l),asset=assetFor(f);
        const link=readOnly?`<button class="link-btn" data-preview-item="${esc(f.id)}" title="回到图上定位">${esc(l.name)}${icon('arrow-up-right')}</button>`:jump('furn',f.id,l.name);
        const reference=D.itemRate(f);
        const quote=D.needsQuote(l)?`<small class="warning">零元待核价${!readOnly&&reference?` <button type="button" class="textbtn" data-restore-rate="${esc(l.id)}" aria-label="${esc(l.room+l.name)}恢复参考价 ${price(reference)} 元">恢复 ¥${price(reference)}</button>`:''}</small>`:'';
        const status=readOnly?esc(l.status):`<select aria-label="${esc(l.room+l.name)}采购状态" data-shop="${esc(f.id)}">${controls(shoppingSteps.map(v=>[v,v]),l.status)}</select>`;
        return `<tr><td><div class="row">${asset?`<img width="36" height="36" alt="" src="${StudioFiles.url('./assets/items/'+asset.key+'.webp')}">`:''}${link}</div></td><td class="purchase-room">${esc(l.room)}</td><td class="purchase-spec">${esc(l.detail)}${quote}</td><td class="purchase-price">${price(l.price)}</td><td class="purchase-status">${status}</td></tr>`;
      }).join(''))}`;
  }
  function previewList(title,content,tip){
    const option=preview.options[preview.index];
    const caption=!option?'原方案':preview.options.length>1?'方案 '+optionLetter(preview.index)+' · 未采纳':'调整后 · 未采纳';
    dialog(title+' · '+caption,`<div id="deliveryContent">${content}</div>
      <div class="delivery-footer"><span>${tip}</span>${actionBtn('close','返回方案','','btn primary')}</div>`,true);
  }
  function purchases(filter='',category=''){
    if(!preview)return open('soft','',filter,category);
    shopStatus=filter;shopGroup=category;
    previewList('采购清单',shopping(state,D.budget(state),true),'统计当前筛选的物件。整屋补录费用、点位和面层另计。');
    bindPurchaseFilters((status,category)=>purchases(status,category));
    for(const button of all('[data-preview-item]'))button.onclick=()=>inspectEvidence({kind:'furn',layer:'soft',id:button.dataset.previewItem}).catch(notifyError);
  }
  function bindPurchaseFilters(update){
    const status=$('[data-shop-filter]'),category=$('[data-shop-group]'),unpriced=$('[data-check-rate]');
    if(status)status.onchange=()=>update(status.value,shopGroup);
    if(category)category.onchange=()=>update(shopStatus,category.value);
    if(unpriced)unpriced.onclick=()=>update('待核价',shopGroup);
  }
  function costs(s,b){
    if(costRoom)b=D.roomBudget(s,costRoom);
    const lines=b.lines.filter(l=>!group||l.group===group);
    const sum=lines.reduce((n,l)=>n+l.cost,0);
    return `<div class="data-heading row wrap"><h3>${D.groups[group]||'已列项目'}　¥${price(sum)}</h3><div class="flex"></div>
        <select aria-label="按空间筛选费用" id="costRoom">${controls([['','全屋'],...s.geometry.rooms.map(r=>[r.id,D.roomName(s,r)])],costRoom)}</select>
        <button class="btn outline" data-add-fee>${icon('plus')}补录费用</button></div>
      <div class="pills">${Object.entries({'':'全部',...D.groups}).map(([k,n])=>`<button data-cost-group="${k}" class="${group===k?'on':''}">${n}</button>`).join('')}</div>
      <p class="subtle">${costRoom?'只汇总本空间的材料、物件和点位。补录费用归入整屋，下载含完整项目。':'修改单价即可重算，留空恢复参考价。'}${assumptions}</p>
      ${!lines.length?notice('当前分类没有已列项目。'):table(['项目','空间','工程量 / 数量','单价（元）','小计（元）','依据'],lines.map(l=>`<tr>
        <td>${esc(l.name)}<small>${D.groups[l.group]}</small></td><td>${esc(l.room)}</td><td>${l.qty} ${esc(l.unit)}</td>
        <td><input type="number" class="${Object.hasOwn(s.design.prices,l.id)?'edited':''}" min="0" max="9999999" step="0.01" aria-label="${esc(l.room+l.name)}单价" data-rate="${esc(l.id)}" value="${l.price}"></td>
        <td>${price(l.cost)}</td><td class="detail">${esc(l.detail)} ${l.id.startsWith('extra-')?`<button class="textbtn danger" data-delete-fee="${esc(l.id.slice(6))}">移除</button>`:''}</td></tr>`).join(''))}`;
  }
  function tasks(s){
    const sig=D.signatures(s);
    return `${Site.list(s,sig)}<p class="subtle">收到现场确认后再勾选。未复验的问题会保留在对应节点与竣工交接中。图纸变更会保留旧记录并提醒复核。</p>
      <div class="tasks">${D.checklist.map(([id,title,description,owner])=>{
        const t=s.design.tasks[id]||{},done=D.complete(s,id,sig);
        return `<div class="task"><div class="row"><label><input type="checkbox" data-task="${id}" ${D.outstanding(s,sig,id).length?'disabled':''} ${done?'checked':''}>${title}</label><span class="${done?'lower':t.stamp?'warning':'subtle'}">${stamped(s,id,sig)}</span></div>
          <p>${esc(description)}</p><div class="row">
          <input aria-label="${title}负责方" maxlength="80" placeholder="负责方" value="${esc(t.owner||owner)}" data-task-field="owner" data-task-id="${id}">
          <input aria-label="${title}记录" maxlength="350" placeholder="记录现场情况、整改和复验结果" value="${esc(t.note)}" data-task-field="note" data-task-id="${id}"></div></div>`;
      }).join('')}</div>`;
  }
  // 首页、对话和“下一项”共享清单范围。长说明留给读屏和悬浮提示。
  function reviewStep(step,next){
    const page={site:'tasks',deliver:'overview',budget:'budget',materials:'hard',shopping:'soft','quote-check':'soft','electric-list':'electric'};
    const name=next&&({height:'安装高度',control:'灯控关系',moved:'点位位置',watts:'设备功率',outlet:'台面用电',
      '待核价':'零元核价','待选购':'待选购物件'})[next.filter];
    const label=next?'下一项 · '+(name||tabs[page[next.key]]||'试排电路'):'查看汇总';
    open(page[step.key],step.roomId,step.filter,'',{revision,label,title:next?'下一项 · '+next.label:label});
  }
  function tourButton(){
    if(!tour)return '';
    const {label,title}=tour.revision===revision?tour:{label:'按修改继续',title:'按修改后的项目重新核对'};
    return `<button type="button" class="next-review" data-action="next-review" title="${esc(title)}" aria-label="${esc(title)}"><span>${esc(label)}</span>${icon('arrow-right')}</button>`;
  }
  function refresh(reset=false){
    const scroll=$('#deliveryContent')?.scrollTop||0;
    const b=D.budget(state);
    const content=({overview,power,electric:power,hard:finishes,soft:shopping,budget:costs,tasks})[tab](state,b);
    dialog('交付中心',`<div class="deliver-project"><strong>${esc(state.title)}</strong> <span>${b.ready?fmt(D.totalArea(state))+' ㎡':'面积待核'} · ${D.usable(state).length} 个空间 · ${state.design.points.length} 处点位</span>
        <button type="button" class="textbtn cad-link" data-export="cad">CAD 会审底图 ${icon('arrow-up-right')}</button></div>
      <nav class="delivery-tabs" aria-label="交付内容">${Object.entries(tabs).map(([k,n])=>`<button data-delivery="${k}" class="${tab===k?'on':''}">${n}</button>`).join('')}</nav>
      <div id="deliveryContent">${(!b.ready||state.design.review)?'<div class="caveat">草稿待核对。缺少比例或有效房间边界时不计算地墙顶工程量。</div>':''}${content}</div>
      <div class="delivery-footer"><span>含项目需求和备注，不含原图与聊天历史。${caveat}</span>
        <button class="btn outline" data-export="png">${icon('image')}导出${is3D()?'3D':layerNames[currentLayer]}图</button>
        <button class="btn primary" data-export="zip" ${exporting?'disabled':''}>${icon('download')}${exporting?'生成中…':packageLabel()}</button>
      </div>`,true,tourButton());
    if(!reset)$('#deliveryContent').scrollTop=scroll;
    $('.delivery-tabs .on')?.scrollIntoView({block:'nearest',inline:'nearest'});
    bind();
  }
  function open(next='overview',roomId='',filter='',category='',review=null){
    if(preview)return toast('请先采纳或放弃预览');
    if(!modal.open||cadProject!==state)cadProject=null;
    tab=next;group='';tour=review;
    const scope=state.geometry.rooms.some(r=>r.id===roomId)?roomId:'';
    shopStatus=tab==='soft'?filter:'';shopGroup=tab==='soft'?category:'';
    costRoom=tab==='budget'?scope:'';
    pointRoom=tab==='electric'?scope:'';pointFilter=tab==='electric'&&filter?filter:'all';
    closeDrawers();refresh(true);
  }
  async function locate(view,sel){
    closeDialog();
    if(view==='budget'&&sel?.kind==='furn')view='soft';
    if(view==='budget'||view==='tasks')return open(view);
    await changeLayer(view==='base'?'layout':view);
    if(view==='base')return drawer('build');
    if(sel){
      select(sel);drawer('properties');frameSelection(sel);
    }else if(view==='electric')drawer('electric');
    else if(view==='soft')drawer('items');
    else if(view==='layout')reviewSpaces();
  }
  function addFee(){
    dialog('补录费用',`<form id="feeForm" class="dialog-content fields">
      <label>费用名称<input name="name" required maxlength="48" placeholder="例如卫生间防水"></label>
      <div class="form">
        <label>分类<select name="group">${controls(Object.entries(D.groups),group||'other')}</select></label><label>单位<input required name="unit" maxlength="8" value="项"></label>
        <label>数量<input name="qty" type="number" min=".01" step=".01" required max="1000000" value="1"></label>
        <label>单价（元）<input name="price" type="number" min="0" max="9999999" step=".01" required></label>
      </div>
      <label>报价说明<input name="note" maxlength="140" placeholder="包含范围、日期或来源"></label>
      <div class="dialog-foot"><button type="button" class="btn outline" data-return>取消</button><button class="btn primary">加入预算</button></div></form>`);
    $('[data-return]').onclick=()=>refresh(true);
    $('#feeForm').onsubmit=e=>{
      e.preventDefault();
      const line=Object.fromEntries(new FormData(e.target));
      if(!line.name.trim()||!line.unit.trim())return toast('请填写名称和单位');
      line.qty=+line.qty;line.price=+line.price;line.id=uid();
      mutate(()=>state.design.extras.push(line));
      group=line.group;costRoom='';refresh(true);$('#deliveryContent').scrollTop=$('#deliveryContent').scrollHeight;
    };
  }
  function bind(){
    all('[data-delivery]').forEach(b=>b.onclick=()=>open(b.dataset.delivery));
    all('[data-cost-group]').forEach(b=>b.onclick=()=>{tab='budget';group=b.dataset.costGroup;refresh(true);});
    all('[data-issue]').forEach(b=>b.onclick=()=>{
      const issue=D.issues(state)[+b.dataset.issue];
      if(issue.view==='electric'&&issue.sel?.kind==='room')return points(issue.sel.id,'outlet');
      locate(issue.view,issue.sel);
    });
    all('[data-locate]').forEach(b=>b.onclick=()=>locate(({point:'electric',room:'hard',furn:'soft'})[b.dataset.locate],{kind:b.dataset.locate,id:b.dataset.id}));
    all('[data-library]').forEach(b=>b.onclick=()=>locate('soft'));
    all('[data-auto-power]').forEach(b=>b.onclick=()=>{closeDialog();submitGoal('根据家具规划全屋电路');});
    bindPointFilters();
    bindPurchaseFilters((status,category)=>{shopStatus=status;shopGroup=category;refresh(true);});
    all('[data-restore-rate]').forEach(button=>button.onclick=()=>{
      const id=button.dataset.restoreRate;
      const line=D.budget(state).lines.find(l=>l.id===id);
      if(!line||!D.needsQuote(line)||!D.itemRate(itemByLine(state,line)))return;
      mutate(()=>{delete state.design.prices[id];});
      refresh();
      toast(line.name+'已恢复参考价 '+D.money(D.itemRate(itemByLine(state,line)))+'，可撤销。');
    });
    if($('#costRoom'))$('#costRoom').onchange=e=>{costRoom=e.target.value;refresh(true);};
    all('[data-add-fee]').forEach(b=>b.onclick=addFee);
    all('[data-report-issue]').forEach(b=>b.onclick=()=>Site.edit());
    all('[data-edit-defect]').forEach(b=>b.onclick=()=>Site.edit({edit:b.dataset.editDefect}));
    all('[data-delete-fee]').forEach(b=>b.onclick=()=>{
      const id=b.dataset.deleteFee;
      mutate(()=>{state.design.extras=state.design.extras.filter(l=>l.id!==id);delete state.design.prices['extra-'+id];});
      refresh();
    });
    all('[data-rate],[data-shop],[data-task],[data-task-field]').forEach(input=>input.onchange=()=>{
      if(!input.checkValidity()){input.reportValidity();return;}
      const {rate,shop,task,taskId,taskField}=input.dataset;
      mutate(()=>{
        const d=state.design;
        if(rate){
          if(input.value==='')delete d.prices[rate];
          else d.prices[rate]=+input.value;
        }
        if(shop)state.furniture.find(f=>f.id===shop).status=input.value;
        if(task)Object.assign(d.tasks[task]||={}, {stamp:input.checked?D.signatures(state)[task]:'',recheck:false,time:input.checked?Date.now():null});
        if(taskId)(d.tasks[taskId]||={})[taskField]=input.value.trim();
      });
      if(tour&&(taskId||rate)){
        const button=$('.next-review');
        if(button)button.outerHTML=tourButton();
      }
      if(rate){
        // 原地更新当前费用，Tab 和鼠标都可以直接跳到下一行。
        const lines=D.roomBudget(state,costRoom).lines.filter(l=>!group||l.group===group);
        const line=lines.find(l=>l.id===rate);
        input.classList.toggle('edited',Object.hasOwn(state.design.prices,rate));
        input.value=line.price;
        input.closest('td').nextElementSibling.textContent=price(line.cost);
        $('#deliveryContent .data-heading h3').textContent=(D.groups[group]||'已列项目')+'　¥'+price(lines.reduce((sum,l)=>sum+l.cost,0));
      }else if(shop){
        // 更新筛选数量后保留列表位置。筛选中的一行移走时，焦点移到同一行号或筛选器。
        const left=input.closest('.table-wrap').scrollLeft,index=all('[data-shop]').indexOf(input);
        refresh();
        const list=all('[data-shop]'),next=list[Math.min(index,list.length-1)];
        if(next)next.closest('.table-wrap').scrollLeft=left;
        (next||$('[data-shop-filter]'))?.focus({preventScroll:true});
      }else if(task)refresh();
    });
    all('[data-export]').forEach(b=>b.onclick=()=>{
      if(b.dataset.export==='cad')return cad(true);
      if(b.dataset.export==='png')return exportPNG();
      return bundle(b,includeCad());
    });
  }

  // CSV 给表格软件打开，文本首位为运算符时按纯文本处理。
  const csv=rows=>'\ufeff'+rows.map(row=>row.map(v=>{
    const str=String(v??'');
    return '"'+(typeof v==='string'&&/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/.test(str)?"'":'')+str.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n')+'\r\n';
  const filename=s=>s.title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').slice(0,60)||'间序';
  function planFile(s,include=false){
    const copy=D.clone(s);
    delete copy.draft;
    if(include)copy.underlay=Projects.safeUnderlay(imageRef);
    else{
      delete copy.design.pending;
      delete copy.design.lastGoal;
      for(const key of ['underlay','chat','imageDataUrl','refDataUrl','thumbnailDataUrl'])delete copy[key];
    }
    return JSON.stringify(copy,null,2);
  }
  function cad(fromDelivery=false){
    if(preview)return toast('请先采纳或放弃预览');
    if(!fromDelivery)cadProject=null;
    const s=JSON.parse(snap());
    const isReady=Cad.ready(s);
    const incomplete=Cad.needsReview(s);
    const power=s.design.points.length,controls=D.controls(s).count;
    dialog('CAD 会审底图',`<div class="dialog-content fields cad-dialog">
      <div class="cad-meta"><b>DXF 2007</b><span>模型空间 · 1:1 · 毫米</span></div>
      <p>供设计师和电气专业人员继续核图。导出墙和门窗、家具与设备的占地外框，点号可与交付清单对应。</p>
      <p class="subtle">${s.furniture.length} 件物件　·　${power} 处点位　·　${controls} 组开关控制</p>
      <div class="cad-layers">
        <p><b>A</b> 墙与开口、房间名称。可打开房间边界和选材图层。</p>
        <p><b>I</b> 家具、固定设施与设备。名称图层默认关闭。</p>
        <p><b>E</b> 点位、编号与开关控制虚线。实际布线需另行设计。</p>
      </div>
      <p class="subtle">CAD 点位对应清单的 X、−Y，清单取整至毫米。可用图下方 1000 mm 标尺核对。DXF 含空间和物件名称，不含原图、聊天、报价与现场备注。</p>
      <div class="caveat">${!isReady?'还没有标定实际长度的墙体，请返回画布确认墙线和比例。':(incomplete?'墙体、开口或房间待核对，图纸会标明草稿。':'')+'仅用于会审。施工前须现场复尺并另出专业图纸。'}</div>
      ${isReady?`<label class="cad-package"><input type="checkbox" data-cad-zip aria-label="随交付包下载" ${includeCad()?'checked':''}>
        <span><b>随交付包下载</b><small>包内另含图纸、需求摘要、报价与现场备注</small></span></label>`:''}
      <div class="dialog-foot"><button class="btn outline" data-return>${fromDelivery?'返回交付中心':'返回画布'}</button>
        ${isReady?`<button class="btn primary" data-cad-download>${icon('download')}${includeCad()?packageLabel():'下载 DXF'}</button>`:''}</div>
    </div>`);
    $('[data-return]').onclick=()=>fromDelivery?refresh(true):closeDialog();
    if(!isReady)return;
    const together=$('[data-cad-zip]'),submit=$('[data-cad-download]');
    together.onchange=()=>{
      cadProject=together.checked?state:null;
      submit.innerHTML=icon('download')+(together.checked?packageLabel():'下载 DXF');
    };
    submit.onclick=async()=>{
      if(together.checked){
        together.disabled=true;
        try{await bundle(submit,true);}finally{together.disabled=false;}
        return;
      }
      try{
        const blob=new Blob([Cad.file(s)],{type:'application/dxf'});
        if(download(filename(s)+'-会审底图.dxf',blob,'floorplan.dxf'))toast('已生成 DXF 会审底图');
      }catch(err){notifyError(err);}
    };
  }
  function backup(){
    const blob=new Blob([planFile(JSON.parse(snap()),true)],{type:'application/json;charset=utf-8'});
    if(download(filename(state)+'-可编辑方案.json',blob))toast('已生成本机备份'+(imageRef.imageDataUrl?'，包含原图':''));
  }
  const assets=new Map();
  async function embed(el){
    const path=el.getAttribute('href');
    if(StudioFiles.bundled&&/^data:image\/webp;base64,[a-z\d+/=]+$/i.test(path))return;
    if(!/^\.\/assets\/plan\/\d+-\d+\.webp$/.test(path))throw new Error('无法读取图纸中的家具素材');
    if(!assets.has(path))assets.set(path,fetch(path).then(r=>{if(!r.ok)throw new Error('家具素材未能加载');return r.blob();}).then(imageData));
    try{el.setAttribute('href',await assets.get(path));}catch(e){assets.delete(path);throw e;}
  }
  function prepare(s,layer,box){
    const clone=svg.cloneNode(true),get=q=>clone.querySelector(q);
    const wide=box.w>=box.h,W=Math.round(wide?2800:2800*box.w/box.h),H=Math.round(wide?2800*box.h/box.w:2800);
    clone.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));
    clone.setAttribute('width',W);clone.setAttribute('height',H);
    clone.removeAttribute('class');
    for(const id of ['refBg','gMeasure','gPreview','gChanges','gSel','gGrid'])get('#'+id)?.remove();
    for(const id of ['gLabels','gFurn','gDims'])get('#'+id)?.removeAttribute('display');
    // 删除当前选区的高亮色，保留拆改意向和结构信息。
    for (const w of clone.querySelectorAll('[data-wall]')){
      if(w.getAttribute('stroke')==='#17654f'){
        if(w.getAttribute('fill')==='#e9e3d8')w.setAttribute('stroke','#414844');
        else w.removeAttribute('stroke');
      }
    }
    get('#gPower').innerHTML=layer==='electric'?pointSymbols(s,Math.min(1,850/box.w),false):'';
    if(layer==='electric'){get('#gFurn').setAttribute('opacity','.28');get('#gRooms').setAttribute('opacity','.5');}
    if(layer==='hard')get('#gFurn').remove();
    if(layer==='soft')get('#gDims').remove();
    get('#gLabels').innerHTML=roomLabelsFor(s,layer,850/box.w);
    const pad=box.w*.035;
    const title=document.createElementNS('http://www.w3.org/2000/svg','g');
    const status=!D.isMeasured(s)?'未标定 · 尺寸不可用':s.design.dirty||s.design.review?'草稿待核对':'设计沟通图 · 现场复核';
    title.innerHTML=`<text x="${box.x+pad*.35}" y="${box.y+pad*.56}" font-size="${pad*.38}" fill="#145744" font-weight="600">间序 / ${layerNames[layer]}</text><text x="${box.x+box.w-pad*.35}" y="${box.y+pad*.56}" font-size="${pad*.28}" text-anchor="end" fill="#485b52">${status}</text>`;
    if(layer==='electric'){
      const legend=Object.values(D.kinds).map(v=>v.code+' '+v.name).join('　 ');
      title.innerHTML+=`<text x="${box.x+box.w/2}" y="${box.y+box.h-pad*.32}" font-size="${pad*.31}" text-anchor="middle" fill="#354f47">${legend}　 虚线代表控制关系</text>`;
    }
    clone.appendChild(title);
    return {clone,W,H};
  }
  async function png(plan){
    const {clone,W,H}=plan;
    await Promise.all(Array.from(clone.querySelectorAll('image'),embed));
    return {blob:await rasterizeSvgClone(clone,W,H),stripped:false};
  }
  function drawingBox(){
    const b=BOUNDS(),pad=Math.max(b.w,b.h)*.032;
    return {x:b.x-pad,y:b.y-pad,w:b.w+2*pad,h:b.h+2*pad};
  }
  function onePlan(layer){return png(prepare(state,layer,drawingBox()));}
  function report(s,b,tables,images,withCad=false){
    const date=new Date().toLocaleDateString('zh-CN');
    const title=esc(s.title);
    const page=(title,body)=>`<section><h2>${title}</h2>${body}</section>`;
    const evidence=Brief.review(s).rows.map(r=>[r.label,r.value,r.note,r.attention?'优先核实':'图上参考']);
    const htmlTable=([head,...rows])=>rows.length?table(head,rows.map(row=>`<tr>${row.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('')):'<p>暂无条目</p>';
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · 设计交底书</title>
      <style>*{box-sizing:border-box}body{max-width:1120px;margin:0 auto;padding:5% 4%;font:15px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#22352c}h1{font-size:30px;margin:28px 0 8px}h2{font-size:21px;color:#165d48;border-top:1px solid #bed1c7;padding-top:18px;margin:32px 0 15px}p{margin:8px 0}header{font-size:13px;color:#427464;letter-spacing:1px}aside{padding:16px 22px;margin:22px 0;background:#f3f6f3;border-left:4px solid #26735c}section img{display:block;width:100%;max-height:80vh;object-fit:contain}table{border-collapse:collapse;width:100%;font-size:13px;text-align:left}td,th{border-bottom:1px solid #dde4df;padding:7px;vertical-align:top}tr{break-inside:avoid}th{background:#eff6f1;white-space:nowrap}.table-wrap{overflow:auto}td{overflow-wrap:anywhere}small{color:#61776b}@page{size:A4 landscape;margin:12mm}@media print{body{padding:0;max-width:none;font-size:11pt}body,td,th{print-color-adjust:exact}section{break-before:page}h2{margin:0 0 5mm}section img{max-height:155mm}table{font-size:9pt}.table-wrap{overflow:visible}td,th{padding:4px}}</style></head>
      <body><header>间序　/　设计交底书　·　${date}</header><h1>${title}</h1>
      <p>${s.isSample?'示例项目　':''}${b.ready?'图上净面积 '+fmt(D.totalArea(s))+' ㎡':'面积待核'}　·　${D.usable(s).length} 个空间　·　${s.furniture.length} 件物件　·　${s.design.points.length} 处用电需求</p>
      <p>${esc([s.design.brief.includes(s.design.residents)?'':s.design.residents,s.design.brief].filter(Boolean).join(' · '))}</p><aside>${caveat}<br>结构、拆改、燃气、防水和电路需专业人员到场核实。电路图标示需求位置与控制关系，图上坐标以本项目坐标系为准，X 向右、Y 向下，单位 mm。施工前需另出会审通过的专业图纸。</aside>
      <h2>已列费用　¥${price(b.total)}</h2><p>${Object.entries(b.byGroup).map(([k,v])=>D.groups[k]+' ¥'+price(v)).join('　')}</p>
      <p>${b.remaining==null?'尚未设定目标预算':'目标 '+D.money(s.design.target)+'，'+(b.remaining<0?'超出':'剩余')+' ¥'+price(Math.abs(b.remaining))}</p>
      <p>层高 ${s.design.height} mm，地面损耗 ${s.design.loss}%。${assumptions}</p>
      <p><small>可用浏览器打印为 PDF。导入原始交付 ZIP 或其中的 plan.json 可继续编辑。包内含已采纳的需求摘要、价格与现场备注，不含原始图片和对话历史。</small></p>
      ${withCad?'<p><b>随附 CAD 会审底图</b>　图纸/会审底图.dxf 为 1:1 毫米制。请核对 1000 mm 校核段，点位对应电路需求表的 X、−Y。虚线 E-CONTROL 表示开关控制，实际布线需另行设计。</p>':''}
      ${decisionNotes(s,true)}
      ${page('需求核对',htmlTable([['项目','当前图纸','判断依据和复核内容','提示'],...evidence])+
        '<p><small>以上内容来自本版图纸，尚未核对现场尺寸、同住习惯和实际设备条件。</small></p>'+
        '<h2>待确认事项</h2>'+htmlTable(tables['待确认事项']))}
      ${images.map(([name,url])=>page(name,`<img src="${url}" alt="${name}">`)).join('')}
      ${s.design.points.length?page('分组意向与设备功率',`<p>仅累加已录入的功率，不代表回路负荷。分组和设备参数请在电路会审时核对。</p>`+
        htmlTable([['分组意向','点位编号','功率已填 / 总数','已填功率之和'],...groupRows(s)])):''}
      ${Object.entries(tables).filter(([name])=>name!=='待确认事项').map(([name,rows])=>page(name,htmlTable(rows))).join('')}</body></html>`;
  }
  async function bundle(button,withCad=false){
    if(exporting)return toast('正在生成交付包，请稍候');
    if(preview)return toast('请先采纳或放弃预览');
    const original=button.innerHTML;
    exporting=true;
    button.disabled=true;button.textContent='正在整理图纸…';
    try{
      const s=JSON.parse(snap()),b=D.budget(s),tables=reports(s,b);
      const files=[{name:'plan.json',data:planFile(s,false)}];
      if(withCad)files.push({name:'图纸/会审底图.dxf',data:Cad.file(s)});
      for(const [name,rows] of Object.entries(tables))files.push({name:'清单/'+name+'.csv',data:csv(rows)});
      const box=drawingBox();
      const plans=s.geometry.walls.length?['layout','electric','hard','soft'].map(layer=>[layerNames[layer],prepare(s,layer,box)]):[];
      const images=[];
      for(const [name,plan] of plans){
        button.textContent='生成'+name+'图…';
        const {blob}=await png(plan);
        images.push([name,await imageData(blob)]);
        files.push({name:'图纸/'+name+'.png',data:blob});
      }
      files.push({name:'设计交底书.html',data:report(s,b,tables,images,withCad)});
      const archive=await ZipStore.build(files);
      if(download(filename(s)+(withCad?'-设计交付包-含CAD.zip':'-设计交付包.zip'),archive))toast('交付包已生成，含 '+files.length+' 份文件');
    }catch(e){console.error(e);toast('交付包生成失败，可先保存可编辑副本');}
    finally{
      exporting=false;button.disabled=false;button.innerHTML=original;
      // 导出期间用户可能已经切到另一页，旧按钮已移除。
      const current=$('[data-export="zip"]');
      if(current&&current!==button){
        current.disabled=false;
        current.innerHTML=icon('download')+packageLabel();
      }
    }
  }
  return {open,points,purchases,reviewStep,backup,cad,onePlan,reports,groupRows,csv,report,planFile};
})();
function renderPlanPngBlob(){return Delivery.onePlan(currentLayer);}
