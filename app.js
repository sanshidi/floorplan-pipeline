/* 间序 · 对话和直接操作共用项目、撤销栈和持久化服务。 */
'use strict';
let jobId=0, pending=false, engineModel='', stylePage=0, choiceFollow=null, resumeProject=false;
let lastArchive=null;
const layerNames={layout:'平面布置',electric:'电路需求',hard:'硬装选材',soft:'软装布置','3d':'空间预览'};
const modal=$('#modal');
const DIALOG_BUTTON=`<button class="icon-btn" data-action="close" aria-label="关闭窗口">${icon('x')}</button>`;
function dialog(title,html,wide=false,headerTools=''){
  modal.className=wide?'large':'';
  $('#modalBody').innerHTML=`<header class="dialog-head"><h2 id="modalTitle">${esc(title)}</h2>${headerTools}${DIALOG_BUTTON}</header>${html}`;
  if(!modal.open)modal.showModal();
}
function closeDialog(){if(modal.open)modal.close();}
modal.addEventListener('close',()=>{if(!modal.open)$('#modalBody').replaceChildren();});
modal.addEventListener('click',e=>{if(e.target===modal)modal.close();});
const actionBtn=(name,label,ic='',css='btn outline')=>`<button class="${css}" data-action="${esc(name)}">${ic?icon(ic):''}${esc(label)}</button>`;
function showAssistant(){
  document.body.classList.remove('no-chat');
  $('#sheetToggle').setAttribute('aria-expanded',String(document.body.classList.contains('big-chat')));
}
function syncWorkspace(){
  const layer=is3D()?'3d':currentLayer;
  $('#stage').dataset.layer=layer;
  $('#stage').classList.toggle('preview',!!preview);
  all('#viewSeg [data-view]').forEach(el=>{
    el.classList.toggle('on',el.dataset.view===layer);
    el.setAttribute('aria-pressed',el.dataset.view===layer);
  });
  all('[data-layer]', $('#layers')).forEach(el=>{
    el.classList.toggle('on',!!ui.layers[el.dataset.layer]);
    el.setAttribute('aria-pressed',!!ui.layers[el.dataset.layer]);
  });
  $('#readout').hidden=!Design.isMeasured(state);
  all('#tools button').forEach(b=>b.disabled=!!preview&&b.dataset.tool!=='pan');
  let hint='';
  if(!is3D()&&ui.tool==='select'){
    if(ui.layers.routes&&layer==='layout'){
      hint=actionBtn('hide-routes','门间试走 · '+Circulation.side+' mm　关闭','x','floatbox floating-link');
    }else if(preview){
      const picked=preview.override?.kind==='furn'&&getF(preview.override.id);
      hint=document.body.classList.contains('no-chat')?`<div class="compare floatbox">${variantButtons()}</div>`:
        picked?actionBtn('clear-focus',esc(picked.name)+' · 退出定位','x','floatbox floating-link'):'';
    }else if(state.design.dirty){
      hint=actionBtn('rebuild','墙线已改，重新识别空间','scan','floatbox floating-link');
    }else if(!Design.isMeasured(state)){
      hint=actionBtn('scale',calibrationEdge()?'标定高亮边':'标定图纸','ruler','floatbox floating-link');
    }else if(Openings.pending()){
      hint=actionBtn('openings','核对候选门洞','door-open','floatbox floating-link');
    }else if(state.design.review&&ROOMS.length){
      hint=actionBtn('review','核对空间与用途','scan','floatbox floating-link');
    }else if(layer==='electric'){
      hint=state.design.points.length?`<button class="floatbox legend" data-action="electric-list">${Object.entries(Design.kinds).filter(([key])=>state.design.points.some(p=>p.kind===key)).map(([,v])=>`<span><b style="color:${v.color}">${v.code}</b>${v.name}</span>`).join('')}${icon('chevron-right')}</button>`:
      `<button class="floatbox floating-link" data-prompt="根据家具规划全屋电路">${icon('zap')}根据家具规划电路</button>`;
    }else if(layer==='hard'){
      hint=actionBtn('materials','各空间地墙顶清单','paint-roller','floatbox floating-link');
    }else if(layer==='soft'){
      hint=actionBtn('shopping',state.furniture.length+' 件家具与设备','armchair','floatbox floating-link');
    }
  }
  $('#overlayActions').innerHTML=hint;
  $('#stage').classList.toggle('needs-review',!Design.isMeasured(state)||state.design.review||!!state.design.dirty);
}
async function changeLayer(layer){
  if(!layerNames[layer])return;
  if(switching){queuedLayer=layer;return;}
  closeDrawers();
  if(layer==='3d'){await setView('3d');return;}
  if(is3D())await setView('2d');
  currentLayer=layer;
  if(preview?.override?.kind==='furn'&&layer==='hard'||preview?.override?.kind==='point'&&layer!=='electric'&&!ui.layers.power){
    delete preview.override;fitView();
  }
  if(ui.sel?.kind==='point'&&layer!=='electric'&&!ui.layers.power)ui.sel=null;
  if(ui.sel?.kind==='furn'&&layer==='hard')ui.sel=null;
  if(ui.tool!=='select')setTool('select');
  renderAll();
  if(!chat.length&&!preview)renderChat();
  if(preview)cachePreview();
}
function sampleProject(){
  return {state:Design.init({...defaultState(),isSample:true,title:'三室两厅 · 原木之家',projectId:uid()})};
}
function emptyProject(title='我的新家',placement=TEMPLATE_BOUNDS,underlay=false){
  return Design.init({
    title,projectId:uid(),wallFinish:'warm-white',rooms:{},measures:[],demolished:[],furniture:[],
    geometry:WallWorkbench.packGeometry([],[],{source:underlay?'ai-draft':'custom',refPlacement:placement,openings:{}}),
    design:{knownScale:!underlay,review:underlay}
  });
}
// 连续渲染只暂存最后一次预览。存储失败不动已保存方案，也不阻止继续调整。
let draftWrite=0;
function cachePreview(){
  if(!ready||!preview||pending)return;
  const id=++draftWrite,pair=preview;
  pair.lastView=currentLayer;
  queueMicrotask(async()=>{
    if(draftWrite!==id||preview!==pair)return;
    const ok=await Projects.stash(pair,chat,currentLayer).catch(()=>false);
    if(draftWrite!==id||preview!==pair)return;
    Projects.status(ok?'预览已暂存':'预览未暂存',!ok);
    if(!ok&&!pair.storageWarning){
      pair.storageWarning=true;
      toast('本机存储受限或原项目已更新。本次预览尚未暂存。');
    }
  });
}
function restorePreview(rec,draft){
  Projects.activate(rec);
  preview=draft.pair;
  const o=preview.options[preview.index];
  preview.restored=true;
  chat=draft.chat;resumeProject=false;
  currentLayer=draft.view;
  state=Design.clone(o?.state||preview.base);
  hydrateGeometryFromState();fitView();renderAll();renderChat();
  framePreview();
}
async function openProject(rec){
  if(switching)await viewReady();
  if(is3D())await setView('2d');
  jobId++;pending=false;choiceFollow=null;Annotations.reset();
  if(ready){
    const message=$('#toast');
    message.classList.remove('show');message.textContent='';
  }
  ready=false;preview=null;lastArchive=null;revision++;
  closeDrawers();closeDialog();showAssistant();
  ui.sel=null;ui.selWalls.clear();ui.refOnTop=true;
  Object.assign(ui.layers,{furn:true,labels:true,dims:true,power:false,routes:false,grid:false,bearing:false});
  undoStack.length=redoStack.length=0;
  currentLayer='layout';stylePage=0;
  state=fixState(rec.state);imageRef=Projects.safeUnderlay(rec.image);
  chat=Array.isArray(rec.chat)?rec.chat:[];
  resumeProject=Design.hasWork(state);
  $('#request').value='';
  hydrateGeometryFromState();setTool('select');
  syncRefControls();syncAngleSnapBtn();
  ready=true;
  if(rec.draft){
    const draft=Projects.unpackDraft(state,rec.draft);
    if(draft)return restorePreview(rec,draft);
    toast('上次预览与当前项目不符，已打开正式方案。');
  }
  fitView();renderAll();renderChat();
  const initial=state;
  await save(true);
  if(initial===state&&initial.design.decisions.length){
    const record=await Projects.loadArchive(initial).catch(()=>null);
    if(record&&initial===state&&record.key===Projects.pairKey(state)){
      lastArchive=record;
      if(resumeProject&&!preview)renderChat();
    }
  }
}
function imageData(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error('读取失败，请换一张图片'));
    reader.readAsDataURL(file);
  });
}
function canCarry(){
  return !!(state.isSample&&(preview||state.design.brief||state.design.residents||state.design.target||state.design.style));
}
function drawingDialog(input=$('#request').value,file=null,reset=false){
  const blank=!WALLS.length&&!imageRef.imageDataUrl&&!state.isSample;
  const offered=blank&&!reset?Brief.collect(state.design.pending,input):Brief.forDrawing(state,preview,input,reset);
  dialog('用我的户型图',`<div id="drawingDialog" class="dialog-content fields">
    <p>确认新图的尺寸和房间后，我会按下面的要求重新试排。原项目的家具、点位、价格与现场记录都会留在原处。</p>
    <div class="drawing-brief">
      <label for="drawingWish">新图的设计要求</label>
      <button type="button" data-empty-wish class="textbtn">清空要求</button>
      <textarea rows="4" id="drawingWish" maxlength="600" placeholder="例如一家三口，预算 15 万，喜欢原木，客厅要双人办公">${esc(offered)}</textarea>
      <small class="subtle" data-limit role="status"></small>
    </div>
    <div class="drawing-input">
      <button type="button" data-choose-image aria-label="选择户型图">${icon('image-plus')}<b>选择户型图</b>
        <span>也可拖入或粘贴 · PNG、JPEG、WebP · 最大 20 MB</span></button>
      <input type="file" id="drawingInput" accept="image/jpeg,image/png,image/webp" hidden>
      <div class="row" data-chosen hidden><span></span><button type="button" data-confirm-image class="btn primary">使用这张图</button></div>
    </div>
    <div data-drawing-error role="alert" class="warning" hidden></div>
    ${preview?'<p class="subtle">新图将另存为独立项目。取消可返回继续比较。</p>':''}
    <div class="row wrap"><button type="button" class="textbtn" data-use-demo>用练习图试试</button>
      <div class="flex"></div>${actionBtn('close',preview?'返回预览':'取消')}</div>
  </div>`);
  const root=$('#drawingDialog'),field=$('#drawingWish'),inputFile=$('#drawingInput');
  const choose=$('[data-choose-image]'),confirm=$('[data-confirm-image]'),demo=$('[data-use-demo]');
  const notice=$('[data-drawing-error]'),info=$('[data-limit]');
  const validate=()=>{
    const n=field.value.trim().length;
    info.textContent=n>600?'请精简到 600 字以内（当前 '+n+' 字）':'';
    info.hidden=n<=600;
    for(const b of [choose,confirm,demo])b.disabled=n>600;
    return n<=600;
  };
  validate();field.oninput=validate;
  $('[data-empty-wish]').onclick=()=>{field.value='';validate();field.focus();};
  const use=async(image,practice=false)=>{
    if(!validate()||root.ariaBusy==='true')return;
    root.ariaBusy='true';notice.hidden=true;field.disabled=true;
    const source={root,wish:field.value.trim()};
    try{
      if(practice)await practiceProject(source);
      else await readDrawing(image,null,source);
    }catch(err){
      notice.textContent=err?.message?.startsWith('请选择')?err.message:'没能读取这张图。请换一张清晰的平面图再试。';
      notice.hidden=false;
    }finally{root.ariaBusy='false';field.disabled=false;}
  };
  choose.onclick=()=>inputFile.click();
  inputFile.onchange=()=>{
    const image=inputFile.files[0];inputFile.value='';
    if(image)use(image);
  };
  demo.onclick=()=>use(null,true);
  if(file){
    $('[data-chosen]').hidden=false;
    $('[data-chosen] span').textContent=file.name;
    confirm.onclick=()=>use(file);
  }
  root.addEventListener('drop',e=>{
    const image=e.dataTransfer.files[0];
    if(image){e.preventDefault();e.stopPropagation();$('#dropNotice').hidden=true;use(image);}
  });
  root.addEventListener('paste',e=>{
    const image=Array.from(e.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));
    if(image){e.preventDefault();e.stopPropagation();use(image);}
  });
}
async function readDrawing(file,legacy,source){
  if(file&&(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>20*1024*1024))throw new Error('请选择 20 MB 内的 PNG、JPEG 或 WebP 图片');
  const seq=++jobId;
  const blank=ready&&!legacy&&!source&&!WALLS.length&&!imageRef.imageDataUrl&&!state.isSample;
  const wish=Brief.collect(blank?state.design.pending:'',source?.wish??$('#request').value.trim());
  if(wish.length>600)throw new Error('合并后超过 600 字，请精简要求后再上传');
  if(source&&(!modal.open||!source.root.isConnected))return;
  toast('正在本机读图…');
  const imageDataUrl=legacy?.imageDataUrl||await imageData(file);
  const imageName=legacy?.imageName||file.name;
  const img=await loadImageFromUrl(imageDataUrl,15000);
  if(seq!==jobId||source&&(!modal.open||!source.root.isConnected))return;
  const ratio=12000/Math.max(img.naturalWidth,img.naturalHeight);
  const w=img.naturalWidth*ratio,h=img.naturalHeight*ratio;
  const placement={x:6000-w/2,y:5300-h/2,w,h};
  const s=emptyProject(imageName.replace(/\.[^.]+$/,'')||'我的新家',placement,true);
  const walls=Trace.fromImage(img,placement);
  const rooms=WallWorkbench.findRoomsFromWalls(walls,{minAreaM2:.32});
  s.geometry=WallWorkbench.packGeometry(walls,rooms,{source:'ai-draft',refPlacement:placement,openings:{}});
  const messages=[];
  if(wish){s.design.pending=wish;messages.push({user:true,text:wish});}
  await openProject({state:s,image:{imageName,imageDataUrl,refOpacity:58},chat:messages});
  toast(walls.length?'读图完成，请核对高亮边':'已保留原图，可手动描墙');
}
async function practiceProject(source){
  const seq=++jobId;
  const response=await fetch(StudioFiles.url('./demo-openings.png'));
  if(!response.ok)throw new Error('练习图未加载，请检查本机服务');
  const blob=await response.blob();
  if(seq!==jobId)return;
  await readDrawing(new File([blob],'门洞与空间 · 读图练习.png',{type:'image/png'}),null,source);
}
async function importPlan(file){
  if(preview||pending)return toast('请先完成当前预览或设计请求');
  const zip=/\.zip$/i.test(file.name),before=revision,seq=++jobId;
  if(!zip&&file.size>40*1024*1024)throw new Error('方案文件过大');
  const source=zip?await ZipStore.readPlan(file):await file.text();
  if(seq!==jobId||before!==revision||preview||pending)return toast('当前方案已变化，请重新选择导入文件');
  let data;
  try{data=JSON.parse(source);}catch{throw new Error('请选择包含有效方案的 JSON 或间序交付包 ZIP');}
  const s=Projects.validate(data);
  s.projectId=uid();s.title=s.title.replace(/(?: · 导入副本)+$/,'').slice(0,68)+' · 导入副本';
  await openProject({state:s,image:zip?{}:Projects.safeUnderlay(data.underlay)});
  toast(zip?'已从交付包导入独立副本，按 plan.json 恢复':'已作为独立项目导入');
}
function notifyError(e){toast(e?.message||'这次操作没有完成，原方案已保留');}
for(const [selector,handler] of [['#imageIn',readDrawing],['#fileIn',importPlan]]){
  $(selector).onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    try{await handler(file);}catch(e){notifyError(e);}
  };
}
function receiveFile(file){
  if(!file||modal.open)return;
  if(canCarry()&&file.type.startsWith('image/'))return drawingDialog($('#request').value,file);
  if(preview)return toast('请先采纳或放弃预览');
  (/\.(?:json|zip)$/i.test(file.name)?importPlan:readDrawing)(file).catch(notifyError);
}
document.addEventListener('paste',e=>{
  if(e.target.matches('input,[contenteditable]'))return;
  const f=[...(e.clipboardData?.files||[])].find(f=>f.type.startsWith('image/'));
  if(f){e.preventDefault();receiveFile(f);}
});
document.addEventListener('dragover',e=>{
  if(e.dataTransfer.types.includes('Files')){e.preventDefault();$('#dropNotice').hidden=false;}
});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('#dropNotice').hidden=true;});
document.addEventListener('drop',e=>{
  e.preventDefault();$('#dropNotice').hidden=true;receiveFile(e.dataTransfer.files[0]);
});

function safeApi(){
  if(StudioFiles.bundled)return null;
  let url;
  try{url=new URL(FloorplanAiDraft.apiBase(),location.href);}catch{return null;}
  return ['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&
    ['localhost','127.0.0.1','[::1]'].includes(location.hostname)&&/^https?:$/.test(url.protocol)?url.origin:null;
}
async function designer(payload){
  const api=safeApi();
  if(!api||!allowModel())return null;
  const headers={'Content-Type':'application/json'},key=FloorplanAiDraft.apiKey();
  if(key)headers['X-API-Key']=key;
  try{
    const r=await fetch(api+'/v1/designer',{method:payload?'POST':'GET',headers,redirect:'error',
      signal:AbortSignal.timeout(payload?26000:2800),body:payload?JSON.stringify(payload):undefined});
    if(r.ok)return await r.json();
  }catch{}
  return null;
}
function allowModel(){
  try{return localStorage.getItem('studio-model')!=='off';}catch{return true;}
}
async function checkEngine(){
  const res=await designer();
  engineModel=res?.available?res.model:'';
  $('#engine').textContent=engineModel?'本地模型':'本地规划';
  $('#engine').title=engineModel||'规则规划 · 点击查看设置';
}
async function rerunCV(){
  const api=FloorplanAiDraft.apiBase();
  if(!imageRef.imageDataUrl)return toast('当前项目没有底图');
  if(!confirm('将原图发往 '+api+' 重新识墙。成功后将替换当前墙线与门窗，保留家具和点位供复核。继续吗？'))return;
  const before=snap(),rev=revision;
  const b=$('#wbAiDraft');
  b.disabled=true;
  try{
    const img=await loadImageFromUrl(imageRef.imageDataUrl,12000);
    const res=await FloorplanAiDraft.vectorize({dataUrl:imageRef.imageDataUrl,filename:'drawing.'+imageRef.imageDataUrl.split(/[\/;]/)[1],
      scaleMmPerPx:REF_PLACEMENT.w/img.naturalWidth,onProgress:n=>b.textContent='识墙中 '+Math.round(n)+'%'});
    if(rev!==revision||preview)return toast('项目已变动，未替换原墙线');
    const data=Trace.toWorld(res,REF_PLACEMENT);
    const rooms=data.rooms.length?data.rooms:WallWorkbench.findRoomsFromWalls(data.walls,{openings:[...data.doors,...data.wins]});
    const next=Design.clone(state);
    next.rooms={};next.demolished=[];next.design.dirty=false;next.design.review=true;
    next.geometry=WallWorkbench.packGeometry(data.walls,rooms,{...packGeomMeta(),source:'ai-draft',openings:{doors:data.doors,wins:data.wins}});
    state=Projects.validate(next);hydrateGeometryFromState();
    ui.sel=null;commit(before,{freshGeometry:true});closeDrawers();fitView();renderAll();renderChat();
    toast('新墙线已就绪，请复核房间与开口');
  }finally{b.disabled=false;b.textContent='用识墙服务重新分析';}
}

function rebuild(){
  if(!WALLS.length)return toast('先画出封闭的墙段');
  const next=WallWorkbench.findRoomsFromWalls(WALLS,{openings:[...DOORS,...WINS,...SLIDES],minAreaM2:.32});
  if(!next.length){
    if(!state.design.dirty&&ROOMS.length)mutate(()=>state.design.dirty=true);
    renderChat();return toast('未找到封闭房间，请先补齐墙线');
  }
  const used=new Set();
  next.forEach((r,i)=>{
    const prev=ROOMS.find(o=>!used.has(o.id)&&WallWorkbench.containsPoint(o.poly,...r.at));
    if(prev){r.id=prev.id;r.name=prev.name;r.mat=prev.mat;r.counted=prev.counted;used.add(prev.id);}
    else r.id=uid();
  });
  mutate(()=>{
    ROOMS=next;GEOM_SOURCE='custom';
    syncRoomStateFromROOMS();
    state.design.dirty=false;state.design.review=true;
    persistGeometry();
  });
  closeDrawers();setTool('select');fitView();renderChat();showAssistant();
  toast('重新识别出 '+next.length+' 个空间');
}
function startCalibration(useEdge){
  document.body.classList.remove('big-chat');$('#sheetToggle').setAttribute('aria-expanded','false');
  closeDrawers();select(null);
  $('#calibModeLen').checked=true;
  $('#calibLen').value='';$('#calibArea').value='';
  $('#calibLen').hidden=false;$('#calibArea').hidden=true;
  setTool('calibrate');
  const edge=useEdge&&calibrationEdge();
  if(edge){
    ui.calibA=edge.a;ui.calibB=edge.b;
    $('#calibHint').textContent='请输入高亮边两点之间的真实长度。';
    renderWbPreview();$('#calibLen').focus();
  }
  drawOverlay();
}
$('#calibCancel').onclick=()=>{setTool('select');drawOverlay();};
all('[name=calibMode]').forEach(radio=>radio.onchange=()=>{
  const est=$('#calibModeArea').checked;
  $('#calibLen').hidden=est;$('#calibArea').hidden=!est;
  $('#calibHint').textContent=est?'取矩形对角点并填写对应面积。没有选点时采用整张底图面积，可能有较大误差。':'请选择已知长度的两个端点。';
  ui.calibA=ui.calibB=ui.wbCur=null;
  renderWbPreview();
});
function afterCalibration(){renderChat();showAssistant();}
function reviewSpaces(){
  if(!Design.isMeasured(state))return startCalibration(true);
  if(Openings.pending())return Openings.edit(true);
  if(state.design.dirty||!ROOMS.length)return drawer('build');
  const b=WallWorkbench.bboxOfWalls(WALLS),pad=Math.max(b.w,b.h)*.06;
  const source=imageRef.imageDataUrl?`<image x="${REF_PLACEMENT.x}" y="${REF_PLACEMENT.y}" width="${REF_PLACEMENT.w}" height="${REF_PLACEMENT.h}" opacity=".78" href="${imageRef.imageDataUrl}"/>`:'';
  const proposed=ROOMS.map(r=>/^房间\s*\d+$/.test(Design.roomName(state,r))?Annotations.guess(r):null);
  const outline=ROOMS.map((r,i)=>{
    // 让编号位于房间上方，尽量避开图纸中央原有的用途文字。
    const [x,y,u,v]=Design.bounds(r.poly);
    const radius=Math.min(pad*.48,(u-x)*.22,(v-y)*.22);
    const corner=[x+radius*1.55,y+radius*1.55];
    const [a,c]=WallWorkbench.containsPoint(r.poly,...corner)?corner:r.at||WallWorkbench.centroid(r.poly);
    return `<g data-room-index="${i}"><polygon points="${r.poly.map(p=>p.join(',')).join(' ')}" fill="#127653" fill-opacity=".03" stroke="transparent" stroke-width="${radius*.12}"/>
      <circle cx="${a}" cy="${c}" r="${radius}" fill="#12654f" stroke="white" stroke-width="${radius*.085}"/>
      <text x="${a}" y="${c+radius*.35}" font-size="${radius}" text-anchor="middle" fill="white">${i+1}</text></g>`;
  }).join('');
  const rows=ROOMS.map((r,i)=>`<div class="opening-row"><label for="review-${i}"><b>${i+1}</b>${fmt(area(r.poly))} ㎡${proposed[i]?'<small>图上标注</small>':''}</label>
    <input id="review-${i}" aria-label="空间 ${i+1} 名称" maxlength="32" required value="${esc(proposed[i]||Design.roomName(state,r))}"></div>`).join('');
  dialog('核对空间与用途',`<form id="reviewForm">
    <div class="opening-grid"><div class="opening-canvas"><svg role="img" aria-label="房间边界和对应编号" viewBox="${b.x-pad} ${b.y-pad} ${b.w+2*pad} ${b.h+2*pad}">
      ${source}${$('#gWalls').innerHTML}${$('#gOpen').innerHTML}${outline}</svg></div>
    <div class="opening-list"><p class="subtle">${proposed.some(Boolean)?'已按图中文字预填 '+proposed.filter(Boolean).length+' 个空间。':''}点图中编号核对用途。保留“房间”时，自动布置会按面积暂拟用途。</p>
    ${rows}</div></div>
    <div class="delivery-footer"><span>门窗、管井和墙体性质需现场复核。</span>
      <button type="button" class="btn outline" data-action="correct">继续修墙</button><button class="btn primary">确认空间${state.design.pending?'并继续设计':''}</button></div></form>`,true);
  const marks=all('#reviewForm [data-room-index]');
  all('#reviewForm input').forEach((input,i)=>{
    input.onfocus=()=>marks.forEach((m,k)=>m.classList.toggle('current',i===k));
    marks[i].onclick=()=>{input.focus();input.select();input.scrollIntoView({block:'nearest'});};
  });
  $('#reviewForm').onsubmit=e=>{
    e.preventDefault();
    const names=all('#reviewForm input').map(input=>input.value.trim());
    if(names.some(n=>!n))return toast('请填写空间名称');
    const wish=state.design.pending;
    mutate(()=>{
      ROOMS.forEach((r,i)=>state.rooms[r.id].name=names[i]);
      state.design.review=false;delete state.design.pending;
      GEOM_SOURCE='custom';persistGeometry();
    });
    savePipeline({refVisible:false});syncRefControls();
    closeDialog();fitView();
    reply('已确认 '+Design.usable(state).length+' 个空间，图上净面积合计 '+fmt(Design.totalArea(state))+' ㎡。'+(wish?'我接着处理你刚才的要求。':'现在可以开始布置了。'),wish?[]:['生成全屋布置方案','规划全屋电路']);
    if(wish)submitGoal(wish,{resume:true});
  };
}

/* 交互以当前户型为上下文。只有待确认的方案会占用对比条。 */
function prompts(items,style='quick'){
  return `<div class="${style}">${items.map(item=>{
    const [ic,t,full]=Array.isArray(item)?item:['',item];
    return `<button data-prompt="${esc(full||t)}">${ic?icon(ic):''}<span>${esc(t)}</span>${style==='suggestions'?icon('arrow-up-right'):''}</button>`;
  }).join('')}</div>`;
}
function welcome(){
  const recommendations={
    layout:[['laptop','给客厅加一个双人办公区','客厅增加双人办公区'],['zap','按家具位置规划全屋电路','根据家具位置规划全屋电路'],['wallet','预算控制在 10 万内','帮我把预算控制在 10 万内']],
    hard:[['paint-roller','客厅换成胡桃木地板'],['layers-3','卧室换白墙，保留家具','主卧换白墙，不动家具'],['wallet','看看预算明细']],
    soft:[['book-open','客厅加个阅读角'],['armchair','增加全屋收纳'],['baby','给孩子留一个活动区','客厅增加亲子活动区']],
    electric:[['zap','按家具位置规划全屋电路','根据家具位置规划全屋电路'],['plug-zap','在客厅加两个插座'],['clipboard-check','帮我检查遗漏和冲突']],
    '3d':[['paint-roller','试试现代简约风'],['armchair','全屋增加收纳'],['wallet','看看预算明细']]
  };
  const layer=is3D()?'3d':currentLayer;
  if(state.isSample&&!state.design.decisions.length&&!state.design.target&&!state.design.brief){
    recommendations.layout[0]=['laptop','一家三口，15 万原木风，客厅双人办公','一家三口，预算15万，喜欢原木，客厅要双人办公'];
  }
  const goals=state.isSample||layer!=='layout'?recommendations[layer]:[['panels-top-left','给我两种全屋布置方案','设计一套全屋布置方案'],['zap','根据家具规划全屋电路'],['wallet','看看预算明细']];
  const title=({hard:'想用什么材质？',soft:'家具想怎么摆？',electric:'哪里需要用电？'})[layer]||'想把家设计成什么样？';
  const hint=state.design.brief?esc(state.design.brief).slice(0,128):
    (state.isSample?'这是 '+fmt(Design.totalArea(state),1)+' ㎡ 的三居室示例。':'这张图有 '+Design.usable(state).length+' 个空间，共 '+fmt(Design.totalArea(state),1)+' ㎡。')+'告诉我你和家人的生活习惯，我会在图上试排，算出每种方案的费用。';
  return `<div class="welcome start">
    <div class="start-title"><h1>${title}</h1>${state.isSample?actionBtn('upload','用我的图','image-plus','textbtn'):''}</div>
    <p>${hint}</p>
    <div class="section-head"><h3>风格参考</h3><button data-action="more-styles">${icon('refresh-cw')}换一组</button></div>
    <div class="inspirations">${Object.entries(Design.themes).slice(stylePage*2,stylePage*2+2).map(([k,v])=>
      `<button data-prompt="全屋试试${v.name}风格" title="${esc(v.label)} · 风格参考"><img src="${StudioFiles.url('./assets/room-'+k+'.webp')}" alt="${v.name}风格参考"><span>${v.name}${icon('arrow-up-right')}</span></button>`).join('')}</div>
    <div class="section-head start-label"><h3>也可以从这里开始</h3></div>${prompts(goals,'suggestions')}
    </div>`;
}
function editPending(value=state.design.pending||''){
  dialog('核图后要做的设计',`<form class="dialog-content fields" id="pendingForm">
    <label>设计要求<textarea name="wish" rows="6" maxlength="600" placeholder="比如一家三口，喜欢原木，客厅要双人办公">${esc(value)}</textarea></label>
    <p class="subtle">确认房间后，我会用这里的要求试排。可以随时修改或清空。最多 600 字。</p>
    <div class="dialog-foot"><button type="button" class="btn outline" data-clear-wish>清空内容</button><button class="btn primary">保存要求</button></div>
  </form>`);
  const field=$('#pendingForm textarea');
  $('[data-clear-wish]').onclick=()=>{field.value='';field.focus();};
  $('#pendingForm').onsubmit=e=>{
    e.preventDefault();
    const wish=field.value.trim();
    if(wish.length>600)return toast('请精简到 600 字以内');
    if(wish)state.design.pending=wish;
    else delete state.design.pending;
    closeDialog();renderChat();save();
  };
}
function keepGoal(value){
  const wish=Brief.collect(state.design.pending,value);
  if(wish.length>600){
    reply('合并后超过 600 字，先保留原要求。请精简后再保存。');
    editPending(wish);
    return false;
  }
  if(wish)state.design.pending=wish;
  return true;
}
function guided(){
  const d=state.design;
  const heading=(title,t,buttons)=>`<div class="guide"><h3>${title}</h3><p>${t}</p><div class="row wrap">${buttons}</div></div>`;
  if(!WALLS.length){
    return heading(imageRef.imageDataUrl?'这张图的墙线不够清晰':'从一张户型图开始',imageRef.imageDataUrl?'我保留了底图。可以先标定，再沿着原图补墙。'+(StudioFiles.bundled?'':'也可以选择识墙服务重试。'):'上传图片，或在画布上连续画墙。闭合后我就能识别空间并试排家具。',
      imageRef.imageDataUrl?actionBtn('scale','标定两点','ruler','btn primary')+(StudioFiles.bundled?'':actionBtn('cv','重新分析')):actionBtn('upload','导入户型图','upload','btn primary')+actionBtn('draw','手动画墙'));
  }
  if(!Design.isMeasured(state)){
    const length=Annotations.distance();
    const summary='识别到 '+WALLS.length+' 段墙'+(ROOMS.length?'和 '+ROOMS.length+' 个封闭空间':'')+'。';
    const fact=length?'这条边附近标有 '+length+' mm。请核对它是否对应两个绿点之间的距离。':'请告诉我两个绿点之间的实际长度，比如“6 米”。';
    return heading(length?'高亮的这段墙是 '+length/1000+' 米吗？':'高亮的这段墙有多长？',summary+fact+(d.pending?' 核图后会继续设计。':''),
      (length?`<button class="btn primary" data-prompt="${length} 毫米">按 ${length} mm 标定</button>`:'')+
      actionBtn('scale',length?'修改长度':'填写长度','ruler',length?'btn outline':'btn primary')+actionBtn('custom-scale','自己选两点'))+Annotations.button();
  }
  if(Openings.pending())return heading('这 '+Openings.pending()+' 处缺口是门吗？','按实际尺寸检查了相邻墙线。请对照图中编号，确认门洞、入口和开启方向。'+(d.pending?' 核对后会继续之前的设计。':''),
      actionBtn('openings','核对门洞','door-open','btn primary')+actionBtn('correct','修正墙线'))+Annotations.button();
  if(d.dirty||!ROOMS.length)return heading('先核对房间边界','墙线要闭合才能推算面积。补齐缺口后，请重新识别房间。',actionBtn('rebuild','重新识别','scan','btn primary')+actionBtn('correct','修正墙线'));
  if(d.review)return heading('请核对 '+ROOMS.length+' 个空间','按当前比例估算，图内净面积约 '+fmt(Design.totalArea(state),1)+' ㎡。核对墙线和空间用途后，我会'+(d.pending?'继续刚才的设计。':'开始试排。'),actionBtn('review','核对空间与用途','','btn primary')+actionBtn('correct','修正墙线'))+Annotations.button();
  return '';
}
const optionLetter=i=>String.fromCharCode(65+i);
function variantButtons(withLabels=false){
  if(!preview)return '';
  const benefits=withLabels&&preview.options.length===2?Compare.priorities(preview):[];
  const labels=[0,1].map(i=>benefits.find(v=>v.index===i)?.label);
  const both=labels.every(Boolean);
  return ['原方案',...preview.options.map((o,i)=>preview.options.length===1?'调整后':'方案 '+optionLetter(i))].map((t,i)=>{
    const label=both&&labels[i-1],hint=label?'<small>'+esc(label)+'</small>':'';
    return `<button data-option="${i-1}" class="${preview.index===i-1?'on':''}" aria-pressed="${preview.index===i-1}" aria-label="${t}"${label?' title="'+esc(t+' · '+label)+'"':''}>${t}${hint}</button>`;
  }).join('');
}
function previewDelta(diff){
  return diff?(diff>0?'+':'−')+Design.money(Math.abs(diff)):'费用持平';
}
function costDetail(steps){
  if(!steps.length)return '';
  const row=(label,n)=>`<div><span>${esc(label)}</span><b class="${n>0?'higher':'lower'}">${previewDelta(n)}</b></div>`;
  return steps.map((s,i)=>`<section>${row('较'+s.name+'（'+Design.money(s.from)+'）',s.diff)}
    ${i===0?s.groups.map(([label,n])=>row(label,n)).join(''):''}</section>`).join('');
}
function comparison(){
  const opts=preview.options;
  if(opts.length!==2)return '';
  const deskWidth=o=>o.state.furniture.find(f=>f.type==='desk'&&o.focus?.id===f.id)?.w;
  const width=opts.map(deskWidth);
  const [a,b]=opts.map(o=>o.price);
  const lower=a===b?'两套当前估算相同':(a<b?'A':'B')+' 比 '+(a<b?'B':'A')+' 少 '+Design.money(Math.abs(a-b));
  const styles=opts.map(o=>Design.themes[o.state.design.style]?.name);
  const alt=width.every(Boolean)&&width[0]!==width[1]?`A 桌长 ${width[0]/1000} m，B 桌长 ${width[1]/1000} m。`:
    opts.every(o=>o.placement)?'A 把'+opts[0].placement.name+'放在'+opts[0].placement.side+'，B 放在'+opts[1].placement.side+'。':
    styles.every(Boolean)&&styles[0]!==styles[1]?`A ${styles[0]}，B ${styles[1]}。`:'';
  return (Compare.capacity(opts)?.headline||alt)+lower+'。';
}
function previewInfo(){
  const o=preview.options[preview.index],price=o?.price??preview.original;
  const steps=Compare.costSteps(preview),diff=steps[0]?.diff||0;
  const detail=steps.length>1||steps[0]?.groups.length;
  const theme=o&&Design.themes[o.state.design.style];
  const compareText=comparison();
  const prior=preview.parent?.options[preview.parent.index];
  const from=prior?.state||preview.base;
  const changedStyle=theme&&from.design.style!==o.state.design.style;
  const deviceOnly=o&&o.state.furniture.length>from.furniture.length&&o.state.furniture
    .filter(f=>!from.furniture.some(v=>v.id===f.id)).every(f=>Design.appliances.has(f.type));
  const numbers=o?[
    [o.state.furniture.length-from.furniture.length,deviceOnly?'件设备':'件家具','soft','sofa'],
    [o.state.design.points.length-from.design.points.length,'处点位','electric','zap'],
    [o.state.geometry.rooms.filter(r=>['wall','mat','ceiling'].some(key=>o.state.rooms[r.id]?.[key]!==from.rooms[r.id]?.[key])).length,'处选材','hard','paint-roller']
  ].filter(([n])=>n):[];
  const items=(o?.notes||[]).filter(t=>!/^目标 |^一家.+目标/.test(t));
  const notes=items.map(note=>`<li>${prior&&/^新增 \d+ 处用电需求，/.test(note)?'较原方案累计':''}${esc(note)}</li>`);
  const visibleNotes=changedStyle?2:3;
  const more=notes.length>visibleNotes;
  const warnings=(o?.warnings||[]).slice().sort((a,b)=>Number(a.startsWith('仅标注用电'))-Number(b.startsWith('仅标注用电')));
  const amount=price.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  const remaining=o?.state.design.target?o.state.design.target-price:null;
  const change=o?(prior?'本次 ':diff?'较原方案 ':'')+previewDelta(diff):'原方案';
  const priceLine=`<span>已列估算</span><b>¥${amount}</b><span class="${diff>0?'higher':'lower'}">${change}</span>`;
  return `<div class="proposal">
    <div class="section-head"><h3>${esc(o?.title||'当前已保存的方案')}</h3>${preview.options.length===2?actionBtn('compare','并排对比','columns-2','textbtn'):'<span class="sample-tag">预览</span>'}</div>
    ${preview.restored?'<div class="draft-note">'+icon('history')+'<span>已恢复上次预览，尚未采纳</span><button class="textbtn" data-prompt="继续">继续核对</button></div>':''}
    ${preview.archived!=null?'<p class="subtle">上次采纳 '+optionLetter(preview.archived)+'。下面保留当时的说明，差价按当前方案计算。</p>':''}
    ${compareText?`<div class="why">${icon('arrow-right')}<span>${esc(compareText)}</span></div>`:''}
    ${detail?`<details class="cost-change"><summary class="cost-pair" title="费用变化明细" aria-label="费用变化明细，已列估算 ¥${amount}，${change}">${priceLine}</summary>${costDetail(steps)}</details>`:`<div class="cost-pair">${priceLine}</div>`}
    ${warnings.length?`<div class="caveat">${esc(warnings[0])}${warnings.length>1?`<details><summary>另有 ${warnings.length-1} 项提醒</summary>${warnings.slice(1).map(esc).join('<br>')}</details>`:''}</div>`:''}
    ${o?`<div class="proposal-actions">
      ${actionBtn('brief-review','核对需求','clipboard-check','textbtn')}
      ${compareText&&preview.options[0].price!==preview.options[1].price?'<button type="button" class="textbtn" data-prompt="这两版差价怎么算的？">查看差价</button>':
        !compareText&&detail?'<button type="button" class="textbtn" data-prompt="这次差价怎么算的？">本次差价</button>':''}
      ${compareText?'<button type="button" class="textbtn" data-prompt="你推荐哪一版？">怎么选</button>':''}
      ${state.isSample?actionBtn('upload','用我的图','image-plus','textbtn mobile-drawing'):''}</div>`:''}
    ${numbers.length?`<div class="impacts">${numbers.map(([n,name,layer,sym])=>`<button data-view="${layer}">${icon(sym)}${n>0&&layer!=='hard'?'+':''}${n} ${name}</button>`).join('')}</div>`:''}
    ${o?`<ul>${notes.slice(0,visibleNotes).join('')}</ul>${more?`<details class="more"><summary>还有 ${notes.length-visibleNotes} 项变化</summary><ul>${notes.slice(visibleNotes).join('')}</ul></details>`:''}`:'<p>选择下方方案查看改动，采纳前原方案一直保留。</p>'}
    ${changedStyle?`<div class="style-preview"><img src="${StudioFiles.url('./assets/room-'+o.state.design.style+'.webp')}" alt="${theme.name}的风格参考"><span>风格参考</span></div>`:''}
    ${remaining!==null&&remaining>=0?`<div class="target-line">距预算上限还剩 ${Design.money(remaining)}，另需预留未列费用。</div>`:''}
    ${o?.prompts?.length?prompts(o.prompts):''}
    ${preview.parent?actionBtn('back-option','回到上一版预览','undo-2','textbtn prior'):''}
    </div>`;
}
function backOption(){
  if(!preview?.parent)return cancelPreview();
  preview=preview.parent;chat.push({text:'已回到上一版预览。'});showOption(preview.index,true);
}
function applyRoomNames(t){
  if(!state.design.review||!ROOMS.length)return false;
  const rows=Array.from(t.matchAll(/房间\s*(\d{1,3})\s*(?:叫|是|为|改为|用作|改成|设为|做)?\s*([\u4e00-\u9fff]{1,12})(?=[，。、；,;或\s]|$)/g));
  if(!rows.length)return false;
  const pairs=rows.map(([,n,name])=>[ROOMS.find(r=>r.name.replace(/\s/g,'')==='房间'+n),name]);
  if(pairs.some(([r])=>!r))return false;
  mutate(()=>{for(const [r,name] of pairs)state.rooms[r.id].name=name;});
  reply('已在图上标好'+pairs.map(([,name])=>name).join('、')+'，核对后就能继续。');
  return true;
}
function reviewBrief(){
  const check=Brief.review(state),targets=[];
  const title=preview?preview.index<0?'原方案':preview.options.length>1?'方案 '+optionLetter(preview.index):'调整后':'当前方案';
  const rows=check.rows.map(row=>{
    const links=row.targets.map(target=>{
      const id=targets.push(target)-1;
      return `<button type="button" class="textbtn" data-evidence="${id}">${esc(target.label)}${icon('arrow-up-right')}</button>`;
    }).join('');
    return `<div class="evidence-row${row.attention?' attention':''}">
      <div><span>${esc(row.label)}</span><strong>${esc(row.value)}</strong></div>
      <small>${esc(row.note)}</small>${links?`<div class="evidence-links">${links}</div>`:''}</div>`;
  }).join('');
  const prompts=preview?.options[preview.index]?.prompts||[];
  const trial=prompts.find(t=>typeof t==='string'&&t.includes('试放一张单人床'));
  dialog('需求核对',`<div class="dialog-content evidence">
    <div class="evidence-intro"><b>${title}${preview&&preview.index>=0?' · 未采纳':''}</b>${check.text?`<p>${esc(check.text)}</p>`:''}</div>
    ${rows}
    <p class="subtle">仅列图上可核对的内容。生活习惯、舒适度和现场条件还需要你确认。</p>
    <div class="dialog-foot">
      ${trial?`<button type="button" class="btn outline" data-trial>${esc(trial)}</button>`:''}
      ${preview?'':actionBtn('profile','编辑需求与预算','','btn outline')}
      ${actionBtn('close','返回方案','','btn primary')}
    </div></div>`);
  const trialButton=$('[data-trial]');
  if(trialButton)trialButton.onclick=()=>{closeDialog();submitGoal(trial).catch(notifyError);};
  for(const b of all('[data-evidence]'))b.onclick=()=>inspectEvidence(targets[+b.dataset.evidence]).catch(notifyError);
}
async function inspectEvidence(target,quiet=false){
  closeDialog();
  const message=$('#toast');
  if(message.textContent.startsWith('已定位到'))message.classList.remove('show');
  if(target.layer==='budget')return preview?quoteReply({global:true}):Delivery.open('budget');
  if(target.layer==='shopping')return Delivery.purchases(target.filter,target.group);
  if(target.layer==='point-list')return Delivery.points(target.roomId,target.filter);
  if(narrow()){
    document.body.classList.remove('big-chat');
    $('#sheetToggle').setAttribute('aria-expanded','false');
  }
  const sel=target.kind?{kind:target.kind,id:target.id}:null;
  if(sel?.kind==='point'){
    if(target.ids)sel.ids=target.ids;
    if(target.link)sel.link=target.link;
  }
  if(preview){
    if(sel)preview.override=sel;
    else delete preview.override;
  }
  await changeLayer(target.layer);
  if(!preview)select(sel);
  frameSelection(sel);
  if(!quiet&&sel?.kind==='furn'&&target.layer==='electric')toast('已定位到'+(getF(sel.id)?.name||'家具')+'，虚线圈标出关联点位。');
}
// 只记录当前图纸这一轮展示过的主题。保存对话、浏览清单不算设计修改。
const projectReview={revision:-1,seen:new Set()};
function skipPower(){
  return !state.design.points.length&&Intent.parse(state,state.design.brief||state.design.lastGoal||'').noElectric;
}
function projectSteps(){
  if(projectReview.revision!==revision){
    projectReview.revision=revision;
    projectReview.seen.clear();
  }
  return Design.checkIn(state,{seen:projectReview.seen,skipPower:skipPower()});
}
function continuingProject(){
  const {last,changed,b,tasks,actions}=projectSteps();
  const d=state.design,locked=state.furniture.filter(f=>f.locked);
  return `<div class="welcome resume">
    <h1>接着上次的设计</h1>
    <p>${last?`上次采纳了「${esc(last.title)}」。${changed?'之后有调整，下面按现在的图纸计算。':esc(last.notes[0]||'')}`:
      d.defects.length?'已登记 '+d.defects.length+' 条现场问题。可继续核对图纸和跟进整改。':
      '图上有 '+state.furniture.length+' 件家具与设备。可以沿用当前布置，核对用电和费用。'}</p>
    <div class="resume-summary">${Design.themes[d.style]?`<img src="${StudioFiles.url('./assets/room-'+d.style+'.webp')}" alt="${Design.themes[d.style].name}的风格参考">`:''}
      <div><small>已列费用估算</small><strong>${Design.money(b.total)}</strong><span>${d.points.length} 处点位 · 现场已核对 ${tasks} / ${Design.checklist.length}</span></div>
    </div>
    <div class="proposal-actions">${actionBtn('brief-review','核对需求','clipboard-check','textbtn')}
      ${canRecall()?actionBtn('revisit','重看 A/B','columns-2','textbtn'):''}</div>
    ${locked.length?`<p><button class="textbtn" data-prompt="查看锁定清单">已锁定 ${locked.length} 件家具与设备</button>，后续提案会保留。</p>`:''}
    <div class="section-head"><h3>接下来可以做</h3>${actionBtn('deliver','全部交付项','arrow-up-right','textbtn')}</div>
    <div class="next-steps">${actions.map(a=>`<button data-action="step-${esc(a.topic)}"><span>${esc(a.label)}<small>${esc(a.detail)}</small></span>${icon('chevron-right')}</button>`).join('')}</div>
    <p>也可以选中图上的位置，直接告诉我怎么改。</p>
  </div>`;
}
function renderChat(focusReply=false){
  const el=$('#messages'),guide=guided();
  const wish=guide&&state.design.pending?`<button type="button" class="pending-brief" data-action="edit-pending">
    <span>核图后一起处理</span>${icon('square-pen')}<small>${esc(state.design.pending)}</small></button>`:'';
  const resume=resumeProject&&Design.hasWork(state)&&!guide&&!preview&&!pending;
  const history=chat.map(m=>m.user?
    `<div class="utterance">${m.scope?`<small>${esc(m.scope)}</small>`:''}${esc(m.text)}</div>`:
    `<div class="reply"><div class="avatar">${icon('sparkles')}</div><div class="bubble"><div>${esc(m.text)}</div>${m.actions?.length?`<div class="quick">${m.actions.map(([key,title])=>actionBtn(key,title,'','')).join('')}</div>`:''}${m.prompts?.length?prompts(m.prompts):''}${proposalControls(m)}</div></div>`).join('');
  el.innerHTML=resume?continuingProject()+(history?`<details class="more prior-chat"><summary>查看之前的对话</summary>${history}</details>`:''):
    (!chat.length&&!guide&&!preview?welcome():'')+history+
    (pending?`<div class="thinking">${icon('loader-circle')}正在理解需求和空间条件… ${actionBtn('stop','停止','','textbtn')}</div>`:'')+
    (preview?previewInfo():wish+guide);
  document.body.classList.toggle('comparing',!!preview);
  const transfer=!!preview&&state.isSample;
  const upload=$('#composer [data-action="upload"]');
  upload.classList.toggle('with-requirements',!!transfer);
  upload.title=transfer?'用我的户型图':'上传新户型图';
  upload.setAttribute('aria-label',upload.title);
  $('#choice').innerHTML=preview?`<div class="preview-bar"><div class="compare">${variantButtons(true)}</div>
    <div class="row">${actionBtn('discard','放弃预览')}<button class="btn primary flex" data-action="adopt" ${preview.index<0?'disabled':''}>${icon('check')}采纳${preview.index>=0?preview.options.length===1?'调整':'方案 '+optionLetter(preview.index):''}</button></div></div>`:'';
  $('#request').placeholder=preview?'说“继续”核对，或告诉我想怎么改…':'说说你的想法，或选中图上区域告诉我怎么改…';
  $('#composer .send').disabled=pending;
  if(preview)cachePreview();
  if(resume||!chat.length&&!preview&&!pending)el.scrollTop=0;
  else if(chat.length||preview||pending){
    const proposal=el.querySelector('.proposal');
    el.scrollTop=el.scrollHeight;
    if(proposal&&focusReply){
      const latest=proposal.previousElementSibling;
      if(latest)el.scrollTop+=latest.getBoundingClientRect().top-el.getBoundingClientRect().top-12;
    }else if(proposal&&proposal.clientHeight>el.clientHeight-25){
      el.scrollTop+=proposal.getBoundingClientRect().top-el.getBoundingClientRect().top-12;
    }
  }
}
// 设备横竖屏转换后，让小屏仍从当前提案标题开始查看。
const compactScreen=matchMedia('(max-width:820px)');
compactScreen.addEventListener?.('change',()=>{
  if(ready)renderChat();
  if(modal.open)requestAnimationFrame(()=>$('.delivery-tabs .on')?.scrollIntoView({block:'nearest',inline:'nearest'}));
});
function reply(text,suggestions=[],actions=[]){
  resumeProject=false;
  chat.push({text,prompts:suggestions,actions});
  if(chat.length>60)chat.splice(0,chat.length-60);
  renderChat(true);save();
}
function stopThinking(){
  jobId++;pending=false;renderChat();
}
function showOption(index,returning=false){
  if(!preview)return;
  if(index<-1||index>=preview.options.length){renderChat();return toast('当前没有这套提案');}
  if(chat.at(-1)?.controls)delete chat.at(-1).controls;
  stopThinking();
  if(preview.override)fitView();
  if(!returning)delete preview.override;
  preview.index=index;delete preview.restored;
  const option=preview.options[index];
  state=Design.clone(option?.state||preview.base);
  hydrateGeometryFromState();
  currentLayer=(returning&&preview.lastView)||option?.layer||preview.layer;
  ui.sel=null;ui.selWalls.clear();
  renderAll();renderChat();
  if(returning)framePreview();
  if(is3D())window.View3D?.sync(true);
}
function cancelPreview(){
  if(!preview)return;
  stopThinking();
  const {base,selection,layer}=preview;
  if(preview.override)fitView();
  state=base;preview=null;ui.sel=selection;currentLayer=layer;
  hydrateGeometryFromState();renderAll();
  reply('已放弃预览，保留原方案。');
}
function canRecall(){
  return !!(lastArchive&&lastArchive.key===Projects.pairKey(state));
}
async function openArchive(){
  if(preview||pending)return;
  const before=revision,key=Projects.pairKey(state);
  if(key&&!canRecall()){
    const found=await Projects.loadArchive(state).catch(()=>null);
    if(before!==revision||key!==Projects.pairKey(state)||preview)return;
    lastArchive=found;
  }
  const pair=canRecall()?Projects.recall(state,lastArchive):null;
  if(!pair)return reply('这次采纳没有可用的本机 A/B 记录。可在版本记录里查看留存的原方案。',[],[['history','版本记录']]);
  if(!pair.sameDrawing){
    return reply('户型边界或开口与上次比选时已不同，保留当前图纸。以下是当时的费用差异。\n'+Compare.costReason(pair),[],[['history','版本记录']]);
  }
  if(is3D())await setView('2d');
  if(before!==revision||preview||!canRecall())return;
  closeDrawers();
  Compare.show('layout',true,{...pair,key,revision:before});
}
function previewArchive(pair,index,layer){
  if(index===pair.chosen)return;
  if(preview||pending||pair.readOnly||revision!==pair.revision||!canRecall()||pair.key!==lastArchive.key)
    return toast('当前方案已更新，请重新核对');
  showAssistant();setTool('select');choiceFollow=null;resumeProject=false;
  preview={base:pair.base,goal:pair.goal,request:pair.request,options:pair.options,original:pair.original,reference:pair.reference,
    selection:ui.sel,layer:currentLayer,index,archived:pair.chosen};
  showOption(index);changeLayer(layer);$('#request').focus();
}
function adoptPreview(){
  if(!preview)return;
  if(preview.index<0){renderChat();return toast('请选择要采纳的方案');}
  stopThinking();
  if(preview.archived===preview.index)return cancelPreview();
  const {base,options,index,selection,override}=preview,o=options[index];
  // 采纳时保持正在核对的物件或点位。批量修改后不将“这里”偷偷指向第一项。
  const current=override?.kind==='point'||override?.kind==='furn'?override:selection;
  const hidePoint=current?.kind==='point'&&currentLayer!=='electric'&&!ui.layers.power;
  const hideItem=current?.kind==='furn'&&currentLayer==='hard';
  Design.recordDecision(state,o);
  const archive=Projects.archive(state,preview);
  lastArchive=archive;
  preview=null;
  ui.sel=hidePoint||hideItem||current?.ids?.length>1?null:current&&{kind:current.kind,id:current.id};
  validateSel();
  if(override&&!ui.sel)fitView();
  Projects.snapshot(base,'调整前 · '+o.title,archive).catch(()=>{
    if(archive)Projects.snapshot(base,'调整前 · '+o.title).catch(()=>{});
    toast('版本存储受限，请导出副本');
  });
  commit(JSON.stringify(base));renderAll();
  if(override&&ui.sel)frameSelection(ui.sel);
  const next=[],summary=Design.budget(state);
  if(state.design.points.some(p=>Design.linkChanged(state,p)&&getF(p.itemId)))next.push('跟随家具调整点位');
  if(summary.remaining<0)next.push('降低全屋预算');
  if(Circulation.audit(state).length)next.push('查看门间动线');
  if(state.furniture.some(f=>f.locked))next.push('查看锁定清单');
  if(!state.design.points.length&&!skipPower())next.push('按家具规划全屋电路');
  else next.push('检查遗漏和冲突');
  next.push('看看预算明细');
  reply('已采纳「'+o.title+'」。'+(state.design.target?'目标预算 '+Design.money(state.design.target)+'，':'')+'已列项目约 '+Design.money(o.price)+'。'+(o.warnings.length?'\n待核对 · '+o.warnings[0]:''),[...next.slice(0,2),'继续'],[['brief-review','核对需求'],...(lastArchive?[['revisit','重看 A/B']]:[]),['undo','撤销这次调整']]);
}
function quoteReply(q){
  const r=q.room&&!q.global&&(Intent.findRoom(state,q.text)||/这里|这个空间|这间|当前房间/.test(q.text))?q.room:null;
  if(r){
    const b=Design.roomBudget(state,r.id),name=Design.roomName(state,r);
    const sum=n=>'¥'+n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
    const groups=Object.entries(b.byGroup).filter(([,v])=>v).map(([g,n])=>Design.groups[g]+' '+sum(n));
    const top=Design.majorCosts(b);
    return reply(name+'已列 '+b.lines.length+' 项，合计 '+sum(b.total)+'。'+(groups.length?'\n'+groups.join('，')+'。':'')+
      (top.length?'\n主要费用是'+top.map(l=>l.name+(l.count>1?'（'+l.count+' 项）':'')+' '+sum(l.cost)).join('、')+'。':'')+
      (b.ready?'\n只含图上归属本空间的项目，整屋补录费用未分摊。':'\n比例或空间边界待确认，暂未计地墙顶。'),
      ['看看全屋预算明细'],preview?[]:[['room-cost-'+r.id,'核对'+name+'明细']]);
  }
  const b=Design.budget(state);
  reply((b.ready?'已列项目约 ':'比例或空间边界待确认，暂不计地墙顶。已列费用约 ')+Design.money(b.total)+'。\n'+
    Object.entries(b.byGroup).filter(([,v])=>v).map(([k,v])=>Design.groups[k]+' '+Design.money(v)).join('，')+
    (b.remaining==null?'':b.remaining<0?'。超目标 '+Design.money(-b.remaining):'。距目标还剩 '+Design.money(b.remaining))+
    '。参考价未覆盖全部施工费用。',[],preview?[]:[['budget','核对单价与数量'],['profile','设置预算目标']]);
}
function handleScopeQuestion(goal,rooms,readOnly=false){
  choiceFollow=goal;
  reply(readOnly?'想查看哪个空间？请选择房间，我会列出对应点位。':'这次想调整哪个空间？可以直接点图选房间，再说“继续”。',[],rooms.slice(0,12).map(r=>['choose-room-'+r.id,Design.roomName(state,r)]));
}
async function inspectRoutes(){
  const found=Circulation.audit(state);
  if(!found.length)return reply('需要已确认的房间边界，且同一空间至少有两扇标注的平开门。请先核对户型和门洞。');
  const blocked=found.filter(r=>!r.pass);
  ui.layers.routes=true;
  await changeLayer('layout');
  const summary=found.slice(0,7).map(r=>Design.roomName(state,r.room)+' · '+r.doors.length+' 个门口'+(r.pass?'可连通':'需要复核')).join('\n');
  reply(summary+'\n'+(blocked.length?'橙色标记的房间未找到连续通路。':'绿色虚线是门间可行路线之一。')+
    '按 '+Circulation.side+' mm 宽度在家具之间试走，只查同一房间内的平开门，未计算推拉门、门扇动态、无障碍和消防要求。',[],[['hide-routes','收起动线']]);
}
// 进度查询不切换图纸。连续说“继续”时按当前分支展示尚未解释的依据。
function proposalReply(text,prompts=[],actions=[]){
  chat.push({text,controls:{prompts,actions}});
  if(chat.length>60)chat.splice(0,chat.length-60);
  renderChat(true);
}
function proposalControls(m){
  if(!preview||m!==chat.at(-1)||!m.controls)return '';
  const {prompts:ideas,actions}=m.controls;
  return '<div class="quick">'+ideas.map(t=>'<button data-prompt="'+esc(t)+'">'+esc(t)+'</button>').join('')+
    actions.map(([key,label])=>actionBtn(key,label,'','')).join('')+'</div>';
}
function currentReview(){
  if(!preview)return [];
  preview.reviews||={};
  return preview.reviews[preview.index]||=[];
}
function markReviewed(key){
  const seen=currentReview();
  if(!seen.includes(key))seen.push(key);
}
async function progressReply(mode,topic=null){
  if(preview){
    const o=preview.options[preview.index],both=preview.options.length===2;
    const compare=both?[['compare','看两张图']]:[];
    if(!o||mode==='status'){
      const current=o?(both?'方案 '+optionLetter(preview.index)+' · ':'')+o.title:'原方案';
      return proposalReply('正在查看「'+current+'」，提案尚未采纳。\n'+
        '图上有 '+state.furniture.length+' 件家具与设备、'+state.design.points.length+' 处点位，已列费用约 '+Design.money(Design.budget(state).total)+'。',
        o?['继续']:[],[...compare,['brief-review','核对需求']]);
    }
    const pair=preview,index=pair.index,topic=Compare.nextReview(pair,currentReview());
    if(topic.target)await inspectEvidence(topic.target,true);
    if(preview!==pair||index!==pair.index)return;
    markReviewed(topic.key);
    const buttons=topic.compare?compare:[['brief-review','核对需求']];
    proposalReply(topic.text,[...(topic.prompts||[]),...(topic.review?[]:['继续'])],buttons);
    if(topic.review)reviewBrief();
    return;
  }
  const info=projectSteps();
  const summary=(info.last?'已采纳「'+info.last.title+'」。':state.isSample?'这是可编辑的三居室示例。':'当前项目尚未采纳提案。')+
    '已列费用约 '+Design.money(info.b.total)+'，现场已核对 '+info.tasks+' / '+Design.checklist.length+' 项。';
  if(!Design.hasWork(state)){
    const initial=state.design.brief?'按原需求做一套全屋布置方案':state.isSample?'一家三口，预算15万，喜欢原木，客厅要双人办公':'给我两种全屋布置方案';
    return reply(summary+'\n可以按当前户型试排，或先补充生活需求。',[initial],[[state.isSample?'upload':'profile',state.isSample?'用我的图':'完善需求']]);
  }
  const step=topic?info.topics.find(a=>a.topic===topic):info.unseen[0];
  const links=info.actions.map(a=>['step-'+a.topic,a.label]);
  if(topic&&!step){
    return reply('当前图纸已更新，这一项已不在待看清单中。可以从现在的项目继续。',['继续'],links);
  }
  // 在交付窗口里连续切换只更新一条助手消息，保留用户主动说过的每句话。
  if(mode==='next'&&chat.at(-1)?.tour)chat.pop();
  if(!step){
    reply(summary+'\n这轮清单已看完，浏览不会代替现场核对。可从概览返回待办项。',[],
      [['deliver','查看汇总'],['restart-review','从头再看']]);
    if(mode==='next')Delivery.open();
    return;
  }
  if(mode==='status')return reply(summary+'\n接下来建议查看「'+step.label+'」。',['继续'],links);
  projectReview.seen.add(step.topic);
  const next=info.unseen.find(a=>!projectReview.seen.has(a.topic));
  const detail=step.label+'。'+step.detail;
  reply(detail,['继续'],[['step-'+step.topic,'重看这一项'],['deliver','全部交付项']]);
  if(step.key==='auto-points'){
    closeDialog();
    return submitGoal('按家具位置规划全屋电路');
  }
  chat.at(-1).tour=true;
  Delivery.reviewStep(step,next);
}
async function submitGoal(value,opts={}){
  let text=String(value||'').trim().slice(0,600);
  if(!text||pending||!ready)return;
  if(!opts.resume&&(!preview||state.isSample)&&!/^(?:记录|登记|添加|新建)(?:现场|整改)/.test(text)){
    const drawing=Intent.drawingRequest(text,state.isSample);
    if(drawing)return drawingDialog(drawing.wish,null,drawing.reset);
  }
  for(const old of chat)if(old.actions?.some(([k])=>k.startsWith('choose-room-')||k.startsWith('choose-item-')||k.startsWith('unlock-item-')||k==='undo'))old.actions=[];
  showAssistant();closeDrawers();
  if(narrow()){document.body.classList.remove('big-chat');$('#sheetToggle').setAttribute('aria-expanded','false');}
  resumeProject=false;
  if(preview)delete preview.restored;
  const progress=Intent.progress(text);
  let follow=preview?Intent.followUp(text):null;
  let command=text.normalize('NFKC').replace(/\s/g,'');
  if(!opts.resume){
    const kitchen=opts.counterDevices!=null&&state.geometry.rooms.find(r=>r.id===opts.selection?.id);
    const display=kitchen?text.replace(/^这里/,()=>Design.roomName(state,kitchen))+(opts.counterDevices?'，用于'+opts.counterDevices:''):text;
    chat.push({user:true,text:display,scope:kitchen||follow||/全屋|整屋|整体/.test(text)?'':selectionLabel()});
  }
  if(!preview&&Intent.archiveRequest(command)){
    choiceFollow=null;renderChat(true);save();return openArchive();
  }
  if(follow?.type==='cost')return reply(Compare.costReason(preview,follow.reference));
  if(follow?.type==='advice'){
    const choices=Compare.nextReview(preview,[]);
    if(choices.key==='choices')markReviewed('choices');
    return proposalReply(Compare.advice(preview),choices.key==='choices'?choices.prompts:[],preview.options.length===2?[['compare','看两张图']]:[]);
  }
  if(preview&&!choiceFollow&&!follow){
    const preferred=Compare.resolvePreference(preview,text);
    if(preferred?.retry){
      const parent=preview;
      if(parent.override)fitView();
      preview={...preferred.retry,parent,base:parent.base,selection:parent.selection,layer:parent.layer,index:0};
      for(const o of preview.options)if(preferred.prompts?.length)o.prompts=[...new Set([...(o.prompts||[]),...preferred.prompts])];
      showOption(0);
      const compare=preview.options.length===2;
      if(compare)markReviewed('choices');
      return proposalReply(preferred.text,[...(preferred.prompts||[]),'继续'],
        compare?[['compare','看两张图']]:[['brief-review','核对需求']]);
    }
    if(preferred?.edit){
      follow={type:'edit',index:preferred.index,text:preferred.edit,reason:preferred.text};
    }else if(preferred){
      if(preferred.index!=null){
        showOption(preferred.index);markReviewed('choices');
      }
      return proposalReply(preferred.text,[...(preferred.prompts||[]),'继续'],[['brief-review','核对需求']]);
    }
  }
  if(follow?.type==='edit'){
    if(!preview.options[follow.index])return reply('这次没有方案 '+optionLetter(follow.index)+'。当前预览已保留。');
    if(follow.index!==preview.index)showOption(follow.index);
    if(follow.reason){
      markReviewed('choices');
      chat.push({text:follow.reason});
    }
    text=follow.text;
    command=text.normalize('NFKC').replace(/\s/g,'');
  }
  if(follow?.type==='blend'){
    const result=Compare.blend(preview,follow);
    if(result.ask)return reply(result.ask);
    const parent=preview;
    preview={...result,parent,base:parent.base,selection:parent.selection,layer:parent.layer,index:0};
    return showOption(0);
  }
  const followFocus=preview?.options[preview.index]?.focus;
  const selected=opts.selection??(preview?.override||followFocus||preview?.selection||ui.sel);
  const requested=choiceFollow&&progress==='next'?choiceFollow:command;
  const power=Intent.powerRequest(state,requested,selected);
  if(power){
    choiceFollow=null;
    if(power.ambiguous)return handleScopeQuestion(requested,power.ambiguous,true);
    if(power.ask)return reply(power.ask);
    const {roomId,filter}=power;
    const {brief}=Design.pointReview(state,roomId,filter);
    const kitchen=roomId&&filter==='outlet'?Design.kitchenNeeds(state,roomId)[0]:null;
    const summary=brief+(power.note||'')+(kitchen?.note||'');
    if(preview)proposalReply(summary,['继续'],[['brief-review','核对需求']]);
    else reply(summary,[],[['electric-list','查看全屋点位']]);
    return Delivery.points(roomId,filter);
  }
  const shopping=Intent.shoppingRequest(command);
  if(shopping){
    choiceFollow=null;
    const {filter,group}=shopping;
    const check=Brief.purchase(state,Design.budget(state),group,filter);
    const statement=check.label+'共 '+check.visibleValue+'。'+(filter?'全部'+check.category+'共 '+check.value+'。':check.note);
    if(preview)proposalReply(statement,['继续'],[['brief-review','核对需求']]);
    else reply(statement,[],[['shopping','查看全部采购']]);
    return Delivery.purchases(filter,group);
  }
  if(Intent.reviewRequest(command)){
    choiceFollow=null;
    const {rows}=Brief.review(state);
    const attention=rows.filter(r=>r.attention).map(r=>r.label);
    const details=attention.length?'建议先确认'+attention.join('、')+'。':'请核对图上估算与实际使用习惯。';
    reply('整理了 '+rows.length+' 项图上依据。'+details,[],preview?[]:[['brief-review','查看需求核对']]);
    reviewBrief();
    return;
  }
  if(/你记住了什么|记住了哪些|现在的需求|项目需求是什么|回顾需求|看看我的需求|设计要求是什么|我的需求有哪些/.test(command)){
    const d=state.design,locks=state.furniture.filter(f=>f.locked);
    const details=[d.residents,d.target?'目标预算 '+Design.money(d.target):'',Design.themes[d.style]?.name].filter(Boolean);
    const info=[details.join(' · '),d.pending&&'核图后一起处理　'+d.pending,d.brief&&'设计要求　'+d.brief,locks.length?'已锁定　'+locks.map(f=>Design.roomName(state,Design.roomAt(state,f.cx,f.cy))+'的'+f.name).join('、'):'',
      d.decisions.length?'上次采纳　'+d.decisions.at(-1).title:''].filter(Boolean);
    choiceFollow=null;
    return reply((preview?'当前预览尚未采纳。\n':'')+(info.join('\n')||'还没记录具体要求。可以告诉我家里有几个人、预算和要保留的家具。'),
      locks.length?['查看锁定清单']:[],preview?[]:[['profile','编辑项目需求与预算']]);
  }
  const site=Site.parse(state,text,selected);
  if(site){
    choiceFollow=null;
    if(preview)return reply('请先采纳或放弃预览，再按确认后的图纸记录现场问题。');
    if(site.ask)return reply(site.ask,['查看整改清单']);
    if(site.list){
      const count=Design.outstanding(state).length;
      reply(count?'还有 '+count+' 条整改待跟进。':'目前没有待跟进的整改。',[],[['site','查看现场跟进']]);
      return Delivery.open('tasks');
    }
    renderChat();return Site.edit(site);
  }
  const cad=Intent.cadRequest(command);
  if(cad){
    choiceFollow=null;
    if(cad==='skip')return reply('已跳过 CAD 操作，保留当前方案。');
    if(cad==='import')return reply('目前可以导出 DXF，暂不支持读入 CAD 文件。请先把俯视平面图另存为 PNG、JPEG 或 WebP，保留一条清晰的已知尺寸，再导入核图。',[],preview?[]:[['upload','导入户型图']]);
    if(cad==='dwg')return reply('目前提供可编辑的 DXF 2007。需要 DWG 时，可以在支持该格式的 CAD 软件中打开 DXF 后另存。',[],preview?[]:[['cad','查看 CAD 会审底图']]);
    if(preview)return reply('请先采纳或放弃预览，再按确认后的图纸导出 CAD 会审底图。');
    if(!WALLS.length)return reply('还没有墙线。先导入户型图或手动画墙，再标定实际长度。',[],[['upload','从户型图新建'],['draw','手动画墙']]);
    if(!Design.isMeasured(state))return reply('导出毫米制底图前，先告诉我图上一段墙的真实长度。核对后再说“导出 CAD”。',[],[['scale','核对图纸比例']]);
    reply('图中点号与电路需求表一致，虚线表示开关控制。可以单独下载 DXF，也可以将它放进同一版交付包。',[],[['cad','查看 CAD 会审底图']]);
    return Delivery.cad();
  }
  if(progress&&(!choiceFollow||progress==='status')&&(preview||!guided()))return progressReply(progress);
  if(choiceFollow&&/^(继续|好的?|就这里|这里|是的)[。！!]*$/.test(text))text=choiceFollow;
  choiceFollow=null;
  if(preview&&/上个版本|上一版|上一个提案|撤回追加|撤销刚才/.test(text))return backOption();
  if(preview&&/对比一下|比较|差别|区别|更便宜|哪个更好|哪个更合适|选哪个好/.test(text)){
    if(preview.options.length===2){
      reply(comparison()+Compare.difference(preview.options));return Compare.show();
    }
    return reply('这次只生成了一个满足空间条件的方案。可切回原方案对照，也可以继续说想改的地方。');
  }
  if(preview&&!follow&&/^(确认|就它|采纳|采用|就用|选择|用|选|可以)(这个|这版|这套|方案|调整)?[aAbB]?[。！!]*$/.test(command)){
    if(/[Bb]/.test(command)&&preview.options.length<2)return reply('这次只有方案 A，尚未采纳。可以继续调整。');
    if(/[Aa]/.test(command))showOption(0);
    if(/[Bb]/.test(command))showOption(1);
    return adoptPreview();
  }
  if(preview&&!follow&&/^(取消|算了|不要|放弃|还原|回到原方案)(这个|这版|预览|方案)?[。!！]?$/.test(text))return cancelPreview();
  if(preview&&/^(看看?|换到|切到|对比|按)?(原方案|方案)?[AaBb]$|^原方案$/.test(command))return showOption(/原/.test(command)?-1:/b/i.test(command)?1:0);
  if(!Design.isMeasured(state)||ui.tool==='calibrate'){
    const sentences=text.split(/[，,。；;\n]/);
    const m=sentences[0].replace(/\s/g,'').match(/^(?:高亮的?|这段|这条|实际|墙长|长度|是|约|为|长|有|墙|边)*(\d+\.?\d*)\s*(毫米|mm|米|m|厘米|公分|cm)[。]?(?:长)?$/i);
    if(m){
      const mm=+m[1]*(/^(m|米)$/i.test(m[2])?1000:/^(cm|厘米|公分)$/i.test(m[2])?10:1);
      if(mm<100||mm>200000)return reply('请核对尺寸和单位。支持 100 毫米到 200 米。');
      if(!ui.calibB&&ui.calibA)return reply('请再点一下第二个端点，然后输入真实长度。');
      if(!ui.calibB)startCalibration(true);
      if(!ui.calibB)return reply('先在图上选出这个尺寸对应的两个端点。');
      if(sentences.length>1&&!keepGoal(sentences.slice(1).join('，')))return;
      $('#calibModeLen').checked=true;$('#calibLen').value=mm;$('#calibApply').click();
      return reply(Design.isMeasured(state)?'已按 '+mm+' mm 换算整张图。':'本次没有完成标定，请核对端点和长度。');
    }
  }
  if(/(查看|看看|检查|核实|画出|显示|标出|分析|模拟|查一下).*(通道|动线|通行|走得通)|门间动线|能走通吗|挡路吗/.test(text)&&!/隐藏|关闭|收起/.test(text))return inspectRoutes();
  if(/(隐藏|关闭|收起).*(动线|通道|试走)/.test(text)){ui.layers.routes=false;renderAll();return reply('已收起动线。');}
  if(applyRoomNames(text))return;
  if(progress&&guided()){
    if(progress==='status')return reply('已载入 '+WALLS.length+' 段墙、'+ROOMS.length+' 个空间。'+(state.design.pending?'你的要求还在核图草稿里。':'')+'核对底图后再试排。');
    if(!Design.isMeasured(state))return reply(WALLS.length?'先核对图上高亮边的长度。可以直接告诉我真实尺寸，例如“9.6 米”。':'请先导入户型图，或按原图补画墙线。');
    if(!WALLS.length||state.design.dirty||!ROOMS.length)return reply('先补齐墙线并重新识别房间。之前的要求仍保存在这里。');
    renderChat();save();return reviewSpaces();
  }
  if(state.design.review&&Design.isMeasured(state)&&/^(确认|没问题|对的|继续)/.test(text)){
    const extra=text.replace(/^(?:确认|没问题|对的|继续)(?:户型|空间|了)?[，,。\s]*/,'');
    if(extra&&!keepGoal(extra))return;
    renderChat();save();return reviewSpaces();
  }
  if(/^(?:你好|您好|嗨|hi|hello|你能做什么|怎么用)[！!？?]?$/i.test(text))return reply('可以告诉我预算、常住成员和想改善的地方，也可以直接点选图上物件。',['帮我做一套完整方案','按家具规划全屋电路']);
  let q=Intent.parse(state,text,selected);
  if(q.countError)return reply(q.countError);
  if(q.counter&&opts.counterDevices!=null)q.counter.devices=opts.counterDevices;
  const revisionAtStart=revision;
  if(!q.explicit&&engineModel&&Design.isMeasured(state)&&!state.design.review&&ROOMS.length){
    const job=++jobId;
    pending=true;renderChat();
    const res=await designer({request:text,focus:selectionLabel(),rooms:ROOMS.map(r=>Design.roomName(state,r)),brief:state.design.brief,lastRequest:state.design.lastGoal});
    if(job!==jobId)return;
    pending=false;
    if(revisionAtStart!==revision)return reply('等待期间图纸变了，我保留了你的修改。可以按新图再试一次。',[text]);
    if(res?.proposal){
      q=Intent.parse(state,text,selected,res.proposal);
      if(q.intent==='ask'&&res.proposal.answer&&!/接线|电线|拆墙|承重|断路器|平方线/.test(res.proposal.answer))return reply(res.proposal.answer);
    }else{
      engineModel='';$('#engine').textContent='本地规划';
      return reply('本地模型暂时没有响应，仍可用明确的设计指令继续。',['生成全屋布置方案','规划全屋电路','查看预算明细']);
    }
  }
  if(q.intent==='undo'||q.intent==='redo'){
    if(preview)return backOption();
    const undoing=q.intent==='undo';
    if(!(undoing?undoStack:redoStack).length)return reply('当前没有可以'+(undoing?'撤销':'重做')+'的修改。');
    undoing?undo():redo();return reply(undoing?'已撤销上一次修改。':'已重做上一次修改。');
  }
  if(q.intent==='estimate'){
    if(q.ambiguous?.length&&!q.global)return handleScopeQuestion(text,q.ambiguous);
    if(q.unknownRoom&&!q.global)return reply('图纸里没有这个房间，请先在图上核对空间名称。');
    return quoteReply(q);
  }
  if(q.intent==='deliver'||q.intent==='check'){
    const issues=Design.issues(state);
    reply(issues.length?'还有 '+issues.length+' 项需要核实。\n'+issues.slice(0,4).map(v=>'· '+v.label).join('\n'):'自动检查没有发现已知遗漏。现场条件仍需要专业复核。',[],preview?[]:[['deliver','打开交付中心']]);
    if(!preview&&q.intent==='deliver')Delivery.open();
    return;
  }
  if(q.intent==='safety')return reply(Planner.proposals(state,q).ask);
  if(!Design.isMeasured(state)||state.design.review||!ROOMS.length||state.design.dirty){
    if(keepGoal(text)){renderChat();save();}
    return;
  }
  const eligible=Design.usable(state);
  if(q.ambiguous?.length&&!q.global)return handleScopeQuestion(text,q.ambiguous);
  if(Design.kinds[q.intent]&&!q.room&&!q.global&&eligible.length>1)return handleScopeQuestion(text,eligible);
  if(q.intent==='ask'&&/面积|多大|几平/.test(text)){
    return reply(q.room?Design.roomName(state,q.room)+' 的图上净面积是 '+fmt(area(q.room.poly))+' ㎡。':'图上净面积合计 '+fmt(Design.totalArea(state))+' ㎡，共 '+eligible.length+' 个空间。');
  }
  const result=Planner.proposals(state,q);
  if(result.ask){
    if(result.target)await inspectEvidence(result.target);
    if(result.ambiguous)return handleScopeQuestion(text,result.ambiguous);
    const actions=result.items?.slice(0,12).map((id,i)=>{
      const f=getF(id);
      const room=Design.roomName(state,Design.roomAt(state,f.cx,f.cy));
      const r=Design.roomAt(state,f.cx,f.cy);
      const at=r?.at||r&&WallWorkbench.centroid(r.poly);
      const pos=at?(f.cy<at[1]?'上':'下')+(f.cx<at[0]?'左':'右'):'';
      const same=result.items.filter(k=>{const m=getF(k);return Design.roomAt(state,m.cx,m.cy)?.id===r?.id;});
      return ['choose-item-'+id,room+' · '+f.name+' '+Math.round(f.w)+' × '+Math.round(f.d)+' mm'+
        (same.length>1?' · '+pos+' '+(i+1):'')];
    })||[];
    if(result.lockedId)actions.push(['unlock-item-'+result.lockedId,'预览解除锁定']);
    if(q.unknownRoom)actions.push(['review','核对空间名称']);
    if(result.readOnly&&!preview){
      if(q.limits?.length)actions.push(['budget','核对单价与数量']);
      else actions.push(['brief-review','核对需求']);
    }
    if(!result.readOnly&&!result.lockedId&&q.intent!=='locked')choiceFollow=text;
    return reply(result.ask,result.prompts||[],actions);
  }
  const prior=preview;
  const applied=prior?.options[prior.index];
  if(applied){
    result.options.forEach(o=>{
      if((q.picked||q.pt)&&Design.kinds[q.intent])o.focus=q.picked?{kind:'furn',id:q.picked.id}:applied.focus;
      else o.focus=o.focus||applied.focus;
      if(prior.options.length>1&&result.options.length===1){
        const current=o.state.furniture.find(f=>f.type==='bed'&&o.highlights.includes(f.id));
        if(!q.counter&&!['reuse','quote','pointData'].includes(q.intent))o.title=current?Design.roomName(o.state,Design.roomAt(o.state,current.cx,current.cy))+' · '+current.name:applied.title+' · '+(Intent.names[q.intent]||'追加调整');
      }
      o.notes=Design.revisionNotes(prior,o);
      o.highlights=[...new Set([...applied.highlights,...o.highlights])];
      const priorWarnings=Design.currentWarnings(o.state,applied.warnings);
      o.warnings=[...new Set([...o.warnings,...priorWarnings])];
    });
  }
  if(switching)await viewReady();
  if(is3D())await setView('2d');
  if(revisionAtStart!==revision)return reply('图纸已经更新，请再试一次。',[text]);
  setTool('select');
  if(prior?.override)fitView();
  const reference=applied&&result.options.length===2?Projects.inventory(applied.state.furniture):undefined;
  preview={...result,parent:applied?prior:null,reference,base:prior?.base||JSON.parse(snap()),
    selection:prior?prior.selection:selected,layer:prior?.layer||currentLayer,original:prior?.original??result.original,index:0};
  showOption(0);
  const next=preview.options[0];
  if((q.intent==='pointData'||q.counter||q.intent==='outlet'&&next.focus?.kind==='room')&&next.focus)await inspectEvidence({...next.focus,layer:'electric'});
  if(['reuse','quote'].includes(q.intent)&&next.focus)await inspectEvidence({...next.focus,layer:'soft'});
  if(Design.kinds[q.intent]&&q.picked&&next.focus?.id===q.picked.id)
    await inspectEvidence({...next.focus,layer:'electric'});
}
$('#composer').onsubmit=e=>{
  e.preventDefault();const el=$('#request');
  const value=el.value.trim();
  if(!value||pending)return el.focus();
  el.value='';if(narrow())el.blur();submitGoal(value).catch(notifyError);
};
$('#request').onkeydown=e=>{
  if(e.isComposing)return;
  if(e.key==='Enter'&&!e.shiftKey&&!COARSE){e.preventDefault();$('#composer').requestSubmit();}
  if(e.key==='Escape'&&preview){e.preventDefault();cancelPreview();}
};

function editProfile(){
  const d=state.design;
  dialog('项目需求与预算',`<form class="dialog-content fields" id="briefForm">
    <label>项目名称<input name="title" maxlength="72" required value="${esc(state.title)}"></label>
    <div class="form"><label>常住成员<input name="residents" maxlength="120" placeholder="两大一小" value="${esc(d.residents)}"></label>
    <label>总预算（元）<input name="target" type="number" min="0" max="100000000" step="0.01" placeholder="暂未确定" value="${d.target||''}"></label>
    <label>层高（mm）<input name="height" required type="number" min="100" max="20000" value="${d.height}"></label>
    <label>地面损耗（%）<input name="loss" required type="number" min="0" max="100" step=".1" value="${d.loss}"></label></div>
    <label>设计要求<textarea name="brief" rows="4" maxlength="600" placeholder="比如周中两人居家办公，喜欢原木，希望尽量保留现有家具">${esc(d.brief)}</textarea></label>
    <div class="dialog-foot"><button class="btn outline">保存需求</button><button class="btn primary" value="propose">保存并试排</button></div></form>`);
  $('#briefForm').onsubmit=e=>{
    e.preventDefault();const data=Object.fromEntries(new FormData(e.target));
    const profile=Brief.editProfile(state,data);
    if(profile.brief.length>600)return toast('合并人数和预算后超过 600 字，请精简设计要求。');
    mutate(()=>{
      state.title=data.title.trim()||state.title;
      Object.assign(d,{...profile,height:+data.height,loss:+data.loss});
    });
    closeDialog();renderChat();
    if(e.submitter?.value==='propose')submitGoal(d.brief||'全屋布置方案');
    else toast('需求已保存');
  };
}
async function historyDialog(){
  await save();
  const [list,versions]=await Promise.all([Projects.list('projects'),Projects.list('versions')]);
  const format=stamp=>new Date(stamp).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const row=(rec,version=false)=>{
    const current=!version&&rec.id===state.projectId;
    return `<button class="project-row" data-${version?'restore':'project'}="${esc(rec.id)}" ${current?'disabled':''}>${icon(version?'history':'panels-top-left')}<span><strong>${esc(version?rec.title:rec.state.title)}</strong><small>${format(rec.draft?.at||rec.savedAt)} · ${rec.draft?'有未采纳预览 · ':''}${rec.state.furniture.length} 件家具 · ${rec.state.design.points.length} 处点位</small></span>${current?'当前项目':version?'恢复':icon('chevron-right')}</button>`;
  };
  dialog('本机项目与版本',`<div class="dialog-content">
    <div class="section-head"><h3>当前项目的版本</h3>${actionBtn('snapshot','留存此版','plus','textbtn')}</div>
    ${versions.filter(v=>v.projectId===state.projectId).map(v=>row(v,true)).join('')||'<p class="subtle">采纳提案前会自动留存原方案。你也可以随时存一版。</p>'}
    <h3>全部项目</h3>${list.map(r=>row(r)).join('')}<p class="subtle">仅保存在这个浏览器，清除网站数据前请导出可编辑副本。</p></div>`);
  all('[data-project]').forEach(b=>b.onclick=async()=>{try{await openProject(await Projects.load(b.dataset.project));}catch(e){notifyError(e);}});
  all('[data-restore]').forEach(b=>b.onclick=async()=>{
    try{
      const rec=versions.find(v=>v.id===b.dataset.restore);
      const next=Projects.validate(rec.state);
      await Projects.snapshot(state,'恢复之前的方案');
      const before=snap();ui.sel=null;state=fixState(next);hydrateGeometryFromState();commit(before,{freshGeometry:true});
      closeDialog();fitView();renderAll();reply('已恢复「'+rec.title+'」，可以撤销。');
    }catch(e){notifyError(e);}
  });
}
function showScope(){
  dialog('选择设计范围',`<div class="dialog-content"><p class="subtle">也可以直接点选图中的房间、家具或用电点位。</p>
  <div class="scope-grid"><button data-room-choice="" class="${!ui.sel?'on':''}">${icon('scan-line')}全屋</button>
    ${Design.usable(state).map(r=>`<button data-room-choice="${r.id}" class="${selectedRoom()?.id===r.id?'on':''}">${esc(Design.roomName(state,r))}${Design.isMeasured(state)&&!state.design.dirty?`<small>${fmt(area(r.poly))} ㎡</small>`:''}</button>`).join('')}</div></div>`);
  all('[data-room-choice]').forEach(b=>b.onclick=()=>{
    const id=b.dataset.roomChoice,s=id?{kind:'room',id}:null;
    if(preview){preview.override=s||{kind:'all'};renderAll();cachePreview();}
    else select(s);
    closeDialog();$('#request').focus();
  });
}
function help(){
  dialog('设计助手与设置',`<div class="dialog-content help">
    <h3>先说怎么住</h3><p>拖入清晰的平面图，告诉我一个真实长度，再核对房间边界。也可以用示例体验。点图中的物件，再说“向右移 20 厘米”或“这里再加两个插座”。</p>
    <h3>保存取舍与跟进现场</h3><p>说“锁定电视柜”，采纳后让助手保留它。说“厨房加洗碗机”或“只预留洗碗机电源”分别核价。现场可说“记录整改，厨房柜门与设备冲突”，核对后再登记。</p>
    <h3>比较后再采纳</h3><p>在双人办公的两版中试试“保留电视柜，再加个网口”。如果柜子还得留在原位，请说“电视柜位置不动”。说“继续”逐项核对，问“现在做到哪了”查看进度。明确采纳才会改写方案。</p>
    <h3>按图纸编号核对</h3><p>说“定位 P11”查看关联物件。用现场数据填写“P11、P12 距地 … mm”或“D01 功率 … W”，把省略号换成实测数值。已标号的开关、灯位也能按“S01 控制 L01”记录意向。先预览，核实后再采纳。</p>
    <h3>用家里已有的家具</h3><p>“电视柜利旧”只改采购状态。说“电视柜利旧，不计购置费”才会预览扣除单价，搬运和翻新另算。说“哪些家具还没买”或“看看利旧清单”，点品名可回图上定位。预算只作限价。说“客厅书桌单价改成 980 元”预览实际报价，或说“这件恢复参考价”。</p>
    <h3>接着上次的设计</h3><p>显示“预览已暂存”后，同一浏览器和地址可恢复未采纳的预览。草稿不会导出。采纳后可说“重看 A/B”，追加过调整或改过项目时仅供对照。用 ⌘ / Ctrl + Z 撤销。按 F 适应窗口，V 选择，M 测量，R 旋转，Esc 退出当前操作。</p>
    <h3>模型和数据</h3><p>常见指令由本机规则规划。${engineModel?'当前语言模型为 '+esc(engineModel)+'，用于理解其他表述。':'未连接语言模型，可继续使用规则规划。'} 本机模型只接收本次要求、空间名称、选择和需求摘要。图片默认仅在浏览器中分析，另行选择服务时会提示。</p>
    <label class="row"><input type="checkbox" id="modelSwitch" ${allowModel()?'checked':''}>允许使用本机语言模型</label>
    <label class="row">基础绘图工具语言<select id="toolLang">${controls([['zh','简体中文'],['zht','繁體中文'],['en','English']],LANG)}</select></label>
    <p class="subtle">图纸和估算用于设计沟通。结构、燃气、防水、用电回路与现场施工必须由专业人员复核。</p>
    <div class="dialog-foot">${actionBtn('recheck','重新检测模型','refresh-cw')}${actionBtn('close','知道了','','btn primary')}</div></div>`);
  if(StudioFiles.bundled){
    const setting=$('#modelSwitch').closest('label');
    setting.previousElementSibling.textContent='这是单文件离线版。浏览器在本地分析图片和明确的设计指令。重要修改请导出可编辑副本，移动或更名本文件可能影响本机存档。';
    setting.hidden=true;
    $('#modal [data-action="recheck"]').hidden=true;
  }
  $('#modelSwitch').onchange=async e=>{
    try{localStorage.setItem('studio-model',e.target.checked?'on':'off');}catch{return toast('浏览器阻止保存设置');}
    await checkEngine();help();
  };
  $('#toolLang').onchange=e=>{
    LANG=e.target.value;
    try{localStorage.setItem(LANG_KEY,LANG);}catch{}
    buildLib();renderAll();
  };
}
function shareDialog(){
  const api=FloorplanCloud.apiBase();
  dialog('分享户型结构',`<div class="dialog-content"><p>将墙线、门窗、比例和空间名称保存到 <b>${esc(api)}</b>。不包含底图、对话、采购与个人需求。</p><p>持有链接且能访问该服务的人都可以查看。本机地址只能在本机打开。</p>
    <div class="dialog-foot">${actionBtn('close','取消')}${actionBtn('send-share','创建结构链接','share-2','btn primary')}</div></div>`);
}
async function createShare(){
  const geometry=WallWorkbench.packGeometry(WALLS,ROOMS.map(r=>({id:r.id,at:r.at,poly:r.poly,mat:r.mat,name:Design.roomName(state,r),counted:r.counted})),packGeomMeta());
  const {id}=await FloorplanCloud.saveProject({geometry,title:'户型结构'});
  const link=new URL('share.html',location.href);link.searchParams.set('id',id);
  if(FloorplanCloud.apiBase()!==FloorplanAiDraft.DEFAULT_API)link.searchParams.set('api',FloorplanCloud.apiBase());
  dialog('户型结构链接',`<div class="dialog-content fields"><input readonly aria-label="分享链接" id="sharing" value="${esc(link.href)}"><button id="copyLink" class="btn primary">复制链接</button></div>`);
  $('#copyLink').onclick=async()=>toast(await FloorplanCloud.copyText(link.href)?'链接已复制':'请选中文本手动复制');
}
const actions={
  'close':closeDialog,'close-tray':closeDrawers,'more-styles':()=>{
    const el=$('#messages'),scroll=el.scrollTop;
    stylePage=1-stylePage;renderChat();el.scrollTop=scroll;
  },
  'edit-pending':()=>editPending(),
  'new-chat':()=>{stopThinking();chat=[];projectReview.seen.clear();resumeProject=Design.hasWork(state);choiceFollow=null;renderChat();save();},
  'chat':()=>{document.body.classList.toggle('no-chat');syncWorkspace();},'expand-chat':()=>{$('#sheetToggle').setAttribute('aria-expanded',String(document.body.classList.toggle('big-chat')));},
  'compare':()=>Compare.show(),'stop':stopThinking,'adopt':adoptPreview,'back-option':backOption,'discard':cancelPreview,'scope':showScope,'undo':undo,
  'upload':()=>$('#imageIn').click(),'import':()=>$('#fileIn').click(),'sample':()=>openProject(sampleProject()),'practice':practiceProject,
  'blank':async()=>{await openProject({state:emptyProject()});drawer('build');},
  'revisit':openArchive,'brief-review':reviewBrief,
  'next-review':()=>progressReply('next'),
  'restart-review':()=>{projectReview.seen.clear();return progressReply('next');},
  'clear-focus':()=>{if(preview){delete preview.override;fitView();renderAll();cachePreview();}},
  'profile':editProfile,'history':historyDialog,'help':help,'recheck':async()=>{await checkEngine();help();},
  'snapshot':async()=>{await Projects.snapshot(state,'手动留存 · '+state.title);await historyDialog();},
  'site':()=>Delivery.open('tasks'),'auto-points':()=>submitGoal('按家具位置规划全屋电路'),
  'deliver':()=>Delivery.open(),'cad':()=>Delivery.cad(),'budget':()=>Delivery.open('budget'),'materials':()=>Delivery.open('hard'),
  'shopping':()=>Delivery.open('soft'),'quote-check':()=>Delivery.purchases('待核价'),'electric-list':()=>Delivery.open('electric'),
  'backup':()=>Delivery.backup(),'cloud':shareDialog,'send-share':createShare,'cv':rerunCV,
  'scale':()=>startCalibration(true),'custom-scale':()=>startCalibration(false),
  'openings':()=>{closeDrawers();Openings.edit(state.design.review);},
  'hide-routes':()=>{ui.layers.routes=false;renderAll();},
  'annotations':Annotations.read,'review':reviewSpaces,'correct':()=>{closeDialog();drawer('build');},
  'draw':()=>{closeDrawers();setTool('drawwall');},
  'rebuild':rebuild,'clear-measures':()=>mutate(()=>state.measures=[]),
  'rotate':()=>rotateSel(90),'copy':duplicateSel,'remove':deleteSel,'deselect':()=>select(null),
  'retrace':()=>{$('#wbRedrawSeg').click();closeDrawers();},'demolish':()=>toggleWall(ui.sel.id),
  'clear-wall':()=>{
    if(!confirm('清空当前墙体、房间和门窗？家具与点位保留，可撤销。'))return;
    mutate(()=>{
      ui.sel=null;ui.selWalls.clear();WALLS=[];ROOMS=[];clearOpenings();
      GEOM_SOURCE='custom';state.rooms={};state.demolished=[];state.design.dirty=false;
      persistGeometry();
    });
    renderChat();
  }
};
async function dispatch(e){
  const b=e.target.closest('button');
  if(!b||b.disabled)return;
  const data=b.dataset,action=data.action;
  if(b.closest('details.menu'))$('details.menu').open=false;
  if(data.view)return changeLayer(data.view);
  if(data.option!=null)return showOption(+data.option);
  if(data.prompt)return submitGoal(data.prompt);
  if((action?.startsWith('choose-item-')&&choiceFollow)||action?.startsWith('unlock-item-')){
    const sel={kind:'furn',id:action.slice('choose-item-'.length)};
    if(!getF(sel.id))return toast('物件已变更，请重新选择');
    select(sel);
    const unlock=action.startsWith('unlock-item-');
    return submitGoal(unlock?'解除锁定':choiceFollow,{selection:sel,resume:!unlock});
  }
  if(action?.startsWith('choose-room-')&&choiceFollow){
    const sel={kind:'room',id:action.slice('choose-room-'.length)};select(sel);
    return submitGoal(choiceFollow,{selection:sel,resume:true});
  }
  if(action==='upload'&&state.isSample)return drawingDialog();
  if(action&&preview&&!['stop','hide-routes','brief-review','clear-focus','compare','adopt','back-option','discard','scope','close','chat','expand-chat','close-tray','help','recheck'].includes(action)){
    showAssistant();return toast('先采纳或放弃当前预览');
  }
  if(action?.startsWith('step-'))return progressReply('next',action.slice(5));
  if(action?.startsWith('room-cost-')){
    const id=action.slice('room-cost-'.length);
    if(!state.geometry.rooms.some(r=>r.id===id))return toast('空间已变化，请重新选择');
    return Delivery.open('budget',id);
  }
  if(action&&Object.hasOwn(actions,action))return actions[action]();
  if(data.tool){closeDrawers();if(!preview)select(null);setTool(data.tool);drawOverlay();}
  if(data.drawer){
    if(data.drawer==='electric'&&currentLayer!=='electric')await changeLayer('electric');
    drawer(data.drawer===panelKey?null:data.drawer);
  }
  if(data.kind&&Object.hasOwn(Design.kinds,data.kind)){
    closeDrawers();select(null);pointKind=data.kind;setTool('point');
  }
  if(data.layer){
    if(data.layer==='routes'&&!ui.layers.routes){closeDrawers();showAssistant();return inspectRoutes();}
    ui.layers[data.layer]=!ui.layers[data.layer];
    if(data.layer==='furn'&&!ui.layers.furn&&ui.sel?.kind==='furn')select(null);
    renderAll();
  }
}
document.addEventListener('click',e=>dispatch(e).catch(notifyError));
async function initialize(){
  buildDefs();buildLib();syncFullscreen();
  let rec,invalid=false;
  if(StudioFiles.bundled){
    for(const control of all('[data-action="cloud"],[data-action="cv"]'))control.hidden=true;
  }
  const copy=!StudioFiles.bundled&&new URLSearchParams(location.search).get('copy');
  if(copy&&/^[\w-]{1,90}$/.test(copy)){
    try{
      const shared=await FloorplanCloud.loadProject(copy);
      const s=emptyProject('户型结构 · 本机副本');
      s.geometry=shared.geometry;s.design.knownScale=s.geometry.source==='template'||!!s.geometry.calib;
      s.design.review=true;rec={state:Projects.validate(s)};
      history.replaceState(null,'',location.pathname);
    }catch{toast('无法导入分享的户型，已保留本机项目');}
  }
  if(!rec)try{rec=await Projects.initial();}catch{invalid=true;}
  if(rec?.image?.imageDataUrl&&!rec.state)await readDrawing(null,rec.image);
  else await openProject(rec?.state?rec:sampleProject());
  if(invalid)toast('之前的方案无法读取，已保留原始存档。可从项目菜单导入备份。');
  checkEngine();Annotations.check();
}
initialize().catch(e=>{console.error(e);toast('加载失败，请检查方案文件或浏览器存储');});
