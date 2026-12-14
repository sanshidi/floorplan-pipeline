/* 只读的并排比较。两张图复用当前墙窗与绘图函数，始终使用相同的观察范围。 */
const Compare=(()=>{
  const D=Design;
  const primary=o=>o.state.furniture.find(f=>o.focus?.kind==='furn'&&f.id===o.focus.id)||
    o.state.furniture.find(f=>o.highlights.includes(f.id)&&['desk','bed','sofa','table','wardrobe','bookshelf'].includes(f.type));
  function target(options){
    if(!options.every(o=>o.focus))return null;
    const rooms=options.map(o=>{
      if(o.focus?.kind==='room')return o.state.geometry.rooms.find(r=>r.id===o.focus.id);
      const f=primary(o);
      return f&&D.roomAt(o.state,f.cx,f.cy);
    });
    return rooms[0]&&rooms.every(r=>r?.id===rooms[0].id)?rooms[0]:null;
  }
  function info(o){
    if(!o.focus&&preview.goal==='整屋设计')return D.usable(o.state).length+' 个空间 · '+o.state.furniture.length+' 件家具与设备 · '+o.state.design.points.length+' 处用电需求';
    const f=primary(o);
    if(f){
      const name=D.roomName(o.state,D.roomAt(o.state,f.cx,f.cy));
      if(o.placement?.distance)return name+' · '+o.placement.name+'与水槽的图上中心距约 '+o.placement.distance+' m';
      return name+' · '+f.name+' '+Math.round(f.w)+' × '+Math.round(f.d)+' mm';
    }
    const style=D.themes[o.state.design.style];
    return style?.label||o.notes[0]||'当前已保存的布置';
  }
  function difference(options,base=preview.base){
    const [a,b]=options;
    const first=primary(a),second=primary(b);
    const over=options.map(o=>D.budget(o.state).remaining<0);
    if(over[0]!==over[1])return '按当前已列费用，只有方案 '+(over[0]?'B':'A')+' 在目标预算内。还需预留未报价项目的费用。';
    if(a.placement&&b.placement){
      const x=a.placement,y=b.placement;
      if(x.distance&&y.distance&&x.distance!==y.distance){
        const nearer=+x.distance<+y.distance?'A':'B';
        const gap=Math.abs(x.distance-y.distance).toFixed(2);
        return '想缩短从水槽到'+x.name+'的距离，可优先核对 '+nearer+'，图上相差约 '+gap+' m。中心距不代表实际走管长度。';
      }
      return '方案 A 把'+x.name+'放在'+x.side+'，方案 B 放在'+y.side+'。先核对开门时的操作空间和接入条件。';
    }
    const tvWidth=o=>o.state.furniture.find(f=>f.type==='tvstand'&&o.highlights.includes(f.id))?.w;
    if(tvWidth(a)&&tvWidth(b)&&tvWidth(a)<tvWidth(b)&&first&&second){
      return 'A 多出 '+(first.w-second.w)+' mm 桌面，需要更换电视柜。B 保留原柜，电视换到对面，需核对接口位置。';
    }
    if(first&&second&&first.type==='desk'&&second.type==='desk'&&first.w>second.w){
      const spare=first.w-second.w;
      const delta=options.map(o=>base.furniture.find(f=>o.state.furniture.some(p=>p.id===f.id&&(p.cx!==f.cx||p.cy!==f.cy))));
      const shift=delta[1]&&!delta[0]?'，需要调整'+delta[1].name+'的位置':'';
      return '需要更宽的桌面可以选 A。B 的桌面短 '+spare+' mm'+shift+'。';
    }
    const style=options.map(o=>D.themes[o.state.design.style]?.name);
    if(style.every(Boolean)&&style[0]!==style[1])return 'A 采用'+style[0]+'，B 采用'+style[1]+'。先比较主要空间，再核对选材和采购费用。';
    if(over.every(Boolean))return '两版已列费用都超过了目标，可以继续调整用材，或补充可利旧的家具。';
    return '两版保留相同的房间边界。可以选择更接近你生活习惯的一版，继续调整。';
  }
  function costReason(pair){
    const dual=pair.options.length===2;
    const variants=dual?pair.options.map(o=>o.state):[pair.base,pair.options[0].state];
    const names=dual?['A','B']:['原方案','调整后'];
    const [a,b]=variants.map(D.budget);
    const totals=new Map();
    // 新物件在两个方案的 ID 不同，按房间、项目名称和分类对齐，包含所有明细的单价改动。
    for(const [i,budget] of [a,b].entries())for(const l of budget.lines){
      const k=JSON.stringify([l.group,l.room,l.name]);
      if(!totals.has(k))totals.set(k,{label:l.room+' · '+l.name,values:[0,0]});
      const entry=totals.get(k);
      entry.values[i]=D.amount(entry.values[i]+l.cost);
    }
    const lines=[...totals.values()].map(t=>({...t,diff:D.amount(t.values[1]-t.values[0])}))
      .filter(t=>t.diff).sort((x,y)=>Math.abs(y.diff)-Math.abs(x.diff));
    const money=v=>'¥'+Math.abs(v).toLocaleString('zh-CN',{maximumFractionDigits:2});
    const diff=D.amount(b.total-a.total);
    const text=[diff?names[1]+' 比 '+names[0]+' '+(diff>0?'多 ':'少 ')+money(diff)+'。':names[0]+' 与 '+names[1]+' 的已列费用相同。'];
    for(const row of lines.slice(0,3)){
      text.push(row.label+'　'+money(row.values[0])+' → '+money(row.values[1])+'，'+(row.diff>0?'增加 ':'减少 ')+money(row.diff)+'。');
    }
    if(lines.length>3)text.push('另有 '+(lines.length-3)+' 项差异，明细按同一空间的同名项目合计。');
    if(dual&&pair.options.every(o=>primary(o)?.type==='desk')&&lines.some(row=>row.label.includes('书桌')))
      text.push('书桌按 1.2 m 标准桌参考价折算。'+(pair.options.some(o=>o.warnings.some(t=>t.includes('电视柜')))?'电视柜按件计价，更换柜体和迁移接口的实际费用还需询价。':''));
    else text.push('仅比较已列项目，施工人工和运费等另核。');
    return text.join('\n');
  }
  function advice(pair){
    if(pair.options.length!==2)return '目前只有一版满足条件。可以查看原方案和本版的费用差异，或提出希望保留的物件。';
    const [a,b]=pair.options;
    const amount=pair.options.map(o=>D.budget(o.state).remaining);
    if(amount.some(v=>v<0))return difference(pair.options,pair.base)+'\n'+costReason(pair);
    const [first,second]=pair.options.map(primary);
    if(first?.type==='desk'&&second?.type==='desk'&&first.w>second.w){
      const retained=b.notes.some(t=>t.includes('电视柜'))&&a.warnings.some(t=>t.includes('电视柜'));
      return '如果每天都要并排办公，我倾向 A。桌面宽 '+first.w+' mm、深 '+first.d+' mm，比 B 多 '+(first.w-second.w)+' mm 宽度。'+
        (retained?'如果想沿用电视柜，优先看 B，先确认对面的电视接口和反光。':'偏重活动空间时，可以选桌面更短的 B。')+
        '\n'+costReason(pair);
    }
    return difference(pair.options,pair.base)+'\n'+costReason(pair);
  }

  // 以一版的几何、物件与关联点位为准，只取另一版的材料或配色。重新计价，禁止复制另一版的坐标和验收状态。
  function blend(pair,request){
    const base=pair.options[request.layout],look=pair.options[request.look];
    if(!base||!look)return {ask:'需要同时有 A、B 两套预览才能组合。可以先回到上一版预览。'};
    const s=D.clone(base.state),other=look.state;
    if(JSON.stringify(s.geometry)!==JSON.stringify(other.geometry))return {ask:'两版墙体或房间边界不同，暂不能直接组合。'};
    const colors=!/硬装|面材|选材/.test(request.part),finishes=!/配色|色调/.test(request.part);
    const ids=new Set(base.highlights);
    let changed=0;
    if(finishes)for(const r of s.geometry.rooms){
      for(const [key,prefix] of [['mat','floor-'],['wall','wall-'],['ceiling','ceil-']]){
        const info=s.rooms[r.id],source=other.rooms[r.id];
        if(info[key]===source[key])continue;
        info[key]=source[key];
        const line=prefix+r.id;
        if(Object.hasOwn(other.design.prices,line))s.design.prices[line]=other.design.prices[line];
        else delete s.design.prices[line];
        changed++;
      }
    }
    if(colors)for(const f of s.furniture){
      if(f.locked)continue;
      const src=other.furniture.find(v=>v.id===f.id)||
        other.furniture.find(v=>v.type===f.type&&D.roomAt(other,v.cx,v.cy)?.id===D.roomAt(s,f.cx,f.cy)?.id);
      if(src&&src.color!==f.color){
        f.color=src.color;ids.add(f.id);changed++;
      }
    }
    const label=i=>i?'B':'A',title=label(request.layout)+' 的布局 · '+label(request.look)+' 的'+request.part;
    if(!changed)return {ask:'两版的'+request.part+'已经一致，布局和点位保持原样。'};
    s.design.style=colors&&finishes?other.design.style:'';
    s.design.lastGoal=title;
    const notes=['沿用 '+label(request.layout)+' 的家具尺寸、位置和点位，采用 '+label(request.look)+' 的'+request.part+'。'];
    if(s.design.style)notes.push('风格 · '+D.themes[s.design.style].name);
    const warnings=base.warnings.filter(w=>!w.startsWith('已列'));
    const b=D.budget(s);
    if(b.remaining<0)warnings.push('已列费用仍超预算 '+D.money(-b.remaining)+'，还需核实未列项目。');
    return {options:[{state:s,title,highlights:[...ids],focus:base.focus,notes,warnings,price:b.total,layer:'layout'}],
      goal:'组合方案',request:title,original:pair.original};
  }
  function deviceLabels(o,room,scale){
    if(!o.placement)return '';
    const ids=new Set(o.highlights);
    return o.state.furniture.map(f=>{
      const sink=f.id===o.placement.sinkId;
      if(!sink&&!(D.appliances.has(f.type)&&ids.has(f.id)))return '';
      if(D.roomAt(o.state,f.cx,f.cy)?.id!==room.id)return '';
      const name=sink?'水槽':f.type==='ovencol'?'蒸烤箱':f.name;
      const font=Math.min(14/scale,Math.max(92,Math.min(f.w,f.d)/(name.length+1)));
      const w=(name.length+.8)*font,h=font*1.65;
      return `<g transform="translate(${f.cx} ${f.cy})" aria-label="${esc(name)}"><g class="device-tag">
        <rect x="${-w/2}" y="${-h/2}" width="${w}" height="${h}" rx="${font*.42}" fill="${sink?'#536265':'#185d4b'}"/>
        <text y="${font*.35}" fill="white" font-size="${font}" font-weight="600" text-anchor="middle">${esc(name)}</text>
      </g></g>`;
    }).join('');
  }
  function drawing(o,index,room,layer){
    const s=o.state,allBounds=WallWorkbench.bboxOfWalls(s.geometry.walls);
    const [x,y,u,v]=room?D.bounds(room.poly):[allBounds.x,allBounds.y,allBounds.x+allBounds.w,allBounds.y+allBounds.h];
    const pad=Math.max(u-x,v-y)*(room?.045:.014);
    const scale=450/(u-x+2*pad),marks=new Set(o.highlights);
    const outlines=layer==='layout'?s.furniture.filter(f=>marks.has(f.id)).map(f=>
      `<rect x="${-f.w/2-24}" y="${-f.d/2-24}" width="${f.w+48}" height="${f.d+48}" rx="34"
        transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})" stroke="#13664e" stroke-width="1.8" vector-effect="non-scaling-stroke" fill="#38a17d" fill-opacity=".08"/>`).join(''):'';
    const points=room?s.design.points.filter(p=>D.roomAt(s,p.x,p.y)?.id===room.id):s.design.points;
    const plan=`<g opacity="${layer==='electric'?.45:1}">${roomMarkup(s)}</g>
      ${layer==='hard'?'':`<g opacity="${layer==='electric'?.22:1}">${furnitureMarkup(s,'option'+index+'-')}</g>`}
      ${$('#gWalls').innerHTML}${$('#gOpen').innerHTML}${outlines}
      ${room?layer==='layout'?deviceLabels(o,room,Math.min(scale,330/(v-y+2*pad))):'':roomLabelsFor(s,layer,scale)}
      ${layer==='electric'?pointSymbols({design:{points}},scale,false):''}`;
    // 截取单个空间时不展示相邻房间的整片内容。
    return `<svg role="img" aria-label="方案 ${optionLetter(index)} 的${layerNames[layer]}" viewBox="${x-pad} ${y-pad} ${u-x+pad*2} ${v-y+pad*2}">
      <svg x="${x-pad}" y="${y-pad}" width="${u-x+pad*2}" height="${v-y+pad*2}" viewBox="${x-pad} ${y-pad} ${u-x+pad*2} ${v-y+pad*2}" overflow="hidden">${plan}</svg>
    </svg>`;
  }
  function show(layer='layout',zoom=true){
    if(!preview||preview.options.length!==2)return;
    const {options}=preview,focus=target(options);
    const room=zoom&&focus;
    const summary=difference(options);
    const cells=options.map((o,i)=>{
      const b=D.budget(o.state),letter=optionLetter(i);
      const warn=o.warnings.find(w=>/电视柜|电视与沙发|未标出门洞|开门|通道|屏幕|净空|移走|未找到|厅内|待定位|堆叠/.test(w));
      const pts=o.state.design.points.filter(p=>!room||D.roomAt(o.state,p.x,p.y)?.id===room.id);
      const body=layer==='electric'?(room?D.roomName(o.state,room):'全屋')+' · '+pts.length+' 处需求 · '+pts.filter(p=>p.kind==='switch'&&p.controls).length+' 组开关控制':
        layer==='hard'?room?D.roomName(o.state,room)+' · '+MATS[o.state.rooms[room.id].mat].name+' · '+(WALL_FINISHES.find(w=>w.id===o.state.rooms[room.id].wall)?.name||'墙面待定'):'硬装已列费用 '+D.money(b.byGroup.hard)+' · '+D.usable(o.state).length+' 个空间':info(o);
      return `<article>
        <div class="vs-line"><h3><span>${letter}</span>${esc(o.title)}</h3><strong>${D.money(o.price)}</strong></div>
        <div class="vs-figure">${drawing(o,i,room,layer)}</div>
        <div class="vs-notes"><strong>${esc(body)}</strong>
          <p class="${warn?'warning':''}">${esc(warn||o.notes.find(n=>n!==body&&!n.startsWith('风格')&&!n.startsWith('目标')&&!n.includes(' · 目标'))||'可回到画布继续微调。')}</p>
        </div>
        <button class="btn ${preview.index===i?'primary':'outline'}" data-continue="${i}">继续调整方案 ${letter}${icon('arrow-right')}</button>
        ${options[0].state.design.style&&options[1].state.design.style&&options[0].state.design.style!==options[1].state.design.style?
          `<button class="textbtn vs-mix" data-mix="${i}">${letter} 的布局 + ${optionLetter(1-i)} 的风格</button>`:''}
      </article>`;
    });
    const diff=Math.abs(options[0].price-options[1].price);
    const lower=options[0].price<options[1].price?'A':'B';
    const cheaper=diff?'方案 '+lower+' 少 '+D.money(diff):'两版已列费用相同';
    dialog('并排对比',`<div class="vs-wrap">
      <div class="vs-toolbar"><div class="pills">${['layout','electric','hard'].map(key=>`<button data-compare-layer="${key}" class="${layer===key?'on':''}">${layerNames[key]}</button>`).join('')}</div>
        ${focus?`<button class="textbtn" data-compare-zoom>${icon('scan')}${room?'查看全屋':'聚焦'+esc(D.roomName(preview.options[0].state,focus))}</button>`:''}</div>
      <div class="vs-pair">${cells.join('')}</div>
      <div class="vs-why">${icon('sparkles')}<div><strong>${cheaper}</strong>　${esc(summary)}</div></div></div>`,true);
    all('[data-compare-layer]').forEach(btn=>btn.onclick=()=>show(btn.dataset.compareLayer,zoom));
    const toggle=$('[data-compare-zoom]');
    if(toggle)toggle.onclick=()=>show(layer,!zoom);
    all('[data-mix]').forEach(btn=>btn.onclick=()=>{
      const i=+btn.dataset.mix;
      closeDialog();submitGoal(optionLetter(i)+' 的布局，配 '+optionLetter(1-i)+' 的风格');
    });
    all('[data-continue]').forEach(btn=>btn.onclick=()=>{
      closeDialog();showOption(+btn.dataset.continue);changeLayer(layer);$('#request').focus();
    });
  }
  return {show,difference,costReason,advice,blend};
})();
