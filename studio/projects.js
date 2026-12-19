/* 工作副本、归档和推荐版本都只在当前浏览器。图片单独保存，不放进每次撤销记录。 */
const Projects = (() => {
  'use strict';
  const active='huxing-design-v1', legacy='floorplan-pipeline-v1';
  let database, serial=0, preserveActive=false;
  const getLocal=key=>{
    let raw;
    try{raw=localStorage.getItem(key);}catch{return null;}
    if(raw==null)return null;
    try{return JSON.parse(raw);}catch{
      if(key===active){preserveActive=true;throw new Error('本机方案无法解析');}
      return null;
    }
  };
  // 遇到更高版本或损坏的存档，先单独备份原文。空间受限时保持旧指针不变。
  function backupInvalid(){
    try{
      const raw=localStorage.getItem(active);
      if(raw!=null)localStorage.setItem(active+'-recovery-'+Date.now(),raw);
      preserveActive=false;
    }catch{preserveActive=true;}
  }
  function db() {
    return database ||= new Promise((resolve,reject)=>{
      const req=indexedDB.open('floorplan-studio',1);
      req.onupgradeneeded=()=>{for(const name of ['projects','images','versions'])req.result.createObjectStore(name,{keyPath:'id'});};
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>resolve(req.result);
    });
  }
  async function access(name,method,key) {
    const database=await db();
    return new Promise((resolve,reject)=>{
      const tx=database.transaction(name,method==='put'?'readwrite':'readonly');
      const result=tx.objectStore(name)[method](key);
      tx.oncomplete=()=>resolve(result.result);
      tx.onabort=tx.onerror=()=>reject(tx.error||new Error('存档失败'));
    });
  }
  function safeUnderlay(p) {
    return p && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(p.imageDataUrl||'')?
      {imageDataUrl:p.imageDataUrl,imageName:String(p.imageName||'户型图'),refOpacity:Math.max(0,Math.min(100,Number(p.refOpacity??58))),refVisible:p.refVisible!==false} : {};
  }
  const idOK=id=>typeof id==='string' && /^[\w.-]{1,96}$/.test(id) && !(id in Object.prototype);
  function validate(file) {
    if(file?.技术存档?.designSummary&&!file.技术存档.design)
      throw new Error('这是旧版作业摘要。请导入旧包中的 design.json 或设计器保存的完整方案。');
    const s=Design.clone(file?.技术存档?.design||file);
    const bad=()=>{throw new Error('方案内容无效，当前项目已保留')};
    const num=n=>Number.isFinite(n)&&Math.abs(n)<1e7;
    const arr=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(num);
    const point=o=>num(o?.x)&&num(o?.y);
    const unique=list=>list.every(p=>idOK(p?.id))&&new Set(list.map(p=>p.id)).size===list.length;
    const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>!(k in Object.prototype));
    if(!plain(s)||(s.rooms&&!plain(s.rooms))||(s.design&&!plain(s.design))||s.design?.schema>2)bad();
    if(!s||!Array.isArray(s.furniture)||s.furniture.length>2000||!unique(s.furniture))bad();
    for(const f of s.furniture) {
      if(![f.cx,f.cy,f.w,f.d,f.rot].every(num)||f.w<=0||f.d<=0||!idOK(f.type)||typeof f.name!=='string')bad();
      if(f.counterId!==undefined&&(f.type!=='dishwasher'||!idOK(f.counterId)))bad();
      if(f.locked!==undefined&&typeof f.locked!=='boolean')bad();
      if(typeof f.color!=='string'||!/^#[a-f\d]{6}$/i.test(f.color))f.color=typeColor(f.type);
    }
    s.title=String(s.title||'导入方案').slice(0,80);
    const g=s.geometry;
    if(g){
      if(!plain(g)||!Array.isArray(g.walls)||g.walls.length>3000||!Array.isArray(g.rooms)||g.rooms.length>500||!unique(g.rooms))bad();
      for(const w of g.walls)if(!Array.isArray(w)||!arr(w.slice(0,4),4)||!['b','e','n','low'].includes(w[4])||w.length>6||(w.length===6&&(!num(w[5])||w[5]<=0)))bad();
      for(const r of g.rooms){
        if(!Array.isArray(r.poly)||r.poly.length<3||r.poly.length>20000||!r.poly.every(p=>arr(p,2))||(r.at&&!arr(r.at,2)))bad();
        if(r.mat&&!Object.hasOwn(MATS,r.mat))r.mat='wood';
        r.name=String(r.name||'未命名空间');
      }
      const o=g.openings||{};
      if(!plain(o))bad();
      for(const key of ['doors','wins','slides','bayLintels'])if(o[key]&&(!Array.isArray(o[key])||o[key].length>1500))bad();
      for(const d of o.doors||[])if(!arr(d.h,2)||!arr(d.o,2)||!arr(d.c,2)||!arr(d.rect,4)||!num(d.len))bad();
      for(const v of [...(o.wins||[]),...(o.bayLintels||[]),...(o.slides||[]).map(sl=>sl.rect)])if(!arr(v,4))bad();
      if(g.refPlacement&&(!point(g.refPlacement)||!num(g.refPlacement.w)||!num(g.refPlacement.h)||g.refPlacement.w<=0||g.refPlacement.h<=0))bad();
      if(g.calib&&(!num(g.calib.factor)||g.calib.factor<=0||!point(g.calib.a)))bad();
      if(g.calib?.placement&&(!point(g.calib.placement)||!num(g.calib.placement.w)||!num(g.calib.placement.h)))bad();
      if(!['custom','ai-draft','template'].includes(g.source))g.source='custom';
    }
    if(s.measures&&(!Array.isArray(s.measures)||!s.measures.every(m=>point(m.a)&&point(m.b))))bad();
    if(s.demolished&&(!Array.isArray(s.demolished)||!s.demolished.every(id=>/^w\d+$/.test(id))))bad();
    for(const [id,info] of Object.entries(s.rooms||{})) {
      if(!idOK(id)||!plain(info))bad();
      if(!Object.hasOwn(MATS,info.mat))info.mat='wood';
      if(info.ceiling&&!Object.hasOwn(Design.ceilings,info.ceiling))bad();
      if(info.wallArea!=null&&(!num(info.wallArea)||info.wallArea<0))bad();
      if(info.counterUse!==undefined){
        const use=info.counterUse;
        if(!plain(use)||!Number.isInteger(use.count)||use.count<0||use.count>99||
          typeof use.devices!=='string'||use.devices.length>100)bad();
      }
      if(info.name)info.name=String(info.name);
    }
    Design.init(s);
    const d=s.design;
    if(d.style&&!Object.hasOwn(Design.themes,d.style))bad();
    if(!Array.isArray(d.defects)||d.defects.length>1500||!unique(d.defects)||
      new Set(d.defects.map(r=>r.code)).size!==d.defects.length)bad();
    for(const item of d.defects){
      if(!plain(item)||!/^R\d{2,5}$/.test(item.code)||!Design.checklist.some(([k])=>item.stage===k)||
        !Object.hasOwn(Design.defectStates,item.state)||![item.createdAt,item.updatedAt].every(Number.isFinite)||
        item.verifiedAt!=null&&!Number.isFinite(item.verifiedAt)||
        !['text','owner','result','due','verifiedStamp','location'].every(k=>typeof item[k]==='string'&&item[k].length<=600)||
        !item.text.trim()||item.due&&!/^\d{4}-\d\d-\d\d$/.test(item.due)||
        item.state==='closed'&&(!item.result.trim()||!item.verifiedAt||!item.verifiedStamp))bad();
      if(item.ref&&(!plain(item.ref)||!['room','point','furn'].includes(item.ref.kind)||!idOK(item.ref.id)))bad();
    }
    if(!Array.isArray(d.decisions)||d.decisions.length>12)bad();
    for(const record of d.decisions){
      if(!plain(record)||typeof record.title!=='string'||typeof record.stamp!=='string'||
        !Number.isFinite(record.time)||!Number.isFinite(record.amount)||
        ![record.notes,record.warnings].every(list=>Array.isArray(list)&&list.length<=24&&list.every(t=>typeof t==='string')))bad();
    }
    for(const key of ['brief','residents','lastGoal','pending','style'])if(d[key]!=null&&typeof d[key]!=='string')bad();
    for(const key of ['knownScale','dirty','review'])if(typeof d[key]!=='boolean')bad();
    if(![d.target,d.height,d.loss].every(x=>Number.isFinite(x)&&x>=0)||d.height<100||d.height>20000||d.loss>100||d.target>1e8)bad();
    if(!Array.isArray(d.points)||!unique(d.points)||d.points.length>2500||!Array.isArray(d.extras)||!unique(d.extras))bad();
    for(const p of d.points)if(!point(p)||!idOK(p.code)||!Object.hasOwn(Design.kinds,p.kind)||typeof p.group!=='string'||
      (p.height!=null&&(!num(p.height)||p.height<0))||(p.watts!=null&&(!num(p.watts)||p.watts<0))||
      (p.reserveType!=null&&(p.kind!=='appliance'||!Design.appliances.has(p.reserveType)||!!p.itemId))||
      (p.itemId&&!idOK(p.itemId))||(p.controls&&!idOK(p.controls))||
      ['anchorX','anchorY','anchorRot'].some(k=>p[k]!=null&&!num(p[k])))bad();
    if(new Set(d.points.map(p=>p.code)).size!==d.points.length||!plain(d.tasks)||!plain(d.prices))bad();
    for(const t of Object.values(d.tasks))if(!plain(t)||t.time!=null&&!Number.isFinite(t.time))bad();
    for(const key of Object.keys(d.prices))if(!idOK(key)||!num(d.prices[key])||d.prices[key]<0)bad();
    for(const line of d.extras)if(!Object.hasOwn(Design.groups,line.group)||!num(line.price)||!num(line.qty)||line.price<0||line.qty<0)bad();
    if(!idOK(s.projectId))s.projectId=uid();
    for(const key of ['cloudId','shareUrl','underlay','chat','draft','imageDataUrl','refDataUrl','thumbnailDataUrl','savedAt'])delete s[key];
    return s;
  }
  async function load(id) {
    const rec=await access('projects','get',id);
    if(!rec)throw new Error('找不到本机项目');
    return {...rec,state:validate(rec.state),chat:safeChat(rec.chat||[]),image:safeUnderlay(await access('images','get',id))};
  }
  async function initial() {
    try{return await recoverLast();}catch(e){backupInvalid();throw e;}
  }
  async function recoverLast() {
    const last=getLocal(active);
    if(last!=null&&!Array.isArray(last.furniture))throw new Error('本机存档不兼容');
    if(last?.projectId) {
      try {const rec=await load(last.projectId);if(rec.savedAt>=last.savedAt)return rec;}catch{}
      const image=await access('images','get',last.projectId).catch(()=>null);
      return {state:validate(last),image:safeUnderlay(image)};
    }
    const old=getLocal(legacy);
    if(last?.furniture)return {state:validate(last),image:last.geometry?.source==='template'?{}:safeUnderlay(old)};
    if(old?.imageDataUrl)return {image:safeUnderlay(old)};
    return null;
  }
  const safeChat=chat=>chat.slice(-60).map(({user,text,scope,prompts})=>({user,text,scope,prompts}));
  async function persist(s,image,chat,updateImage=false) {
    const current=++serial;
    const id=s.projectId ||= uid();
    const savedAt=Date.now();
    const rec={id,savedAt,state:Design.clone(s),chat:Design.clone(safeChat(chat))};
    try {
      if(updateImage&&image.imageDataUrl)await access('images','put',{...image,id});
      if(current!==serial&&s.projectId===state.projectId)return;
      await access('projects','put',rec);
      if(current===serial) {
        if(preserveActive)return status('旧档已保护，请备份',true);
        localStorage.setItem(active,JSON.stringify({...rec.state,savedAt}));
        status('已存本机');
      }
    }catch {
      if(current===serial){
        try{
          if(preserveActive)return status('旧档已保护，请备份',true);
          localStorage.setItem(active,JSON.stringify({...rec.state,savedAt}));
          status('仅存方案，请备份',true);
        }catch{status('存储受限，请备份',true);}
      }
    }
  }
  function status(label,warning=false) {
    document.querySelector('#saved span').textContent=label;
    document.querySelector('#saved').classList.toggle('warning',warning);
  }
  // 采纳后只把最近的一组比选放进本机版本记录，追加过调整的比选仅供回看。
  function pairKey(s){
    const last=s.design.decisions.at(-1);
    return last&&s.projectId?'pair-'+s.projectId+'-'+last.time+'-'+last.stamp:'';
  }
  // 比选时的物件与现在可撤回的项目是两个基准。这里仅保留判断尺寸、移动、移除所需的字段。
  function inventory(items){
    if(!Array.isArray(items)||items.length>2000||items.some(f=>!idOK(f?.id)||!idOK(f.type)||
      typeof f.name!=='string'||![f.cx,f.cy,f.w,f.d,f.rot].every(Number.isFinite)))return [];
    return items.map(({id,type,name,cx,cy,w,d,rot})=>({id,type,name,cx,cy,w,d,rot}));
  }
  function archive(s,pair){
    if(!pairKey(s))return null;
    let source=pair;
    while(source&&source.options.length!==2)source=source.parent;
    if(!source||![0,1].includes(source.index))return null;
    const {goal,request,options,index:chosen}=source;
    const reference=inventory(source.reference??source.base?.furniture);
    return Design.clone({key:pairKey(s),chosen,goal,request,options,reference,adjusted:source!==pair});
  }
  async function loadArchive(s){
    const id=pairKey(s);
    if(!id)return null;
    const row=await access('versions','get',id);
    if(row?.projectId!==s.projectId||row.pair?.key!==id)return null;
    // 兼容旧比选记录，使用同一条版本中的采纳前快照。
    return {...row.pair,reference:inventory(row.pair.reference??row.state?.furniture)};
  }
  const drawingLayers=['layout','hard','soft','electric'];
  const content=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  // packGeometry 每次保存都会刷新 updatedAt，现场记录的时间仍需比较。
  const drawing=({geometry:{updatedAt,...geometry},demolished})=>content({geometry,demolished});
  const baseContent=({geometry:{updatedAt,...geometry},...s})=>content({...s,geometry});
  function validSelection(sel){
    if(sel==null)return true;
    if(!sel||typeof sel!=='object'||Array.isArray(sel))return false;
    if(sel.kind==='all')return true;
    if(!['furn','room','wall','point'].includes(sel.kind)||!idOK(sel.id))return false;
    if(sel.link!==undefined&&(sel.kind!=='point'||!idOK(sel.link)))return false;
    return sel.ids===undefined||sel.kind==='point'&&Array.isArray(sel.ids)&&sel.ids.length<=2500&&
      sel.ids.includes(sel.id)&&sel.ids.every(idOK);
  }
  function readOption(s,raw){
    const state=validate(raw.state);
    if(state.projectId!==s.projectId||!state.geometry||typeof raw.title!=='string'||
      !drawingLayers.includes(raw.layer)||!validSelection(raw.focus)||
      ![raw.notes,raw.warnings,raw.highlights,raw.prompts||[]].every(a=>Array.isArray(a)&&a.every(t=>typeof t==='string')))
      throw new Error('本机对比记录不完整，已保留当前方案。');
    const {title,notes,warnings,highlights,focus,layer,placement,prompts}=Design.clone(raw);
    return {state,title,notes,warnings,highlights,focus,layer,placement,prompts,price:Design.budget(state).total};
  }

  // 预览放在项目记录的独立字段，永不写入项目 state、localStorage 兜底、分享或交付文件。
  function packDraft(preview,chat,view){
    const levels=[];
    for(let p=preview;p;p=p.parent){
      const {options,index,goal,request,archived,reviews,override}=p;
      const reference=p.reference&&inventory(p.reference);
      levels.push({options,index,goal,request,archived,reviews,override,reference,lastView:p.lastView});
    }
    return Design.clone({version:1,at:Date.now(),base:baseContent(preview.base),
      levels,view,layer:preview.layer,selection:preview.selection,chat:safeChat(chat)});
  }
  function unpackDraft(s,draft){
    if(!draft||draft.version!==1||!Array.isArray(draft.levels)||!draft.levels.length||
      !drawingLayers.includes(draft.layer)||!drawingLayers.includes(draft.view)||!Array.isArray(draft.chat))return null;
    try{
      if(draft.base!==baseContent(s))return null;
      const base=Design.clone(s),original=Design.budget(base).total,plan=drawing(s);
      const records=({design:d})=>content([d.tasks,d.defects,d.decisions]);
      const committed=records(s);
      const selection=draft.selection;
      if(!validSelection(selection))return null;
      let parent=null;
      for(const item of draft.levels.slice().reverse()){
        const {index,goal,request,archived,reviews,override,lastView}=item;
        if(!Array.isArray(item.options)||![1,2].includes(item.options.length)||!Number.isInteger(index)||
          index< -1||index>=item.options.length||archived!=null&&(![0,1].includes(archived)||item.options.length!==2)||
          !validSelection(override)||lastView!==undefined&&!drawingLayers.includes(lastView)||
          goal!=null&&typeof goal!=='string'||request!=null&&typeof request!=='string'||
          reviews!=null&&(typeof reviews!=='object'||Array.isArray(reviews)||Object.entries(reviews).some(([key,list])=>
            !['0','1','-1'].includes(key)||!Array.isArray(list)||list.some(t=>typeof t!=='string'))))return null;
        const options=item.options.map(o=>readOption(s,o));
        if(options.some(o=>drawing(o.state)!==plan||records(o.state)!==committed))return null;
        const reference=item.reference&&inventory(item.reference);
        if(item.reference!=null&&(!Array.isArray(item.reference)||reference.length!==item.reference.length))return null;
        parent={parent,base,options,goal,request,index,archived,reviews,override,reference,original,selection,lastView,layer:draft.layer};
      }
      return {pair:parent,view:draft.view,chat:Design.clone(safeChat(draft.chat))};
    }catch{return null;}
  }
  async function stash(preview,chat,view){
    const id=preview.base.projectId,draft=packDraft(preview,chat,view),epoch=serial;
    const database=await db();
    // 只在原项目仍相同时写入同一条记录，避免后到的预览把其他页面新改的报价、现场记录或底图写回旧版。
    return new Promise((resolve,reject)=>{
      const tx=database.transaction('projects','readwrite'),store=tx.objectStore('projects');
      let updated=false;
      const req=store.get(id);
      req.onsuccess=()=>{
        const rec=req.result;
        if(serial!==epoch||!rec||rec.id!==id||baseContent(rec.state)!==draft.base)return;
        store.put({...rec,draft});
        updated=true;
      };
      tx.oncomplete=()=>resolve(updated);
      tx.onabort=tx.onerror=()=>reject(tx.error||new Error('预览暂存失败'));
    });
  }

  function activate(rec){
    ++serial;
    try{
      if(preserveActive)return status('旧档已保护，请备份',true);
      localStorage.setItem(active,JSON.stringify({...rec.state,savedAt:rec.savedAt}));
      status('预览已暂存');
    }catch{status('预览在本机项目中',true);}
  }
  function recall(s,record){
    if(!record||!record.key||record.key!==pairKey(s)||![0,1].includes(record.chosen)||record.options?.length!==2)return null;
    const {chosen,goal,request}=record;
    const options=record.options.map(o=>readOption(s,o));
    const body=({design,rooms,wallFinish,furniture,measures,demolished})=>{
      const {decisions,...rest}=design;
      return content({rooms,wallFinish,furniture,measures,demolished,design:rest});
    };
    const geometry=drawing(s);
    const sameDrawing=options.every(o=>drawing(o.state)===geometry);
    const adjusted=!!record.adjusted;
    const readOnly=adjusted||!sameDrawing||body(s)!==body(options[chosen].state);
    if(!readOnly)for(const o of options){
      o.state.title=s.title;
      o.state.design.decisions=Design.clone(s.design.decisions);
    }
    return {chosen,goal,request,options,adjusted,reference:inventory(record.reference),
      readOnly,sameDrawing,base:Design.clone(s),original:Design.budget(s).total};
  }
  async function snapshot(s,title,pair=null) {
    const row={id:pair?.key||uid(),projectId:s.projectId,title,savedAt:Date.now(),state:Design.clone(s)};
    if(pair)row.pair=pair;
    return access('versions','put',row);
  }
  const list=name=>access(name,'getAll').then(rows=>rows.sort((a,b)=>(b.draft?.at||b.savedAt)-(a.draft?.at||a.savedAt)));
  return {initial,load,validate,safeUnderlay,persist,snapshot,list,status,inventory,packDraft,unpackDraft,stash,activate,pairKey,archive,loadArchive,recall};
})();
