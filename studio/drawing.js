/* 画布只渲染活动快照。图层、选区和辅助标记不会写进交付图。 */
'use strict';
const icon=name=>`<i aria-hidden="true" data-icon="${esc(name)}"></i>`;
const all=(selector,parent=document)=>Array.from(parent.querySelectorAll(selector));
const controls=(items,current)=>items.map(([value,label])=>`<option value="${esc(value)}"${value===current?' selected':''}>${esc(label)}</option>`).join('');
const catalogItems=LIB.flatMap((cat,ci)=>cat.items.map((it,ii)=>({it,key:ci+'-'+ii,ci,ii})));
const shoppingSteps=['待选购','已选定','已下单','已到货','已验收','利旧'];
let panelKey='',category=-1,pointKind='outlet';

function assetFor(f){
  return catalogItems.filter(o=>o.it[0]===f.type)
    .sort((a,b)=>Math.abs(a.it[2]-f.w)-Math.abs(b.it[2]-f.w))[0];
}
function renderFurn(){
  const group=$('#gFurn');
  group.setAttribute('display',ui.layers.furn?'inline':'none');
  group.innerHTML=furnitureMarkup(state);
}
function furnitureMarkup(s,prefix=''){
  const filters=new Map();
  const html=s.furniture.map(f=>{
    const o=assetFor(f);
    let filter='';
    if(o && f.color!==o.it[4] && /^#[a-f\d]{6}$/i.test(f.color)){
      const key=prefix+'tone-'+f.color.slice(1);
      if(!filters.has(key)){
        const matrix=hex2rgb(f.color).map(channel=>[.24,.45,.10,0,channel/255*.89-.46].join(' ')).join(' ');
        filters.set(key,`<filter id="${key}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${matrix} 0 0 0 1 0"/></filter>`);
      }
      filter=`filter="url(#${key})"`;
    }
    const bounds=`x="${-f.w/2}" y="${-f.d/2}" width="${f.w}" height="${f.d}"`;
    const drawing=o?`<image href="${StudioFiles.url('./assets/plan/'+o.key+'.webp')}" ${bounds} ${filter} preserveAspectRatio="none"/>`:furnSVG(f.type,f.w,f.d,f.color);
    return `<g data-fid="${esc(f.id)}" transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})"><title>${esc(nm(f.name))} · ${Math.round(f.w)} × ${Math.round(f.d)} mm</title><rect ${bounds} fill="transparent"/>${drawing}</g>`;
  }).join('');
  return `<defs>${[...filters.values()].join('')}</defs>`+html;
}

function calibrationEdge(){
  const w=WALLS.slice().sort((a,b)=>WallWorkbench.wallSegLen(b)-WallWorkbench.wallSegLen(a))[0];
  return w?WallWorkbench.wallCenterline(w):null;
}
function pointSymbols(s,scale,interactive){
  const pts=s.design.points;
  const radius=pointRadius(scale);
  const links=pts.map(p=>{
    const l=p.kind==='switch'&&pts.find(q=>q.kind==='light'&&q.id===p.controls);
    if(!l)return '';
    return `<path d="M${p.x} ${p.y}L${l.x} ${l.y}" fill="none" stroke="#157a68" stroke-width="${radius*.12}" stroke-dasharray="${radius*.45} ${radius*.36}" pointer-events="none"/>`;
  }).join('');
  return links+pts.map(p=>{
    const focus=interactive&&(preview?.override||preview?.options[preview.index]?.focus||ui.sel);
    const spec=Design.kinds[p.kind],selected=focus?.kind==='point'&&(focus.id===p.id||focus.link===p.id||focus.ids?.includes(p.id));
    return `<g data-pt="${esc(p.id)}" transform="translate(${p.x} ${p.y})">
      <title>${esc(p.code+' · '+spec.name+' · '+p.group+(p.note?' · '+p.note:''))}</title>
      ${selected?`<circle r="${radius*1.32}" fill="none" stroke="#062f23" stroke-width="${radius*.12}"/>`:''}
      <circle r="${radius}" stroke="#fff" stroke-width="${radius*.12}" fill="${spec.color}"/>
      <text y="${radius*.25}" text-anchor="middle" font-size="${radius*(p.code.length>3?.64:.78)}" font-family="Arial,sans-serif" font-weight="bold" fill="#fff">${esc(p.code)}</text></g>`;
  }).join('');
}
function previewMarks(){
  const option=preview?.options[preview.index];
  if(!option)return new Set();
  const marked=new Set(option.highlights);
  // 整屋方案的平面只突出家具，保留与新增家具直接关联的少量点位。
  const pts=state.design.points.filter(p=>marked.has(p.id));
  if(pts.length>6||currentLayer==='hard'||currentLayer==='soft'){
    const local=pts.filter(p=>p.itemId&&marked.has(p.itemId));
    for(const p of pts)if(currentLayer!=='layout'||local.length>6||!local.includes(p))marked.delete(p.id);
  }
  return marked;
}
function routeOverlay(){
  const routes=Circulation.audit(state,true);
  if(!routes.length)return '';
  const lines=routes.map(result=>{
    // 以可行的折线示意，多个门口重合的路段只描一次。
    const d=result.paths.map(path=>'M'+path.map(p=>p.join(',')).join('L')).join('');
    const inks=result.pass?'#116f56':'#b44b27';
    const marks=result.doors.map(door=>`<circle cx="${door.cx}" cy="${door.cy}" r="${Math.min(155,5.5/view.s)}" fill="${inks}" stroke="white" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`).join('');
    return `<g stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="${d}" stroke="${inks}" stroke-width="${Circulation.side}" stroke-opacity=".13"/>
      <path d="${d}" stroke="white" stroke-width="4.5" vector-effect="non-scaling-stroke"/>
      <path d="${d}" stroke="${inks}" stroke-width="2.3" stroke-dasharray="7 5" vector-effect="non-scaling-stroke"/>${marks}</g>`;
  }).join('');
  return `<g pointer-events="none">${lines}</g>`;
}
function drawOverlay(){
  const option=preview?.options[preview.index];
  const active=previewMarks();
  const electric=currentLayer==='electric'||ui.layers.power;
  const k=1/view.s;
  $('#gPower').innerHTML=electric||option?pointSymbols(state,view.s,true):'';
  if(option&&!electric){
    all('#gPower [data-pt]').forEach(el=>{if(!active.has(el.dataset.pt))el.remove();});
    all('#gPower > path').forEach(el=>el.remove());
  }
  let delta='';
  if(option&&currentLayer!=='hard'&&ui.layers.furn){
    for(const f of state.furniture){
      if(!active.has(f.id))continue;
      delta+=`<rect x="${-f.w/2-40}" y="${-f.d/2-40}" rx="50" width="${f.w+80}" height="${f.d+80}" transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})" fill="#38a17d" fill-opacity=".10" stroke="#087854" stroke-width="${1.8*k}"/>`;
    }
    for(const f of preview.base.furniture){
      if(getF(f.id))continue;
      delta+=`<rect x="${-f.w/2}" y="${-f.d/2}" width="${f.w}" height="${f.d}" transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})" fill="#df8654" fill-opacity=".09" stroke="#b85023" stroke-width="${2*k}" stroke-dasharray="${5*k} ${3*k}"/>`;
    }
  }
  // 需求核对定位的是预览里的同一件家具，切换候选后随选区一起清除。
  const focused=preview?.override?.kind==='furn'&&getF(preview.override.id);
  if(focused&&currentLayer!=='hard'){
    const f=focused,pad=6*k;
    delta+=`<rect x="${-f.w/2-pad}" y="${-f.d/2-pad}" width="${f.w+2*pad}" height="${f.d+2*pad}" rx="${7*k}" transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})" fill="#17654f" fill-opacity=".12" stroke="#074b36" stroke-width="${2.5*k}"/>`;
  }
  const linked=electric&&(focused||(ui.sel?.kind==='furn'&&getF(ui.sel.id)));
  if(linked)for(const p of state.design.points.filter(p=>p.itemId===linked.id)){
    delta+=`<circle cx="${p.x}" cy="${p.y}" r="${pointRadius(view.s)+2*k}" fill="none" stroke="#07583e" stroke-width="${1.5*k}" stroke-dasharray="${3*k} ${2*k}"/>`;
  }
  const line=!Design.isMeasured(state)&&ui.tool!=='calibrate'&&calibrationEdge();
  if(line){
    const {a,b}=line;
    delta+=`<path d="M${a.x} ${a.y}L${b.x} ${b.y}" fill="none" stroke="#0c9773" stroke-width="${k*5}"/>`;
    for(const p of [a,b])delta+=`<circle cx="${p.x}" cy="${p.y}" r="${k*6}" fill="#0c8061" stroke="#fff" stroke-width="${k*2}"/>`;
  }
  if(ui.layers.routes&&currentLayer==='layout')delta+=routeOverlay();
  $('#gChanges').innerHTML=delta;
}
function updatePointLink(pt){
  if(!pt)return;
  const f=getF(pt.itemId);
  if(f)Object.assign(pt,{anchorX:f.cx,anchorY:f.cy,anchorRot:f.rot});
  else delete pt.itemId;
}
function placeManualPoint(p){
  if(!Design.roomAt(state,p.x,p.y))return toast('请在房间内添加点位');
  const pt=Design.point(state,pointKind,p.x,p.y);
  mutate(()=>state.design.points.push(pt));
  setTool('select');
  select({kind:'point',id:pt.id});
}
function selectionLabel(){
  const sel=ui.sel;
  if(!sel)return '';
  if(sel.kind==='room')return state.rooms[sel.id]?.name;
  if(sel.kind==='furn'){
    const f=getF(sel.id);
    return f?.locked?f.name+' · 已锁定':f?.name;
  }
  if(sel.kind==='wall')return '墙段 '+(+sel.id.slice(1)+1);
  const pt=state.design.points.find(p=>p.id===sel.id);
  return pt?pt.code+' '+Design.kinds[pt.kind].name:'';
}
function selectedRoom(){
  const id=ui.sel?.id;
  if(!id)return null;
  if(ui.sel.kind==='room')return ROOMS.find(r=>r.id===id);
  const f=getF(id),p=state.design.points.find(p=>p.id===id);
  return f?Design.roomAt(state,f.cx,f.cy):p?Design.roomAt(state,p.x,p.y):null;
}
function renderPanel(){
  const sel=ui.sel,label=selectionLabel(),room=selectedRoom();
  const fab=$('#fab'),tag=$('#selectionTag');
  const small=(act,sym,title)=>`<button class="icon-btn" data-action="${act}" title="${title}" aria-label="${title}">${icon(sym)}</button>`;
  const focus=preview?.override||preview?.options[preview.index]?.focus;
  const target=focus?.kind==='point'?(focus.ids?.length>1?focus.ids.length+' 处点位':state.design.points.find(p=>p.id===focus.id)?.code):
    focus?.kind==='furn'?getF(focus.id)?.name:focus?.kind==='room'?state.rooms[focus.id]?.name:null;
  $('#scope span').textContent=target||(sel?.kind==='point'?label:room?Design.roomName(state,room):'全屋');
  tag.innerHTML=sel&&!preview?`<span>${icon('mouse-pointer-2')}${esc(label)}${small('deselect','x','取消选中')}</span>`:'';
  if(!sel||preview||!label){
    fab.innerHTML='';
    if(panelKey==='properties')closeDrawers();
    return;
  }
  const info=sel.kind==='room'&&Design.isMeasured(state)&&!state.design.dirty?' · '+fmt(area(room.poly))+' ㎡':'';
  fab.innerHTML=`<strong>${esc(label+info)}</strong><button data-drawer="properties">${icon('sliders-horizontal')}属性</button>
    ${sel.kind==='furn'?small('rotate','rotate-cw','旋转 90°')+small('copy','copy','复制家具'):''}
    ${sel.kind!=='room'?small('remove','trash-2','删除选中'):''}
    ${small('deselect','x','取消选择')}`;
  if(panelKey==='properties')renderProperties();
}
function renderProperties(){
  const el=$('#panel'), {kind,id}=ui.sel;
  const line=Design.budget(state).lines.find(l=>l.id===`${kind==='point'?'point':'item'}-${id}`);
  const field=(key,title,value,type='text',attrs='')=>`<label>${title}<input data-prop="${key}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
  const manual=line&&Object.hasOwn(state.design.prices,line.id);
  const price=line?field('rate',manual?'手填单价（元）':'参考单价（元）',line.price,'number','min="0" max="9999999" step="0.01"'):'';
  const selectBox=(key,label,data,val)=>`<label>${label}<select data-prop="${key}">${controls(data,val)}</select></label>`;
  let obj;
  if(kind==='furn'){
    obj=getF(id);
    const reference=Design.itemRate(obj);
    const warning=Design.needsQuote(line)?'<p class="subtle warning">当前单价为零，请核实是否免购置费。</p>':'';
    const reset=manual&&reference?`<button type="button" class="textbtn" data-restore-item>恢复参考价 ${Design.money(reference)}</button>`:'';
    el.innerHTML=furnPanel(obj)+`<section class="fields"><h4>采购</h4>${field('spec','型号 / 备注',obj.spec)}${price}${reset}${selectBox('status','采购状态',shoppingSteps.map(x=>[x,x]),obj.status)}${warning}</section>`;
    bindFurnPanel(obj);
    const resetBtn=el.querySelector('[data-restore-item]');
    if(resetBtn)resetBtn.onclick=()=>mutate(()=>{delete state.design.prices[line.id];});
  }else if(kind==='room'){
    obj=state.rooms[id];
    const r=ROOMS.find(r=>r.id===id);
    el.innerHTML=`<div class="fields">${field('name','空间名称',obj.name,'text','maxlength="32"')}
      <p class="subtle">${Design.isMeasured(state)&&!state.design.dirty?`净面积 ${fmt(area(r.poly))} ㎡ · 周长 ${fmt(perim(r.poly))} m`:'比例或边界待确认'}</p>
      ${selectBox('mat','地面',Object.entries(MATS).map(([k,v])=>[k,v.name+' · ¥'+v.price+'/㎡']),obj.mat)}
      ${selectBox('wall','墙面',WALL_FINISHES.map(w=>[w.id,w.name]),obj.wall)}
      ${field('wallArea','净墙面积（㎡，留空按周长估算）',obj.wallArea,'number','step=".01" min="0"')}
      ${selectBox('ceiling','顶面',Object.entries(Design.ceilings).map(([k,v])=>[k,v.name]),obj.ceiling||'paint')}
      <button class="btn outline" data-action="budget">查看材料费用</button></div>`;
  }else if(kind==='point'){
    obj=state.design.points.find(p=>p.id===id);
    const lamps=state.design.points.filter(p=>p.kind==='light').map(p=>[p.id,p.code+' · '+Design.roomName(state,Design.roomAt(state,p.x,p.y))]);
    const things=state.furniture.map(f=>[f.id,f.name+' · '+Design.roomName(state,Design.roomAt(state,f.cx,f.cy))]);
    el.innerHTML=`<div class="fields"><h4>${esc(obj.code)} · ${esc(Design.roomName(state,selectedRoom()))}</h4>
      ${selectBox('kind','需求类型',Object.entries(Design.kinds).map(([k,v])=>[k,v.name]),obj.kind)}
      <div class="form">${field('x','X（mm）',Math.round(obj.x),'number')}${field('y','Y（mm）',Math.round(obj.y),'number')}
      ${field('height','距地（mm）',obj.height,'number','min="0" max="20000"')}${field('watts','设备功率（W）',obj.watts,'number','min="0"')}</div>
      ${field('group','用电分组 / 回路意向',obj.group)}
      ${obj.kind==='switch'?selectBox('controls','控制灯位',[['','待定'],...lamps],obj.controls):''}
      ${selectBox('itemId','关联物件',[['','无'],...things],obj.itemId)}
      ${field('note','现场备注',obj.note)}${price}
      <p class="subtle">高度、回路和安装条件需电气专业人员确认。</p></div>`;
  }else{
    const w=WALLS[+id.slice(1)];
    el.innerHTML=`<div class="fields"><h4>${esc(selectionLabel())}</h4><p>${Design.isMeasured(state)?Math.round(WallWorkbench.wallSegLen(w))+' mm':'待标定'} · ${({b:'图示承重墙',e:'外围护墙',low:'矮墙',n:'普通墙段'})[w[4]]}</p>
      <button class="btn outline" data-action="retrace">重画此段</button>
      <button class="btn outline" data-action="demolish">${state.demolished.includes(id)?'取消拆改意向':'标记拆改意向'}</button>
      <p class="subtle">承重性质依据现场和原始结构图鉴定。</p></div>`;
  }
  all('[data-prop]',el).forEach(input=>input.onchange=()=>{
    if(!input.checkValidity()){input.reportValidity();return;}
    const key=input.dataset.prop;
    const val=input.type==='number'?input.value===''?null:+input.value:input.value.trim().slice(0,180);
    if(['name','group','x','y'].includes(key)&&(val===''||val==null))return renderProperties();
    mutate(()=>{
      if(key==='rate'){
        if(val==null)delete state.design.prices[line.id];
        else state.design.prices[line.id]=val;
        return;
      }
      obj[key]=val;
      if(kind==='room'&&['mat','wall','ceiling'].includes(key)){
        delete state.design.prices[({mat:'floor-',wall:'wall-',ceiling:'ceil-'})[key]+id];
      }
      if(kind==='point'){
        if(key==='kind'){
          obj.code=Design.point(state,val,obj.x,obj.y).code;
          obj.group=Design.kinds[val].group;
          delete obj.controls;
          delete state.design.prices['point-'+id];
        }
        if(key==='kind'||key==='itemId'&&val)delete obj.reserveType;
        if(['itemId','x','y'].includes(key))updatePointLink(obj);
      }
    });
  });
}
function drawer(key){
  if(preview&&key!=='scene'&&key!==null)return toast('请先采纳或放弃预览');
  key=({panel:'properties',lib:'items'})[key]||key;
  if(key==='properties'&&!ui.sel)return toast('先选中一个房间、物件或点位');
  panelKey=key||'';
  $('#tray').hidden=!key;
  all('[data-tray]').forEach(el=>el.hidden=el.dataset.tray!==key);
  all('button[data-drawer]').forEach(el=>el.classList.toggle('on',el.dataset.drawer===key));
  if(!key)return;
  $('#trayTitle').textContent=({build:'户型与墙体',items:'家具与设备',electric:'添加用电点位',layers:'图层与比例',properties:'精调属性',scene:'3D 视角'})[key];
  if(key==='properties')renderProperties();
  if(key==='electric'){
    $('#pointTools').innerHTML=`<div class="toolset">${Object.entries(Design.kinds).map(([k,s])=>`<button data-kind="${k}"><b class="dot-code" style="background:${s.color}">${s.code}</b>${s.name}</button>`).join('')}</div><p class="subtle">先选需求类型，再点图中的位置。虚线表示开关与灯位的控制关系。</p>
    <button class="btn primary wide" data-prompt="根据家具规划全屋电路">自动规划全屋电路</button><button class="btn outline wide" data-action="electric-list">查看点位清单</button>`;
  }
}
function closeDrawers(){drawer(null);}
function buildLib(){
  const term=$('#search').value.trim();
  $('#itemCats').innerHTML=['全部',...LIB.map(c=>c.cat)].map((name,i)=>`<button data-category="${i-1}" class="${category===i-1?'on':''}">${esc(nm(name))}</button>`).join('');
  $('#lib').innerHTML=catalogItems.filter(o=>(category<0||o.ci===category)&&(!term||nm(o.it[1]).includes(term)||o.it[1].includes(term)))
    .map(({key,it,ci,ii})=>`<button class="item" data-key="${ci}:${ii}" title="${esc(nm(it[1]))} · ${it[2]} × ${it[3]} mm"><img loading="lazy" draggable="false" src="${StudioFiles.url('./assets/items/'+key+'.webp')}" alt=""><span>${esc(nm(it[1]))}</span></button>`).join('')||'<p class="subtle">没有匹配的家具</p>';
}
$('#search').oninput=()=>{category=-1;buildLib();};
$('#itemCats').onclick=e=>{
  const b=e.target.closest('[data-category]');
  if(!b)return;
  category=+b.dataset.category;$('#search').value='';buildLib();
};
$('#lib').addEventListener('pointerdown',e=>{
  const el=e.target.closest('.item');
  if(!el||e.button!==0||preview)return;
  libDrag={el,id:e.pointerId,sx:e.clientX,sy:e.clientY,it:itemOf(el),ghost:null};
});
$('#lib').addEventListener('click',e=>{
  const el=e.target.closest('.item');
  if(!el||e.detail!==0||preview)return;
  libDrag={id:-1,el,it:itemOf(el)};
  endLibDrag({pointerId:-1},true);
});
