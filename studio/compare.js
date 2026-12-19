/* 只读的并排比较。两张图复用当前墙窗与绘图函数，始终使用相同的观察范围。 */
const Compare=(()=>{
  const D=Design;
  const basis=pair=>pair.reference?{furniture:pair.reference}:pair.base;
  const primary=o=>o.state.furniture.find(f=>o.focus?.kind==='furn'&&f.id===o.focus.id)||
    o.state.furniture.find(f=>o.highlights.includes(f.id)&&['desk','bed','sofa','table','wardrobe','bookshelf'].includes(f.type));
  function capacity(options){
    const homes=options.map(o=>D.living(o.state));
    if(!homes.some(h=>h.missing))return null;
    const [a,b]=homes;
    const headline='按 '+a.count+' 人常住，A 约 '+a.places+' 个床位，B 约 '+b.places+' 个。';
    if(a.missing&&b.missing)return {headline,reason:'两版都缺床位，请先确定能否兼用其他房间，再核对分房和用餐安排。'};
    const choice=a.missing?1:0,letter=choice?'B':'A';
    const s=options[choice].state;
    const study=homes[choice].beds.map(f=>D.roomName(s,D.roomAt(s,f.cx,f.cy))).find(name=>/书房/.test(name));
    const enough=letter+' 的床位数量够用，'+(choice?'A':'B')+' 还差 '+(a.missing||b.missing)+' 个。';
    const caveat=study?study+'需要兼作卧室，请确认隐私和作息。':'请确认分房和同住安排。';
    const budget=D.budget(s).remaining;
    return {headline,reason:enough+caveat+(budget<0?letter+' 已超预算 '+D.money(-budget)+'。':'')};
  }
  // 取舍来自两份实际图纸。调换 A/B 的次序后，结论仍跟随家具、床位和费用。
  function priorities(pair){
    const options=pair.options;
    if(options.length!==2)return [];
    const items=[],plans=options.map(o=>o.state),homes=plans.map(s=>D.living(s));
    const offer=(key,index,label,reason)=>items.push({key,index,label,reason});
    const study=plans.map(s=>D.usable(s).filter(r=>/书房/.test(D.roomName(s,r))));
    const inStudy=(i,f)=>D.roomAt(plans[i],f.cx,f.cy)?.id===study[i][0]?.id;
    if(study.every(list=>list.length===1)&&study[0][0].id===study[1][0].id){
      const beds=homes.map((h,i)=>h.beds.filter(f=>inStudy(i,f)));
      const free=beds.findIndex(list=>!list.length);
      if(free>=0&&beds[1-free].length&&plans[free].furniture.some(f=>f.type==='desk'&&inStudy(free,f)))
        offer('study',free,'保留独立书房','书房保留书桌，不放床。');
    }
    if(homes[0].count&&homes[0].count===homes[1].count&&!!homes[0].missing!==!!homes[1].missing){
      const i=homes[0].missing?1:0,home=homes[i],extra=home.beds.find(f=>inStudy(i,f));
      offer('beds',i,'优先保证床位','按床宽估算约有 '+home.places+' 个床位。'+
        (extra?'书房兼作卧室，床宽 '+Math.round(extra.w)+' mm，请确认隐私和作息。':'分房和同住安排还要确认。'));
    }
    const desks=options.map(primary);
    if(desks.every(f=>f?.type==='desk')&&desks[0].w!==desks[1].w){
      const i=desks[0].w>desks[1].w?0:1;
      const room=(f,j)=>D.roomAt(plans[j],f.cx,f.cy)?.id;
      if(room(desks[0],0)&&room(desks[0],0)===room(desks[1],1))
        offer('desk',i,'桌面更宽','书桌长 '+desks[i].w+' mm，比另一版多 '+D.amount(desks[i].w-desks[1].w)+' mm。');
    }
    const cabinets=(basis(pair)?.furniture||[]).filter(f=>f.type==='tvstand').map(original=>{
      const values=plans.map(s=>s.furniture.find(f=>f.id===original.id&&f.type==='tvstand'));
      const kept=values.map(f=>f&&f.w===original.w&&f.d===original.d);
      if(values.every(Boolean)&&kept[0]!==kept[1])return {original,index:kept[0]?0:1};
    }).filter(Boolean);
    if(cabinets.length===1){
      const {original,index}=cabinets[0];
      offer('cabinet',index,'保留电视柜','这版沿用 '+original.w+' mm 的电视柜尺寸。');
    }
    const [a,b]=options.map(o=>o.placement);
    if(a?.sinkId&&a.sinkId===b?.sinkId&&a.name===b.name&&a.distance&&b.distance&&+a.distance!==+b.distance){
      const i=+a.distance<+b.distance?0:1,item=options[i].placement;
      offer('sink',i,'离水槽更近',item.name+'到水槽的图上中心距约 '+item.distance+' m，实际走管另核。');
    }
    const prices=options.map(o=>o.price);
    if(prices[0]!==prices[1]){
      const i=prices[0]<prices[1]?0:1;
      offer('price',i,'优先省钱','已列费用约 '+D.money(prices[i])+'，施工人工、拆改与运费另计。');
    }
    return items;
  }
  function preference(pair,key){
    if(!key||pair.options.length!==2)return null;
    const list=priorities(pair),options=pair.options;
    const requested=key.match(/^beds-(\d+)$/);
    let choice=list.find(v=>v.key===key);
    if(requested){
      const need=+requested[1],places=options.map(o=>D.living(o.state).places);
      if(!need)return null;
      const meets=places.map(n=>n>=need);
      if(meets[0]===meets[1])return {text:'按床宽估算，A 约 '+places[0]+' 个床位，B 约 '+places[1]+' 个。'+
        (meets[0]?'两版都达到 '+need+' 个床位，仍需确认分房安排。':'两版都不到 '+need+' 个床位。可以换一个空间试排，或明确更改常住人数。')};
      const index=meets[0]?0:1;
      choice=list.find(v=>v.key==='beds'&&v.index===index)||{index,reason:'按床宽估算约有 '+places[index]+' 个床位，请确认分房安排。'};
    }
    if(key==='single'||key==='studyBed'){
      const beds=options.map(o=>D.living(o.state).beds.filter(f=>key==='single'?f.w<1500:/书房/.test(D.roomName(o.state,D.roomAt(o.state,f.cx,f.cy)))));
      if(!!beds[0].length===!!beds[1].length)return {text:(beds[0].length?'两版都列了':'两版都没列')+(key==='single'?'单人床。':'书房里的床。')+'请先核对分房和同住安排。'};
      const index=beds[0].length?0:1,f=beds[index][0],s=options[index].state;
      const room=D.roomName(s,D.roomAt(s,f.cx,f.cy));
      choice={index,reason:(/书房/.test(room)?room+'兼作卧室，':room+'里')+'有一张 '+Math.round(f.w)+' mm 宽的床。请核对实际作息和私密性。'};
    }
    if(!choice){
      if(key==='price')return {text:'两版已列费用相同，不能靠价格区分。'+difference(options,basis(pair))};
      if(key==='beds')return {text:capacity(options)?.reason||'请核对两版的床宽和分房安排，仅凭床位数还不能区分。'};
      return null;
    }
    const {index,reason}=choice,option=options[index],home=D.living(option.state);
    const delta=D.amount(option.price-options[1-index].price),gap=D.budget(option.state).remaining;
    const risk=home.missing?'按 '+home.count+' 人常住，还差 '+home.missing+' 个床位。':
      gap<0?'已列费用仍超预算 '+D.money(-gap)+'。':option.warnings.find(w=>/电视柜|电视与沙发|净空|通道|开门/.test(w))||'';
    const diff=delta?'比另一版'+(delta>0?'多':'少')+' ¥'+Math.abs(delta).toLocaleString('zh-CN',{maximumFractionDigits:2})+'。':'两版已列费用相同。';
    return {index,text:'先看方案 '+(index?'B':'A')+'，尚未采纳。'+reason+diff+(risk?'\n'+risk:'')};
  }

  // 从同一张原图核实留用条件。尺寸符合只表示可以利旧，要求原位时还要对照中心和朝向。
  function cabinetMatch(base,s,fixed){
    const originals=base.furniture.filter(f=>f.type==='tvstand');
    return !!originals.length&&originals.every(f=>{
      const now=s.furniture.find(it=>it.type==='tvstand'&&it.id===f.id);
      return now&&now.w===f.w&&now.d===f.d&&(!fixed||now.cx===f.cx&&now.cy===f.cy&&now.rot===f.rot);
    });
  }
  function resolvePreference(pair,text){
    const reuse=Intent.reuseRequest(pair.base,text);
    const edit=reuse?.type==='tvstand'&&basis(pair)?.furniture.some(f=>f.type==='tvstand')?
      {key:'cabinet',text}:Intent.priorityEdit(text);
    const key=edit?.key||Intent.priority(text);
    if(pair.index==null)return null;
    if(!key)return Intent.priorityParts(text)?{text:'已保留当前图纸，未切换或追加调整。请先单独说最想保留的条件，再补充下一项操作。'}:null;
    let result=preference(pair,key);
    if(key==='fixed'||key==='cabinet'){
      const fixed=key==='fixed';
      const matches=pair.options.map(o=>cabinetMatch(basis(pair),o.state,fixed));
      const match=matches[pair.index]?pair.index:matches.indexOf(true);
      const label=fixed?'保持电视柜原位和尺寸':'沿用原电视柜的尺寸';
      if(match<0){
        const ask='当前提案无法'+label+'。';
        // 只按可重放的双人办公原始需求重新试排。已追加的分支和历史档案不能静默回退。
        if(pair.parent||pair.archived!=null||!pair.request||!pair.base.furniture.some(f=>f.type==='tvstand')||
          !Intent.parse(pair.base,pair.request).tasks.includes('dualOffice'))
          return {text:ask+'已保留当前预览。请回到原方案核对已有物件，或在原方案上注明这个条件后再试排。'};
        const request=pair.request+'，'+(fixed?'电视柜位置不动':'沿用原电视柜');
        if(request.length>600)return {text:ask+'合并条件后超过 600 字，请精简原要求。'};
        const q=Intent.parse(pair.base,request,pair.selection);
        const retry=Planner.proposals(pair.base,q);
        if(!retry.options?.length||!retry.options.every(o=>cabinetMatch(pair.base,o.state,fixed)))
          return {text:ask+'在原图上也没有找到满足这个条件的布置。请核对可挪动的物件。'};
        const detail=retry.options.length===2?difference(retry.options,pair.base):retry.options[0].warnings[0]||'';
        return {retry,text:'我从原图重新试排，'+label+'。'+detail+
          (edit?'\n还未追加第二项要求。确认布局合适后，可点下方继续。':'\n可随时回到上一版预览。'),
          prompts:edit?[edit.text]:[]};
      }
      if(!result||result.index!==match){
        const name=pair.options.length===2?'方案 '+(match?'B':'A'):'本次调整';
        const warn=pair.options[match].warnings.find(t=>/移走|电视柜|电视与沙发/.test(t));
        result={index:match,text:name+'可'+label+'，尚未采纳。'+(warn||'请核对活动空间和电视接口。')};
      }
    }
    if(!result)return edit?{text:'没有找到能明确满足前一项要求的版本。请先核对当前预览，暂未追加改动。'}:null;
    if(!edit){
      if(key==='cabinet'&&result.index!=null){
        const s=pair.options[result.index].state;
        const cabinets=s.furniture.filter(f=>f.type==='tvstand');
        if(cabinets.length===1&&!cabinets[0].locked){
          const row=D.budget(s).lines.find(l=>l.id==='item-'+cabinets[0].id);
          if(row?.cost>0)return {...result,text:result.text+'\n电视柜仍计入 '+D.money(row.cost)+'，可单独调整购置费。',prompts:['电视柜利旧，不计购置费']};
        }
      }
      return result;
    }
    if(result.index==null)return {text:result.text+'请先指定要继续修改的方案。'};
    return {...result,edit:edit.text};
  }

  // 每次都从当前分支读数。只记录已经解释过的主题，不把核对过程写成采纳或验收。
  function nextReview(pair,seen=[]){
    const option=pair.options[pair.index],both=pair.options.length===2;
    if(!option)return {key:'original',text:'现在显示原方案。候选仍保留，选一版再继续核对。',compare:both};
    const s=option.state,rows=Brief.review(s).rows;
    const name=both?'方案 '+(pair.index?'B':'A'):'本次调整';
    const find=id=>rows.find(r=>r.id===id);
    const topics=[];
    const add=(key,data)=>topics.push({key,...data});
    if(both){
      const choices=priorities(pair),oneEach=[0,1].map(i=>choices.find(item=>item.index===i)?.label).filter(Boolean);
      const reason=difference(pair.options,basis(pair));
      add('choices',{text:reason+'\n'+(oneEach.length===2?'你更在意哪一点？点一下就能看对应的图。':'还未采纳，可以对照两版图纸再决定。'),
        prompts:oneEach,compare:true});
    }
    const urgent=rows.filter(row=>row.attention&&row.id!=='electric'&&row.id!=='workPower');
    if(urgent.length){
      const r=urgent[0];
      add('shortfall',{text:name+'先要确认'+r.label+'。'+r.value+'。'+r.note,
        prompts:option.prompts||[],target:r.targets.find(t=>t.layer!=='budget')});
    }
    const living=['sleep','dining','office'].map(find).filter(r=>r&&!r.attention);
    const work=find('workPower'),power=find('electric');
    if(living.length)add('living',{
      text:name+'的图上初筛\n'+living.map(r=>r.label+' · '+r.value).join('\n')+
        (find('sleep')?'\n床位按尺寸估算，同住安排和活动空间仍需确认。':'\n请核对椅后活动空间和设备尺寸。'),
      target:find('office')?.targets[0]||living[0].targets[0]});
    if(work)add('workPower',{text:name+'的工位有 '+work.value+'。'+work.note,target:work.targets[0]});
    if(power)add('electric',{text:name+' · 全屋用电 · '+power.value+'。'+power.note,target:power.targets[0],prompts:[...power.targets.filter(t=>t.filter==='outlet').map(t=>t.label),'查看电路清单']});
    const finish=find('finish');
    if(finish)add('finish',{text:name+'采用'+finish.value+'。'+finish.note,target:finish.targets[0]});
    const soft=find('soft');
    if(soft&&urgent[0]!==soft)add('soft',{text:name+' · 软装物件 · '+soft.value+'。'+soft.note,
      target:soft.targets[0],prompts:['看看软装采购清单']});
    const budget=find('budget');
    if(!budget.attention)add('budget',{text:name+' · '+budget.value+'。'+budget.note,
      prompts:both?['这两版差价怎么算的？']:['看看预算明细']});
    return topics.find(t=>!seen.includes(t.key))||{key:'decision',review:true,
      text:name+'的图上检查已看完，仍未采纳。'+(urgent.length?'请先处理'+urgent.map(r=>r.label).join('、')+'。':'')+
        '可以继续提修改，或在下方明确采纳、放弃预览。'};
  }

  function target(options){
    if(capacity(options))return null;
    if(!options.every(o=>o.focus))return null;
    const rooms=options.map(o=>{
      if(o.focus?.kind==='room')return o.state.geometry.rooms.find(r=>r.id===o.focus.id);
      const f=primary(o);
      return f&&D.roomAt(o.state,f.cx,f.cy);
    });
    return rooms[0]&&rooms.every(r=>r?.id===rooms[0].id)?rooms[0]:null;
  }
  function info(o,pair){
    if(!o.focus&&pair.goal==='整屋设计')return D.usable(o.state).length+' 个空间 · '+o.state.furniture.length+' 件家具与设备 · '+o.state.design.points.length+' 处用电需求';
    const f=primary(o);
    if(f){
      const name=D.roomName(o.state,D.roomAt(o.state,f.cx,f.cy));
      if(o.placement?.distance)return name+' · '+o.placement.name+'与水槽的图上中心距约 '+o.placement.distance+' m';
      return name+' · '+f.name+' '+Math.round(f.w)+' × '+Math.round(f.d)+' mm';
    }
    const style=D.themes[o.state.design.style];
    return style?.label||o.notes[0]||'当前已保存的布置';
  }
  function difference(options,base=basis(preview)){
    const [a,b]=options;
    const housing=capacity(options);
    if(housing)return housing.reason;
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
    if(first?.type==='desk'&&second?.type==='desk'&&first.w!==second.w){
      const i=first.w>second.w?0:1,wide=options[i],small=options[1-i];
      const large=i?'B':'A',short=i?'A':'B';
      const gap=large+' 的桌面多 '+Math.abs(first.w-second.w)+' mm';
      const missing=o=>(base?.furniture||[]).filter(f=>!o.state.furniture.some(p=>p.id===f.id));
      const lost=missing(wide),lostOther=missing(small);
      const common=lost.filter(f=>lostOther.some(other=>f.id===other.id));
      const names=items=>items.map(f=>f.name).join('、');
      if(common.length)return '两版都要移走'+names(common)+'。'+gap+'，请先核对可否移走及椅后通道。';
      const swapped=small.warnings.some(t=>t.includes('电视与沙发换边'));
      const turn=swapped?short+' 将电视和沙发换边，请核对接口位置。':'';
      if(lost.length&&!lostOther.length)return gap+'，需要移走'+names(lost)+'。'+(turn||short+' 保留现有物件，仍需核对调整后的位置。');
      if(lostOther.length&&!lost.length)return gap+'。'+short+' 需要移走'+names(lostOther)+'。';
      const changed=wide.state.furniture.find(f=>f.type==='tvstand'&&small.state.furniture.some(g=>g.id===f.id&&f.w<g.w));
      if(changed)return gap+'，电视柜缩短到 '+changed.w+' mm。'+(turn||'请确认柜体尺寸和接口位置。');
      return gap+'。'+(turn||'请核对椅后通道和操作空间。');
    }
    const style=options.map(o=>D.themes[o.state.design.style]?.name);
    if(style.every(Boolean)&&style[0]!==style[1])return 'A 采用'+style[0]+'，B 采用'+style[1]+'。先比较主要空间，再核对选材和采购费用。';
    if(over.every(Boolean))return '两版已列费用都超过了目标，可以继续调整用材，或补充可利旧的家具。';
    return '两版保留相同的房间边界。可以选择更接近你生活习惯的一版，继续调整。';
  }
  // 预览可以连续追加。先解释刚才这一步，再区分选中的 A/B 与从未更改的原方案。
  function costSteps(pair){
    const selected=pair.options[pair.index];
    if(!selected)return [];
    const now=D.budget(selected.state),steps=[];
    function add(key,name,s){
      const before=D.budget(s);
      const groups=Object.entries(D.groups).map(([k,label])=>[label,D.amount(now.byGroup[k]-before.byGroup[k])]).filter(([,v])=>v);
      steps.push({key,name,from:before.total,to:now.total,diff:D.amount(now.total-before.total),groups});
    }
    for(let p=pair.parent;p;p=p.parent){
      const source=p.options[p.index];
      if(!source)break;
      if(p.options.length===2){
        const key=p.index?'B':'A';
        add(key,'方案 '+key,source.state);
        break;
      }
      if(p===pair.parent)add('last','上一版',source.state);
    }
    add('base','原方案',pair.base);
    return steps;
  }
  function costReason(pair,reference=''){
    if(reference==='variants'&&pair.options.length!==2){
      let branch=pair.parent;
      while(branch&&branch.options.length!==2)branch=branch.parent;
      return branch?'当时两版的差价，未计入后续追加。\n'+costReason(branch):'这次只有一个调整方案。可以查看与原方案的费用变化。';
    }
    const dual=pair.options.length===2&&!['base','last'].includes(reference);
    const target=pair.options[pair.index??0];
    if(!dual&&!target)return '正在查看原方案。请先切换到要比较的预览。';
    const steps=!dual?costSteps({...pair,index:pair.index??0}):[];
    const key=reference||steps[0]?.key;
    let previous=pair.base,label='原方案';
    if(!dual&&key==='last'&&pair.parent?.options[pair.parent.index]){
      previous=pair.parent.options[pair.parent.index].state;label=steps[0].name;
    }else if(!dual&&(key==='A'||key==='B')){
      let branch=pair.parent;
      while(branch&&branch.options.length!==2)branch=branch.parent;
      if(!branch)return '这条预览没有可对照的方案 '+key+'。可查看与原方案的费用变化。';
      previous=branch.options[key==='A'?0:1].state;
      label='方案 '+key;
    }
    const variants=dual?pair.options.map(o=>o.state):[previous,target.state];
    const names=dual?['A','B']:[label,'调整后'];
    const [a,b]=variants.map(D.budget);
    const totals=new Map();
    // 两版新物件的 ID 不同。按空间 ID、品类配对，尺寸变化或同价换款不再显示成一次拆除和一次购入。
    for(const [i,budget] of [a,b].entries()){
      const s=variants[i],keys=new Map();
      for(const f of s.furniture)keys.set('item-'+f.id,['item',D.roomAt(s,f.cx,f.cy)?.id,f.type]);
      for(const p of s.design.points)keys.set('point-'+p.id,['point',D.roomAt(s,p.x,p.y)?.id,p.kind]);
      for(const l of budget.lines){
        const k=JSON.stringify([l.group,keys.get(l.id)||l.id]);
        if(!totals.has(k))totals.set(k,{room:l.room,labels:new Set(),values:[0,0]});
        const entry=totals.get(k);
        entry.labels.add(l.name);
        entry.values[i]=D.amount(entry.values[i]+l.cost);
      }
    }
    const lines=[...totals.values()].map(t=>({values:t.values,label:t.room+' · '+[...t.labels].join(' / '),diff:D.amount(t.values[1]-t.values[0])}))
      .filter(t=>t.diff).sort((x,y)=>Math.abs(y.diff)-Math.abs(x.diff));
    const money=v=>'¥'+Math.abs(v).toLocaleString('zh-CN',{maximumFractionDigits:2});
    const diff=D.amount(b.total-a.total);
    const text=[diff?names[1]+(dual?' 比 ':'比')+names[0]+' '+(diff>0?'多 ':'少 ')+money(diff)+'。':names[0]+' 与 '+names[1]+' 的已列费用相同。'];
    for(const row of lines.slice(0,4)){
      text.push(row.label+'　'+money(row.values[0])+' → '+money(row.values[1])+'，'+(row.diff>0?'增加 ':'减少 ')+money(row.diff)+'。');
    }
    if(lines.length>4){
      const rest=D.amount(lines.slice(4).reduce((sum,l)=>sum+l.diff,0));
      text.push('其余 '+(lines.length-4)+' 项合计'+(rest?(rest>0?'增加 ':'减少 ')+money(rest):'持平')+'。');
    }
    for(const step of steps){
      if(step.name===label)continue;
      text.push('相对'+step.name+'，已列费用'+(step.diff?(step.diff>0?'增加 ':'减少 ')+money(step.diff):'持平')+'。');
    }
    if(dual&&pair.options.every(o=>primary(o)?.type==='desk')&&lines.some(row=>row.label.includes('书桌')))
      text.push('书桌按 1.2 m 标准桌参考价折算。'+(pair.options.some(o=>o.warnings.some(t=>t.includes('电视柜')))?'电视柜按件计价，更换柜体和迁移接口的实际费用还需询价。':''));
    else text.push('仅比较已列项目，施工人工和运费等另核。');
    return text.join('\n');
  }
  function advice(pair){
    if(pair.options.length!==2)return D.living(pair.options[0].state).warnings[0]||'目前有一版可供预览。可以查看原方案和本版的费用差异，或提出希望保留的物件。';
    const housing=capacity(pair.options);
    if(housing)return housing.headline+housing.reason+'\n'+costReason(pair);
    const fits=pair.options.every(o=>!(D.budget(o.state).remaining<0));
    const desks=pair.options.map(primary);
    if(fits&&desks.every(f=>f?.type==='desk')&&desks[0].w!==desks[1].w){
      const i=desks[0].w>desks[1].w?0:1,desk=desks[i];
      return '如果每天都要并排办公，可先看 '+(i?'B':'A')+'，桌面宽 '+desk.w+' mm、深 '+desk.d+' mm。'+
        difference(pair.options,basis(pair))+'\n'+costReason(pair);
    }
    return difference(pair.options,basis(pair))+'\n'+costReason(pair);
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
      if(f.locked||f.status==='利旧')continue;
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
  function show(layer='layout',zoom=true,history=null){
    const pair=history||preview;
    if(!pair||pair.options.length!==2)return;
    const {options}=pair,focus=target(options);
    const room=zoom&&focus;
    const housing=capacity(options),summary=difference(options,basis(pair));
    const cells=options.map((o,i)=>{
      const b=D.budget(o.state),letter=optionLetter(i);
      const warn=o.warnings.find(w=>/床位初筛|用餐提醒|电视柜|电视与沙发|未标出门洞|开门|通道|屏幕|净空|移走|未找到|厅内|待定位|堆叠/.test(w));
      const pts=o.state.design.points.filter(p=>!room||D.roomAt(o.state,p.x,p.y)?.id===room.id);
      const body=layer==='electric'?(room?D.roomName(o.state,room):'全屋')+' · '+pts.length+' 处需求 · '+pts.filter(p=>p.kind==='switch'&&p.controls).length+' 组开关控制':
        layer==='hard'?room?D.roomName(o.state,room)+' · '+MATS[o.state.rooms[room.id].mat].name+' · '+(WALL_FINISHES.find(w=>w.id===o.state.rooms[room.id].wall)?.name||'墙面待定'):'硬装已列费用 '+D.money(b.byGroup.hard)+' · '+D.usable(o.state).length+' 个空间':info(o,pair);
      const continuing=history?(i===history.chosen?'回到当前方案':'预览方案 '+letter):'继续调整方案 '+letter;
      const primary=history?i!==history.chosen:pair.index===i;
      return `<article>
        <div class="vs-line"><h3><span>${letter}</span>${esc(o.title)}</h3><strong>${D.money(o.price)}</strong></div>
        <div class="vs-figure">${drawing(o,i,room,layer)}</div>
        <div class="vs-notes"><strong>${esc(body)}</strong>
          <p class="${warn?'warning':''}">${esc(warn||o.notes.find(n=>n!==body&&!n.startsWith('风格')&&!n.startsWith('目标')&&!n.includes(' · 目标'))||'可回到画布继续微调。')}</p>
        </div>
        ${history?.readOnly?'':`<button class="btn ${primary?'primary':'outline'}" data-continue="${i}">${continuing}${icon('arrow-right')}</button>`}
        ${!history&&options[0].state.design.style&&options[1].state.design.style&&options[0].state.design.style!==options[1].state.design.style?
          `<button class="textbtn vs-mix" data-mix="${i}">${letter} 的布局 + ${optionLetter(1-i)} 的风格</button>`:''}
      </article>`;
    });
    const diff=Math.abs(options[0].price-options[1].price);
    const lower=options[0].price<options[1].price?'A':'B';
    const cheaper=housing?housing.headline:diff?'方案 '+lower+' 少 '+D.money(diff):'两版已列费用相同';
    const title=history?'上次比选 · '+(history.adjusted?'调整前':'当时采纳 '+optionLetter(history.chosen)):'并排对比';
    dialog(title,`<div class="vs-wrap">
      <div class="vs-toolbar"><div class="pills">${['layout','electric','hard'].map(key=>`<button data-compare-layer="${key}" class="${layer===key?'on':''}">${layerNames[key]}</button>`).join('')}</div>
        ${focus?`<button class="textbtn" data-compare-zoom>${icon('scan')}${room?'查看全屋':'聚焦'+esc(D.roomName(options[0].state,focus))}</button>`:''}</div>
      ${history?.readOnly?'<p class="warning vs-archived">'+(history.adjusted?'以下是追加调整之前的两版，仅供对照。':'项目已有修改，仅展示当时的图纸和费用。')+'当前方案与现场记录保持不变。</p>':''}
      <div class="vs-pair">${cells.join('')}</div>
      <div class="vs-why">${icon('sparkles')}<div><strong>${cheaper}</strong>　${esc(summary)}</div></div></div>`,true);
    all('[data-compare-layer]').forEach(btn=>btn.onclick=()=>show(btn.dataset.compareLayer,zoom,history));
    const toggle=$('[data-compare-zoom]');
    if(toggle)toggle.onclick=()=>show(layer,!zoom,history);
    all('[data-mix]').forEach(btn=>btn.onclick=()=>{
      const i=+btn.dataset.mix;
      closeDialog();submitGoal(optionLetter(i)+' 的布局，配 '+optionLetter(1-i)+' 的风格');
    });
    all('[data-continue]').forEach(btn=>btn.onclick=()=>{
      closeDialog();
      if(history)return previewArchive(history,+btn.dataset.continue,layer);
      showOption(+btn.dataset.continue);changeLayer(layer);$('#request').focus();
    });
  }
  return {show,capacity,priorities,preference,resolvePreference,nextReview,difference,costSteps,costReason,advice,blend};
})();
