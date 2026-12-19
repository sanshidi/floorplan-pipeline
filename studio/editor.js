/* 复用原设计器的墙线、门窗、SVG、撤销与触屏交互。共享状态只在提交后存档。 */
'use strict';
let imageRef={}, chat=[], preview=null, ready=false, revision=0, currentLayer='layout', fitScale=.05;
const loadPipeline=()=>imageRef;
function savePipeline(patch){
  Object.assign(imageRef,patch);
  if ('refVisible' in patch || 'refOpacity' in patch) save(true);
  return imageRef;
}
function fixState(s){
  const d = defaultState();
  s.title = s.title || d.title;
  s.rooms = Object.assign({}, s.geometry ? {} : d.rooms, s.rooms || {});
  s.demolished = s.demolished || []; s.measures = s.measures || []; s.wallFinish = s.wallFinish || 'warm-white';
  Object.keys(s.rooms||{}).forEach(id => { s.rooms[id].wall = s.rooms[id].wall || s.wallFinish; });
  if (!s.geometry) s.geometry = d.geometry;
  return Design.init(s);
}
function syncRoomStateFromROOMS(target){
  const st = target || state;
  const next = {};
  ROOMS.forEach(r => {
    const prev = st.rooms && st.rooms[r.id];
    next[r.id] = {
      ...(prev||{}),
      name: (prev && prev.name) || r.name,
      mat: (prev && prev.mat) || r.mat || 'wood',
      wall: (prev && prev.wall) || st.wallFinish || 'warm-white'
    };
  });
  st.rooms = next;
}
function applyGeometry(g, opt){
  opt = opt || {};
  WALLS = WallWorkbench.cloneWalls(g.walls);
  ROOMS = WallWorkbench.cloneRooms(g.rooms || []);
  GEOM_SOURCE = g.source || 'custom';
  GEOM_CALIB = g.calib || null;
  if (g.openings) applyOpeningsPack(g.openings);
  else if (GEOM_SOURCE === 'custom' || GEOM_SOURCE === 'ai-draft') clearOpenings();
  else {
    resetOpeningsToTemplate();
    // 旧存档无 openings 字段：若已标定，按 calib 原点缩放样板门窗以匹配已缩放墙体
    if (GEOM_CALIB && GEOM_CALIB.factor && GEOM_CALIB.a){
      const o = GEOM_CALIB.a, f = GEOM_CALIB.factor;
      WINS = WallWorkbench.scaleWins(WINS, o, f);
      DOORS = WallWorkbench.scaleDoors(DOORS, o, f);
      SLIDES = WallWorkbench.scaleSlides(SLIDES, o, f);
      BAY_LINTELS = WallWorkbench.scaleWins(BAY_LINTELS, o, f);
    }
  }
  if (g.refPlacement) REF_PLACEMENT = {x:g.refPlacement.x, y:g.refPlacement.y, w:g.refPlacement.w, h:g.refPlacement.h};
  else if (GEOM_CALIB && GEOM_CALIB.placement) REF_PLACEMENT = {x:GEOM_CALIB.placement.x, y:GEOM_CALIB.placement.y, w:GEOM_CALIB.placement.w, h:GEOM_CALIB.placement.h};
  else if (GEOM_CALIB && GEOM_CALIB.factor && GEOM_CALIB.a) REF_PLACEMENT = WallWorkbench.scalePlacement(
    {x:TEMPLATE_BOUNDS.x, y:TEMPLATE_BOUNDS.y, w:TEMPLATE_BOUNDS.w, h:TEMPLATE_BOUNDS.h}, GEOM_CALIB.a, GEOM_CALIB.factor);
  else REF_PLACEMENT = {x:TEMPLATE_BOUNDS.x, y:TEMPLATE_BOUNDS.y, w:TEMPLATE_BOUNDS.w, h:TEMPLATE_BOUNDS.h};
  applyRefPlacementAttrs();
  if (!opt.skipRoomsState) syncRoomStateFromROOMS();
  if (!opt.skipSave){
    state.geometry = WallWorkbench.packGeometry(WALLS, ROOMS, packGeomMeta());
  }
  try { window.__geomDirty = true; } catch(e) {}
  if (!opt.silent){
    updateGeomBadge();
    renderOpenings();
    renderDims();
    renderAll();
    try { window.View3D && window.View3D.sync && window.View3D.sync(true); } catch(e) {}
  }
}
function hydrateGeometryFromState(){
  const g = WallWorkbench.unpackGeometry(state.geometry);
  if (g){
    applyGeometry(g, {silent:true, skipSave:true});
  } else {
    WALLS = WallWorkbench.cloneWalls(TEMPLATE_WALLS);
    ROOMS = WallWorkbench.cloneRooms(TEMPLATE_ROOMS);
    GEOM_SOURCE = 'template';
    GEOM_CALIB = null;
    resetOpeningsToTemplate();
    resetRefPlacement();
  }
  updateGeomBadge();
}
function persistGeometry(){
  state.geometry = WallWorkbench.packGeometry(WALLS, ROOMS, packGeomMeta());
  try { savePipeline({geomSource:GEOM_SOURCE, scaleCalib:GEOM_CALIB, refPlacement: REF_PLACEMENT}); } catch(e) {}
  updateGeomBadge();
}

function updateGeomBadge() {
  const count=ROOMS.filter(r=>r.counted!==false).length;
  $('#geomBadge').textContent=`${WALLS.length} 段墙 · ${count} 个空间 · ${GEOM_CALIB?'已标定':state.design.knownScale?'图纸尺寸':'待标定'}`;
}
const PX_MM = 25.4 / 96;                       // 1 CSS px = 0.2646 mm
const COARSE = matchMedia('(pointer:coarse)').matches;   // iPad / 手机等触屏为主的设备
const TAP = COARSE ? 9 : 4;                    // 手指按下后移动超过该像素才算拖动
const narrow = () => matchMedia('(max-width:820px)').matches;
const TEMPLATE_BOUNDS = {x:-1850, y:-1750, w:15600, h:14100};
function entryEdge(){
  if(GEOM_SOURCE==='template'&&!GEOM_CALIB)return '';
  const entry=DOORS.find(d=>d.entry);
  if(!entry||!WALLS.length)return '';
  const [x,y,u,v]=entry.rect;
  const [ox,oy]=entry.o;
  const box=WallWorkbench.bboxOfWalls(WALLS),mx=(x+u)/2,my=(y+v)/2;
  if(oy<-.5&&my>box.y+box.h-1250)return 'bottom';
  if(oy>.5&&my<box.y+1250)return 'top';
  if(ox<-.5&&mx>box.x+box.w-1250)return 'right';
  if(ox>.5&&mx<box.x+1250)return 'left';
  return '';
}
function framedBounds(){
  const box=WallWorkbench.bboxOfWalls(WALLS);
  const edge=entryEdge();
  if(edge==='bottom'||edge==='top')box.h+=460;
  if(edge==='left'||edge==='right')box.w+=460;
  if(edge==='top')box.y-=460;
  if(edge==='left')box.x-=460;
  return box;
}
function BOUNDS(){
  if (GEOM_SOURCE === 'custom' || GEOM_SOURCE === 'ai-draft'){
    if (WALLS.length && !(state.design.review && imageRef.imageDataUrl)) return framedBounds();
    // 空白临摹：用参照底图范围，避免 view 塌缩
    return {x: REF_PLACEMENT.x, y: REF_PLACEMENT.y, w: REF_PLACEMENT.w, h: REF_PLACEMENT.h};
  }
  return GEOM_CALIB ? framedBounds() : TEMPLATE_BOUNDS;
}
function currentOpenings(){
  return {wins: WINS, doors: DOORS, slides: SLIDES, bayLintels: BAY_LINTELS};
}
function resetOpeningsToTemplate(){
  WINS = WallWorkbench.cloneWins(TEMPLATE_WINS);
  DOORS = WallWorkbench.cloneDoors(TEMPLATE_DOORS);
  SLIDES = WallWorkbench.cloneSlides(TEMPLATE_SLIDES);
  BAY_LINTELS = WallWorkbench.cloneWins(TEMPLATE_BAY_LINTELS);
}
function clearOpenings(){
  WINS = []; DOORS = []; SLIDES = []; BAY_LINTELS = [];
}
function applyOpeningsPack(o){
  if (!o){ resetOpeningsToTemplate(); return; }
  WINS = WallWorkbench.cloneWins(o.wins || []);
  DOORS = WallWorkbench.cloneDoors(o.doors || []);
  SLIDES = WallWorkbench.cloneSlides(o.slides || []);
  BAY_LINTELS = WallWorkbench.cloneWins(o.bayLintels || []);
}
function applyRefPlacementAttrs(){
  const img = document.getElementById('refBg');
  if (!img) return;
  img.setAttribute('x', REF_PLACEMENT.x);
  img.setAttribute('y', REF_PLACEMENT.y);
  img.setAttribute('width', REF_PLACEMENT.w);
  img.setAttribute('height', REF_PLACEMENT.h);
}
function resetRefPlacement(){
  REF_PLACEMENT = {x: TEMPLATE_BOUNDS.x, y: TEMPLATE_BOUNDS.y, w: TEMPLATE_BOUNDS.w, h: TEMPLATE_BOUNDS.h};
  applyRefPlacementAttrs();
}
function packGeomMeta(){
  return {
    source: GEOM_SOURCE,
    calib: GEOM_CALIB,
    openings: currentOpenings(),
    refPlacement: {x: REF_PLACEMENT.x, y: REF_PLACEMENT.y, w: REF_PLACEMENT.w, h: REF_PLACEMENT.h}
  };
}
const $ = s => document.querySelector(s);
const svg = $('#plan');


/* ======================= 状态 / 历史 / 存储 ======================= */

let state = Design.init(defaultState());
const ui = {tool:'select', sel:null, selWalls:new Set(), mA:null, mCur:null, wbA:null, wbCur:null, calibA:null, calibB:null,
  refOnTop:true, lastStagePt:null, angleSnap:true,
  layers:{dims:true, labels:true, furn:true, grid:false, bearing:false, wallSnap:true}};
let view = {x0:0, y0:0, s:.06};
const undoStack = [], redoStack = [];
hydrateGeometryFromState();


function save(withImage=false) {
  if(!ready||preview)return;
  state.geometry=WallWorkbench.packGeometry(WALLS,ROOMS,packGeomMeta());
  return Projects.persist(state,imageRef,chat,withImage);
}
const snap = () => {
  state.geometry = WallWorkbench.packGeometry(WALLS, ROOMS, packGeomMeta());
  return JSON.stringify(state);
};

function commit(before,{freshGeometry=false}={}) {
  if(preview)return;
  const old=JSON.parse(before);
  if(!freshGeometry&&JSON.stringify(old.geometry.walls)!==JSON.stringify(WALLS) &&
     JSON.stringify(old.geometry.rooms)===JSON.stringify(ROOMS) &&
     JSON.stringify(GEOM_CALIB)===JSON.stringify(old.geometry.calib) && (WALLS.length||ROOMS.length)) {
    state.design.dirty=true;
  }
  clearUndoLinks();
  undoStack.push(before);
  if(undoStack.length>120)undoStack.shift();
  redoStack.length=0;
  revision++;
  save();
  if(ready&&(resumeProject||old.design.dirty!==state.design.dirty||old.design.review!==state.design.review))renderChat();
}
function mutate(fn){
  if(preview) return toast('请先采纳或放弃预览');
  const b=snap();
  fn();
  commit(b);
  renderAll();
}
function clearUndoLinks(){
  let changed=false;
  for(const m of chat){
    if(!m.actions?.some(([key])=>key==='undo'))continue;
    m.actions=m.actions.filter(([key])=>key!=='undo');changed=true;
  }
  if(changed&&ready)renderChat();
}
function restoreState(s){
  clearUndoLinks();
  revision++;
  const oldScale=JSON.stringify(GEOM_CALIB);
  state = fixState(s);
  hydrateGeometryFromState();
  if(oldScale!==JSON.stringify(GEOM_CALIB))fitView();
  if(state.design.review&&imageRef.imageDataUrl)savePipeline({refVisible:true});
  syncRefControls();renderChat();
  validateSel();
  save();
  renderOpenings();
  renderDims();
  renderAll();
  try { window.View3D && window.View3D.sync && window.View3D.sync(true); } catch(e) {}
}
function undo(){ if(preview)return; if (!undoStack.length) return toast(tr('没有可撤销的操作', 'Nothing to undo')); redoStack.push(snap()); restoreState(JSON.parse(undoStack.pop())); }
function redo(){ if(preview)return; if (!redoStack.length) return; undoStack.push(snap()); restoreState(JSON.parse(redoStack.pop())); }

function validateSel(){
  if(!ui.sel)return;
  const {kind,id}=ui.sel;
  if((kind==='furn'&&!getF(id)) || (kind==='room'&&!ROOMS.some(r=>r.id===id)) ||
     (kind==='point'&&!state.design.points.some(p=>p.id===id)) || (kind==='wall'&&!WALLS[+id.slice(1)]))ui.sel=null;
}
const getF = id => state.furniture.find(f => f.id === id);

/* ======================= 几何工具 ======================= */
const area = poly => Math.abs(poly.reduce((a,p,i) => { const q = poly[(i+1)%poly.length]; return a + p[0]*q[1] - q[0]*p[1]; }, 0)) / 2 / 1e6;
const perim = poly => poly.reduce((a,p,i) => { const q = poly[(i+1)%poly.length]; return a + Math.hypot(q[0]-p[0], q[1]-p[1]); }, 0) / 1000;
const bbox = poly => { const xs = poly.map(p=>p[0]), ys = poly.map(p=>p[1]); return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]; };
function aabb(f){ const a = f.rot*Math.PI/180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); return {hw:f.w/2*c + f.d/2*s, hh:f.w/2*s + f.d/2*c}; }
const fmt = (n, d=2) => n.toFixed(d);
const norm = a => ((Math.round(a) % 360) + 360) % 360;
function snapRects(){
  const walls = WALLS.filter((w,i) => !state.demolished.includes('w'+i)).map(w => WallWorkbench.wallAABB(w));
  return walls.concat(WINS);
}

/* ======================= 颜色 / 材质图案 ======================= */
function hex2rgb(h){ h = h.replace('#',''); if (h.length===3) h = h.split('').map(c=>c+c).join(''); const n = parseInt(h,16); return [(n>>16)&255,(n>>8)&255,n&255]; }
function shade(h,k){ const f = v => Math.max(0,Math.min(255,Math.round(k>1 ? v+(255-v)*(k-1)*2 : v*k))); return '#'+hex2rgb(h).map(v=>f(v).toString(16).padStart(2,'0')).join(''); }

function buildDefs(){
  const plank = (id,base,line) => `<pattern id="m-${id}" patternUnits="userSpaceOnUse" width="1800" height="360">
      <rect width="1800" height="360" fill="${base}"/>
      <path d="M0 0H1800M0 180H1800M1200 0V180M600 180V360" stroke="${line}" stroke-width="10"/>
      <path d="M100 70Q500 60 900 85T1700 75M200 260Q700 250 1100 275T1750 262" stroke="${line}" stroke-width="5" fill="none" opacity=".45"/></pattern>`;
  const tile = (id,size,base,line) => `<pattern id="m-${id}" patternUnits="userSpaceOnUse" width="${size}" height="${size}">
      <rect width="${size}" height="${size}" fill="${base}"/><path d="M0 0H${size}M0 0V${size}" stroke="${line}" stroke-width="10"/></pattern>`;
  $('#defs').innerHTML =
    plank('wood','#dcc09a','#bf9d70') + plank('walnut','#a57c56','#80593a') +
    tile('tile800',800,'#ece7de','#d3cabb') + tile('tile600',600,'#e2e6e3','#c4cbc6') + tile('antislip',300,'#d6dbd7','#b3bab4') +
    `<pattern id="m-marble" patternUnits="userSpaceOnUse" width="1200" height="1200">
      <rect width="1200" height="1200" fill="#f3f0ea"/><path d="M0 0H1200M0 0V1200" stroke="#dcd5c8" stroke-width="10"/>
      <path d="M-50 300C250 260 380 520 700 470S1100 640 1260 600M200 1200C300 950 520 980 640 820" stroke="#d6cfc2" stroke-width="12" fill="none"/></pattern>
    <pattern id="m-terrazzo" patternUnits="userSpaceOnUse" width="500" height="500">
      <rect width="500" height="500" fill="#e8e1d5"/>
      <circle cx="60" cy="80" r="22" fill="#b9a58c"/><circle cx="310" cy="140" r="16" fill="#8fa3a0"/><circle cx="190" cy="330" r="26" fill="#c9b7a2"/>
      <circle cx="420" cy="400" r="18" fill="#a88f76"/><circle cx="90" cy="440" r="12" fill="#8fa3a0"/><circle cx="440" cy="40" r="10" fill="#b9a58c"/></pattern>
    <pattern id="m-carpet" patternUnits="userSpaceOnUse" width="120" height="120">
      <rect width="120" height="120" fill="#c9c3d3"/><circle cx="30" cy="30" r="8" fill="#bab3c6"/><circle cx="90" cy="90" r="8" fill="#bab3c6"/></pattern>
    <pattern id="m-solid" patternUnits="userSpaceOnUse" width="100" height="100"><rect width="100" height="100" fill="#e8e4dc"/></pattern>
    <pattern id="m-bamboo" patternUnits="userSpaceOnUse" width="1800" height="360"><rect width="1800" height="360" fill="#e6d3a7"/><path d="M0 0H1800M0 180H1800" stroke="#cbb88a" stroke-width="8"/></pattern>
    <pattern id="m-laminate" patternUnits="userSpaceOnUse" width="1800" height="360"><rect width="1800" height="360" fill="#b8a082"/><path d="M0 0H1800M0 180H1800" stroke="#9a8568" stroke-width="8"/></pattern>
    <pattern id="m-whiteTile" patternUnits="userSpaceOnUse" width="600" height="600"><rect width="600" height="600" fill="#f8f8f8"/><path d="M0 0H600M0 0V600" stroke="#ddd" stroke-width="10"/></pattern>
    <pattern id="m-grayTile" patternUnits="userSpaceOnUse" width="600" height="600"><rect width="600" height="600" fill="#d4cfc9"/><path d="M0 0H600M0 0V600" stroke="#b8b2ab" stroke-width="10"/></pattern>
    <pattern id="m-porcelain" patternUnits="userSpaceOnUse" width="800" height="800"><rect width="800" height="800" fill="#f5f5f5"/><path d="M0 0H800M0 0V800" stroke="#ddd" stroke-width="8"/></pattern>
    <pattern id="m-whiteMarble" patternUnits="userSpaceOnUse" width="1200" height="1200"><rect width="1200" height="1200" fill="#f8f6f0"/><path d="M0 0H1200M0 0V1200" stroke="#e0dcd2" stroke-width="8"/></pattern>
    <pattern id="m-darkMarble" patternUnits="userSpaceOnUse" width="1200" height="1200"><rect width="1200" height="1200" fill="#4a4a4a"/><path d="M0 0H1200M0 0V1200" stroke="#3a3a3a" stroke-width="8"/></pattern>
    <pattern id="m-beigeCarpet" patternUnits="userSpaceOnUse" width="120" height="120"><rect width="120" height="120" fill="#d2b48c"/><circle cx="30" cy="30" r="8" fill="#c4a67a"/><circle cx="90" cy="90" r="8" fill="#c4a67a"/></pattern>
    <pattern id="m-grayCarpet" patternUnits="userSpaceOnUse" width="120" height="120"><rect width="120" height="120" fill="#a8a29e"/><circle cx="30" cy="30" r="8" fill="#96908c"/><circle cx="90" cy="90" r="8" fill="#96908c"/></pattern>
    <pattern id="m-concrete" patternUnits="userSpaceOnUse" width="500" height="500"><rect width="500" height="500" fill="#9ca3af"/></pattern>
    <pattern id="m-slate" patternUnits="userSpaceOnUse" width="800" height="800"><rect width="800" height="800" fill="#708090"/><path d="M0 0H800M0 0V800" stroke="#5a6a7a" stroke-width="12"/></pattern>
    <pattern id="m-vinyl" patternUnits="userSpaceOnUse" width="1800" height="360"><rect width="1800" height="360" fill="#c4a882"/><path d="M0 0H1800M0 180H1800" stroke="#a88c68" stroke-width="6"/></pattern>
    <pattern id="grid" patternUnits="userSpaceOnUse" width="1000" height="1000">
      <path d="M500 0V1000M0 500H1000" stroke="#e5dfd3" stroke-width="8"/><path d="M0 0V1000M0 0H1000" stroke="#d8d0c1" stroke-width="14"/></pattern>`;
}

/* ======================= 家具图例 ======================= */
const ST = 'stroke="#3d3a34" stroke-width="1" vector-effect="non-scaling-stroke"';
const rc = (x,y,w,h,f,ex='') => `<rect x="${x}" y="${y}" width="${Math.max(0,w)}" height="${Math.max(0,h)}" fill="${f}" ${ST} ${ex}/>`;
const ec = (cx,cy,rx,ry,f,ex='') => `<ellipse cx="${cx}" cy="${cy}" rx="${Math.max(0,rx)}" ry="${Math.max(0,ry)}" fill="${f}" ${ST} ${ex}/>`;
const ln = (x1,y1,x2,y2,ex='') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${ST} ${ex}/>`;
const pa = (d,f='none',ex='') => `<path d="${d}" fill="${f}" ${ST} ${ex}/>`;
const DASH = 'stroke-dasharray="4 3"';

function furnSVG(t,w,d,c){
  const x = -w/2, y = -d/2, m = Math.min(w,d);
  switch (t){
    case 'bed': {
      let s = rc(x,y,w,d,'#fbf8f2','rx="30"') + rc(x,y,w,Math.min(90,d*.05),shade(c,.62),'rx="20"');
      const ph = Math.min(360,d*.18), py = y+150;
      if (w >= 1300){ const pw = (w-240)/2; s += rc(x+80,py,pw,ph,'#fff','rx="70"') + rc(x+160+pw,py,pw,ph,'#fff','rx="70"'); }
      else s += rc(x+80,py,w-160,ph,'#fff','rx="70"');
      const by = py+ph+110, bh = y+d-15-by;
      s += rc(x+15,by,w-30,bh,c,'rx="40"') + pa(`M${x+15} ${by+300}H${x+w-15}`,'none',DASH);
      s += pa(`M${x+w-15-Math.min(420,w*.3)} ${by}L${x+w-15} ${by}L${x+w-15} ${by+Math.min(420,w*.3)}Z`, shade(c,1.12));
      return s;
    }
    case 'sofa': case 'armchair': {
      const b = d*.24, a = Math.min(200,w*.13), n = t==='armchair' ? 1 : (w>2200 ? 3 : 2), cw = (w-2*a)/n, dk = shade(c,.85);
      let s = rc(x,y,w,d,dk,'rx="60"');
      for (let i=0;i<n;i++) s += rc(x+a+i*cw,y+b,cw,d-b-40,c,'rx="40"');
      return s + rc(x,y,w,b,dk,'rx="50"') + rc(x,y,a,d,dk,'rx="50"') + rc(x+w-a,y,a,d,dk,'rx="50"');
    }
    case 'cornersofa': {
      const k = Math.min(950,d*.56,w*.4), b = 220, dk = shade(c,.85);
      let s = pa(`M${x} ${y}H${x+w}V${y+k}H${x+k}V${y+d}H${x}Z`, dk);
      const cw = (w-b-200)/2;
      s += rc(x+b,y+b,cw,k-b-30,c,'rx="40"') + rc(x+b+cw,y+b,cw,k-b-30,c,'rx="40"') + rc(x+b,y+k,k-b-30,d-k-200,c,'rx="40"');
      return s + rc(x,y,w,b,dk,'rx="50"') + rc(x,y,b,d,dk,'rx="50"') + rc(x+w-200,y,200,k,dk,'rx="50"') + rc(x,y+d-200,k,200,dk,'rx="50"');
    }
    case 'nightstand': return rc(x,y,w,d,c,'rx="30"') + `<circle r="${m*.24}" fill="#fff6dd" ${ST}/>` + `<circle r="${m*.08}" fill="${shade(c,.8)}" ${ST}/>`;
    case 'wardrobe': {
      let s = rc(x,y,w,d,c) + ln(x+50,0,x+w-50,0);
      for (let hx = x+160; hx < x+w-100; hx += 180) s += ln(hx-45,-d*.28,hx+45,d*.28,'opacity=".6"');
      return s;
    }
    case 'cabinet': case 'shoecab': return rc(x,y,w,d,c) + ln(x,y+d,x+w,y);
    case 'dresser': return rc(x,y,w,d,c,'rx="20"') + rc(x+w*.2,y,w*.6,55,'#dfe9ee') + ec(0,d/2+180,160,140,shade(c,.9));
    case 'desk': return rc(x,y,w,d,c,'rx="20"') + rc(-w*.18,y+50,w*.36,45,'#555') + rc(-w*.14,y+d*.45,w*.28,d*.28,'#f4f4f4','rx="10"');
    case 'chair': return rc(x+25,y+d*.16,w-50,d*.84-10,c,'rx="60"') + rc(x,y,w,d*.2,shade(c,.78),'rx="40"');
    case 'bookshelf': { let s = rc(x,y,w,d,c); for (let bx = x+400; bx < x+w-50; bx += 400) s += ln(bx,y,bx,y+d); return s; }
    case 'baycushion': return rc(x,y,w,d,c,'rx="60"') + rc(x+60,y+80,w-120,Math.min(300,d*.2),'#fff','rx="60"') + rc(x+60,y+d-80-Math.min(300,d*.2),w-120,Math.min(300,d*.2),'#fff','rx="60"');
    case 'coffeetable': return rc(x,y,w,d,c,'rx="80"') + rc(x+60,y+60,w-120,d-120,shade(c,1.06),'rx="50"');
    case 'tvstand': return rc(x,y,w,d,c) + rc(x+w*.15,y+30,w*.7,55,'#3a3a3a');
    case 'rug': return rc(x,y,w,d,c,'rx="40" fill-opacity=".6"') + rc(x+90,y+90,w-180,d-180,'none','rx="30" stroke-dasharray="3 3" opacity=".6"');
    case 'plant': {
      let s = `<circle r="${m/2}" fill="${c}" fill-opacity=".85" ${ST}/>`;
      for (let k=0;k<8;k++) s += `<ellipse cx="0" cy="${-m*.27}" rx="${m*.1}" ry="${m*.21}" transform="rotate(${k*45})" fill="${shade(c,.8)}" ${ST}/>`;
      return s + `<circle r="${m*.1}" fill="#8a6a4a" ${ST}/>`;
    }
    case 'table': return rc(x,y,w,d,c,'rx="30"') + rc(x+50,y+50,w-100,d-100,'none','rx="20" opacity=".4"');
    case 'roundtable': return ec(0,0,w/2,d/2,c) + ec(0,0,w/2-50,d/2-50,'none','opacity=".4"');
    case 'counter': return rc(x,y,w,d,c) + ln(x,y+d-40,x+w,y+d-40,DASH);
    case 'stove': {
      let s = rc(x,y,w,d,'#2f2f2f','rx="20"'); const r = m*.26;
      const pts = w/d > 1.4 ? [[-w/4,0],[w/4,0]] : [[-w/4,-d/4],[w/4,-d/4],[-w/4,d/4],[w/4,d/4]];
      pts.forEach(([px,py]) => s += `<circle cx="${px}" cy="${py}" r="${r}" fill="none" stroke="#bbb" stroke-width="1" vector-effect="non-scaling-stroke"/><circle cx="${px}" cy="${py}" r="${r*.45}" fill="#666"/>`);
      return s;
    }
    case 'ksink': return rc(x,y,w,d,c,'rx="20"') + rc(x+w*.06,y+d*.18,w*.42,d*.66,'#fff','rx="50"') + rc(x+w*.52,y+d*.18,w*.42,d*.66,'#fff','rx="50"') + `<circle cx="0" cy="${y+d*.09}" r="22" fill="#999"/>`;
    case 'fridge': return rc(x,y,w,d,c,'rx="30"') + ln(x,y+d*.14,x+w,y+d*.14) + ln(0,y+d*.14,0,y+d) + rc(-70,y+d*.5,40,d*.25,'#aab') + rc(30,y+d*.5,40,d*.25,'#aab');
    case 'toilet': return rc(x+w*.04,y,w*.92,d*.27,c,'rx="30"') + ec(0,y+d*.27+d*.36,w*.47,d*.36,c) + ec(0,y+d*.27+d*.4,w*.3,d*.24,'#eef4f7');
    case 'vanity': return rc(x,y,w,d,c,'rx="20"') + ec(0,y+d*.57,Math.min(w*.32,260),d*.28,'#fff') + `<circle cx="0" cy="${y+d*.17}" r="26" fill="#999"/>`;
    case 'shower': return rc(x,y,w,d,c) + ln(x,y,x+w,y+d,DASH) + ln(x+w,y,x,y+d,DASH) + `<circle r="45" fill="#fff" ${ST}/>`;
    case 'bathtub': return rc(x,y,w,d,c,'rx="40"') + rc(x+80,y+80,w-160,d-160,'#fff',`rx="${m*.33}"`) + `<circle cx="${x+w-260}" cy="0" r="35" fill="#ccc" ${ST}/>`;
    case 'washer': case 'dryer': return rc(x,y,w,d,c,'rx="30"') + rc(x,y,w,d*.14,shade(c,.9)) + `<circle cy="${d*.06}" r="${m*.34}" fill="#fff" ${ST}/><circle cy="${d*.06}" r="${m*.24}" fill="${t==='dryer'?'#e9dccb':'#cfdde4'}" ${ST}/>`;
    case 'crib': {
      let s = rc(x,y,w,d,c,'rx="20"') + rc(x+45,y+45,w-90,d-90,'#fff','rx="20"');
      for (let sx = x+90; sx < x+w-60; sx += 90) s += ln(sx,y,sx,y+45,'opacity=".5"') + ln(sx,y+d-45,sx,y+d,'opacity=".5"');
      return s;
    }
    case 'beanbag': return ec(0,0,w/2,d/2,c) + ec(-w*.04,-d*.06,w*.3,d*.28,shade(c,1.12),'opacity=".9"');
    case 'sidetable': return ec(0,0,w/2,d/2,c) + ec(0,0,w*.12,d*.12,'none','opacity=".5"');
    case 'floorlamp': return `<circle r="${m*.5}" fill="#fff6dd" fill-opacity=".85" ${ST}/>` + `<circle r="${m*.32}" fill="none" ${ST} ${DASH}/>` + `<circle r="${m*.07}" fill="${c}" ${ST}/>`;
    case 'island': return rc(x,y,w,d,c) + ln(x,y+d-250,x+w,y+d-250,DASH);
    case 'barstool': return `<circle r="${m/2}" fill="${c}" ${ST}/><circle r="${m*.3}" fill="${shade(c,1.15)}" ${ST}/>`;
    case 'waterheater': return rc(x,y,w,d,c,`rx="${d/2}" ${DASH}`) + ln(x+w*.2,0,x+w*.8,0,DASH);
    case 'tv': return rc(x,y,w,d,c,'rx="10"') + rc(x+w*.3,y+d,w*.4,Math.min(40,d),'#666');
    case 'aircon': return rc(x,y,w,d,c,'rx="30"') + ln(x+40,y+d*.72,x+w-40,y+d*.72) + ln(x+40,y+d*.86,x+w-40,y+d*.86);
    case 'acwall': {
      let s = rc(x,y,w,d,c,`rx="30" ${DASH}`);
      [.25,.5,.75].forEach(k => s += ln(x+w*k,y+d,x+w*k,y+d+200,`${DASH} opacity=".6"`));
      return s;
    }
    case 'dishwasher': return rc(x,y,w,d,c,'rx="15"') + ln(x,y+d-70,x+w,y+d-70) + rc(x+w*.3,y+d-45,w*.4,25,'#888');
    case 'ovencol': return rc(x,y,w,d,c) + ln(x,y,x+w,y+d) + ln(x+w,y,x,y+d);
    case 'purifier': return rc(x,y,w,d,c,'rx="60"') + rc(x+45,y+45,w-90,d-90,'none',`rx="40" ${DASH}`);
    case 'officechair': {
      let s = '';
      for (let k = 0; k < 5; k++) s += `<line x1="0" y1="0" x2="0" y2="${m*.48}" transform="rotate(${k*72+36})" stroke="#555" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
      return s + rc(x+w*.12,y+d*.22,w*.76,d*.66,c,'rx="80"') + rc(x+w*.15,y+d*.04,w*.7,d*.16,shade(c,.78),'rx="40"')
        + rc(x+w*.02,y+d*.3,w*.1,d*.45,shade(c,.7),'rx="30"') + rc(x+w*.88,y+d*.3,w*.1,d*.45,shade(c,.7),'rx="30"');
    }
    case 'piano': {
      let s = rc(x,y,w,d*.55,c,'rx="10"') + rc(x+40,y+d*.55,w-80,d*.4,shade(c,1.4),'rx="10"');
      const kx = x+90, kw = w-180, kd = d*.2;
      s += rc(kx,y+d*.55,kw,kd,'#faf8f3');
      for (let i = 1; i < 26; i++) s += ln(kx+kw*i/26,y+d*.55,kx+kw*i/26,y+d*.55+kd,'opacity=".5"');
      return s;
    }
    case 'treadmill': return rc(x,y,w,d,c,'rx="50"') + rc(x+90,y+320,w-180,d-400,'#1c1c1e','rx="25"') + rc(x,y,w,230,shade(c,1.4),'rx="40"');
    default: return rc(x,y,w,d,c);
  }
}

/* ======================= 渲染 ======================= */
const NOLABEL = ['plant','floorlamp','sidetable','barstool','beanbag'];
function renderRooms(){
  $('#gRooms').innerHTML=roomMarkup(state);
}
function roomMarkup(project){
  let s = '';
  project.geometry.rooms.forEach(r => {
    const mid = project.rooms[r.id]?.mat || r.mat || 'wood';
    const fill = MATS[mid] ? `url(#m-${mid})` : MATS.wood.sw;
    s += `<polygon class="room" data-room="${r.id}" points="${r.poly.map(p=>p.join(',')).join(' ')}" fill="${fill}"/>`;
  });
  const sill = ([a,b,c,d]) => `<rect x="${a}" y="${b}" width="${c-a}" height="${d-b}" fill="#e2dacb" stroke="#b9b0a0" stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
  DOORS.forEach(d => s += sill(d.rect)); SLIDES.forEach(d => s += sill(d.rect));
  return s;
}

function renderWalls(){
  const cuts=[...DOORS,...SLIDES,...WINS];
  $('#gWalls').innerHTML = WallWorkbench.joinedWalls(WALLS).map((w,i) => {
    const k = w[4] || 'n', id = 'w'+i, dem = state.demolished.includes(id);
    let fill = k==='b' ? (ui.layers.bearing ? '#b8412c' : '#343b39') : k==='low' ? '#e9e3d8' : k==='e' ? '#414844' : '#626963';
    let ex = k==='low' ? 'stroke="#414844" stroke-width="1" vector-effect="non-scaling-stroke"' : '';
    if (dem){ fill = 'rgba(198,91,58,.12)'; ex = 'stroke="#c65b3a" stroke-width="1.2" stroke-dasharray="5 3" vector-effect="non-scaling-stroke"'; }
    const idx = +String(id).slice(1);
    const sel = ui.sel?.kind === 'wall' && ui.sel.id === id;
    const msel = ui.selWalls && ui.selWalls.has(idx);
    let cls = 'wall';
    if (msel) cls += ' wall-msel';
    if ((sel || msel) && !dem) ex = (ex ? ex + ' ' : '') + 'stroke="#17654f" stroke-width="2" vector-effect="non-scaling-stroke"';
    return WallWorkbench.splitAtOpenings(w,cuts).map(segment=>{
      const pts=WallWorkbench.wallPolygon(segment).map(p=>p.join(',')).join(' ');
      return `<polygon class="${cls}" data-wall="${id}" points="${pts}" fill="${fill}" ${ex}/>`;
    }).join('');
  }).join('');
}

function renderOpenings(){
  const WS = 'stroke="#4f7394" stroke-width="1" vector-effect="non-scaling-stroke"';
  let s = '';
  WINS.forEach(([x0,y0,x1,y1], wi) => {
    const w = x1-x0, h = y1-y0;
    s += `<rect class="opening-hit" data-win="${wi}" x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#f7fbfd" ${WS}/>`;
    if (w >= h) [1/3,2/3].forEach(t => s += `<line x1="${x0}" y1="${y0+h*t}" x2="${x1}" y2="${y0+h*t}" ${WS}/>`);
    else [1/3,2/3].forEach(t => s += `<line x1="${x0+w*t}" y1="${y0}" x2="${x0+w*t}" y2="${y1}" ${WS}/>`);
  });
  const DS = 'stroke="#3d3a34" stroke-width="1" vector-effect="non-scaling-stroke"';
  DOORS.forEach((d, di) => {
    const [hx,hy] = d.h, L = d.len, T = 40;
    const ox = hx + d.o[0]*L, oy = hy + d.o[1]*L, cx = hx + d.c[0]*L, cy = hy + d.c[1]*L;
    const sweep = d.o[0]*d.c[1] - d.o[1]*d.c[0] > 0 ? 1 : 0;
    const col = d._heuristic?'#b77318':d.entry ? '#17654f' : '#3d3a34';
    if(d._heuristic){
      const size=Math.max(110,Math.min(270,d.len*.28));
      s+=`<circle cx="${cx}" cy="${cy}" r="${size*.83}" fill="${col}"/><text x="${cx}" y="${cy+size*.34}" text-anchor="middle" font-size="${size}" fill="#fff">${di+1}</text>`;
    }
    s += `<polygon class="opening-hit" data-door="${di}" points="${hx},${hy} ${ox},${oy} ${ox+d.c[0]*T},${oy+d.c[1]*T} ${hx+d.c[0]*T},${hy+d.c[1]*T}" fill="#fff" stroke="${col}" stroke-width="${d.entry?1.8:1}" vector-effect="non-scaling-stroke"/>`;
    s += `<path d="M${ox} ${oy}A${L} ${L} 0 0 ${sweep} ${cx} ${cy}" fill="none" ${DS} stroke-dasharray="5 3" opacity=".7"/>`;
  });
  SLIDES.forEach(({rect:[x0,y0,x1,y1],v}) => {
    if (v){ const L = y1-y0, m = (x0+x1)/2; s += `<rect x="${m-45}" y="${y0}" width="40" height="${L*.55}" fill="#fff" ${DS}/><rect x="${m+5}" y="${y1-L*.55}" width="40" height="${L*.55}" fill="#fff" ${DS}/>`; }
    else { const L = x1-x0, m = (y0+y1)/2; s += `<rect x="${x0}" y="${m-45}" width="${L*.55}" height="40" fill="#fff" ${DS}/><rect x="${x1-L*.55}" y="${m+5}" width="${L*.55}" height="40" fill="#fff" ${DS}/>`; }
  });
  // 入户标识：相对入户门定位（标定缩放后门位已变；清空后无门则不画）
  const entry = DOORS.find(d => d.entry);
  if (entry){
    const [x0,y0,x1,y1] = entry.rect;
    const mx=(x0+x1)/2,my=(y0+y1)/2;
    const [ox,oy]=entry.o,angle=Math.atan2(oy,ox)*180/Math.PI;
    const compact=!!entryEdge();
    const length=compact?350:Math.min(980,Math.max(410,entry.len*.84));
    const fs=compact?174:Math.min(238,length*.28);
    const tip=-(Math.min(y1-y0,x1-x0)/2+(compact?42:80)),base=tip-length;
    const tx=base+length*(compact?.45:.3),ty=compact?(Math.abs(oy)>.5?-298:-135):-length*.2;
    const rotation=compact?-angle:ox<0?180:0;
    s += `<g transform="translate(${mx} ${my}) rotate(${angle})">
      <path d="M${base} 0H${tip}M${tip-length*.24} ${-length*.15}L${tip} 0L${tip-length*.24} ${length*.15}" fill="none" stroke="#17654f" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
      <text x="${tx}" y="${ty}" font-size="${fs}" text-anchor="middle" fill="#17654f" ${compact?'dominant-baseline="central"':''} transform="rotate(${rotation} ${tx} ${ty})">${tr('入户','Entry')}</text></g>`;
  }
  $('#gOpen').innerHTML = s;
}

// 标注和图纸使用同一个点位半径，留出白描边和文字间距。
const pointRadius=scale=>Math.min(191,Math.max(105,11.5/scale));
// 标签避开点位。屏幕和导出共用落位，缩放时保留相对大小。
function roomLabelsFor(s,layer,scale,marked=null){
  const measured=Design.isMeasured(s)&&!s.design.dirty;
  const points=layer==='electric'||marked===true?s.design.points:
    marked?s.design.points.filter(p=>marked.has(p.id)):[];
  const density=Math.min(1.24,Math.max(.48,.048/scale));
  const electric=layer==='electric';
  const radius=pointRadius(scale)*1.08;
  const font=Math.max(110,Math.min(electric?226:350,(electric?224:280)*density));
  const furnishings=layer==='hard'||layer==='electric'?[]:s.furniture.filter(f=>f.type!=='rug').map(Design.rect);
  const used=[];
  return s.geometry.rooms.filter(r=>r.counted!==false).map(r=>{
    const [x0,y0,x1,y1]=bbox(r.poly);
    const name=nm(Design.roomName(s,r)),info=s.rooms[r.id];
    const sub=layer==='hard'?MATS[info?.mat]?.name:fmt(area(r.poly))+' m²';
    const heightLimit=electric?Math.max(105,((y1-y0)*.5-radius-76)/1.2):(y1-y0)/2.6;
    const size=Math.min(font,Math.max(85,(x1-x0-100)/Math.max(2.7,Math.min(name.length,9))),heightLimit);
    const long=name.length>9;
    const display=long?name.slice(0,8)+'…':name;
    const half=size*Math.max(Array.from(display).reduce((n,c)=>n+(c.charCodeAt(0)>255?1:.6),0),measured&&!electric?3.35:1)*.5;
    const original=r.at||WallWorkbench.centroid(r.poly);
    const inset=measured&&layer!=='electric'?size*.99:size*.2;
    const best=Design.labelPosition(r,{original,size,half,inset,points,radius,used,furnishings});
    if(points.length&&(!best||best.score>=1e5))return '';
    if(best)used.push(best.rect);
    const {x,y}=best||{x:original[0],y:original[1]};
    const halo=`stroke="#fffdf8" stroke-opacity=".84" stroke-width="${Math.round(size*.16)}" paint-order="stroke" stroke-linejoin="round"`;
    const showSub=measured&&layer!=='electric'&&(!best||best.score<1e5);
    return `<text x="${x}" y="${y}" font-size="${size}" font-weight="600" text-anchor="middle" fill="#202620" ${halo}>${esc(display)}<title>${esc(name)}</title></text>
      ${showSub?`<text x="${x}" y="${y+size*.96}" font-size="${size*.77}" text-anchor="middle" fill="#48524b" ${halo}>${esc(sub)}</text>`:''}`;
  }).join('');
}
function renderLabels(){
  const g=$('#gLabels');
  g.setAttribute('display',ui.layers.labels?'inline':'none');
  g.innerHTML=roomLabelsFor(state,currentLayer,Math.max(fitScale,view.s),ui.layers.power||previewMarks());
}

function renderDims(){
  if(!Design.isMeasured(state)){$('#gDims').replaceChildren();return;}
  const DC = '#67736f', LS = `stroke="${DC}" stroke-width="1" vector-effect="non-scaling-stroke"`, TK = `stroke="${DC}" stroke-width="2" vector-effect="non-scaling-stroke"`;
  const txt = (x,y,v,rot) => `<text x="${x}" y="${y}" font-size="${v<400?140:224}" text-anchor="middle" fill="${DC}" ${rot?`transform="rotate(-90 ${x} ${y})"`:''}>${v}</text>`;
  const chain = (horiz, at, start, segs) => {
    const pts = [start]; segs.forEach(v => pts.push(pts[pts.length-1]+v));
    let s = horiz ? `<line x1="${pts[0]}" y1="${at}" x2="${pts.at(-1)}" y2="${at}" ${LS}/>` : `<line x1="${at}" y1="${pts[0]}" x2="${at}" y2="${pts.at(-1)}" ${LS}/>`;
    pts.forEach(p => s += horiz
      ? `<line x1="${p}" y1="${at-170}" x2="${p}" y2="${at+170}" ${LS}/><line x1="${p-80}" y1="${at+80}" x2="${p+80}" y2="${at-80}" ${TK}/>`
      : `<line x1="${at-170}" y1="${p}" x2="${at+170}" y2="${p}" ${LS}/><line x1="${at-80}" y1="${p+80}" x2="${at+80}" y2="${p-80}" ${TK}/>`);
    segs.forEach((v,i) => { if(v<420)return; const mid = (pts[i]+pts[i+1])/2; s += horiz ? txt(mid, at-70, v) : txt(at-70, mid, v, true); });
    return s;
  };
  const g = $('#gDims');
  // 硬编码尺寸链仅对未标定的样板墙有效；标定或自建后改画段长标注
  const showTemplateDims = GEOM_SOURCE === 'template' && !GEOM_CALIB && DOORS.length > 0;
  if (showTemplateDims){
    g.innerHTML =
      chain(true,-750,0,[1580,240,2760,240,1540,240,3670]) + chain(true,-1250,0,[10270]) +
      chain(true,11350,0,[2180,240,2160,240,5450,240,1340]) + chain(true,11850,0,[11850]) +
      chain(false,-800,0,[3370,1580,240,2770,240,2360]) + chain(false,-1300,0,[10560]) +
      chain(false,12750,0,[3370,240,2760,240,3950]) + chain(false,13250,0,[10560]);
    g.setAttribute('display', ui.layers.dims ? 'inline' : 'none');
    return;
  }
  // 外轮廓总尺寸与分段尺寸放在墙外，避免遮住点位。尺寸基准是墙中心线。
  if(!WALLS.length){g.replaceChildren();return;}
  const ends=WALLS.flatMap(w=>{const cl=WallWorkbench.wallCenterline(w);return [cl.a,cl.b];});
  const step=Math.max(30,1.7/fitScale);
  const unique=values=>values.sort((a,b)=>a-b).filter((x,i,a)=>!i||x-a[i-1]>step);
  const xs=unique(ends.map(p=>p.x)),ys=unique(ends.map(p=>p.y));
  const size=Math.max(100,Math.min(210,10/fitScale));
  const line=(x,y,u,v)=>`<path d="M${x} ${y}L${u} ${v}" ${LS} fill="none"/>`;
  function extents(horizontal,coords,at,full){
    if(coords.length<2)return '';
    const transform=horizontal?'':`transform="translate(${at} 0) rotate(-90)"`;
    const points=horizontal?coords:coords.map(x=>-x).reverse();
    const y=horizontal?at:0,one=full||points.length>14;
    const ends=one?[points[0],points.at(-1)]:points;
    let html=line(ends[0],y,ends.at(-1),y);
    ends.forEach((x,i)=>{
      html+=line(x,y-size*.6,x,y+size*.6)+line(x-size*.35,y+size*.35,x+size*.35,y-size*.35);
      if(i===0||x-ends[i-1]<size*2.9)return;
      html+=`<text x="${(x+ends[i-1])/2}" y="${y-size*.34}" text-anchor="middle" font-size="${size}" fill="${DC}">${Math.round(x-ends[i-1])}</text>`;
    });
    return `<g ${transform}>${html}</g>`;
  }
  const entry=entryEdge();
  const margin=(side,normal)=>entry===side?920:normal;
  g.innerHTML=extents(true,xs,ys[0]-margin('top',400),false)+extents(false,ys,xs[0]-margin('left',400),false)+
    extents(true,xs,ys.at(-1)+margin('bottom',490),true)+extents(false,ys,xs.at(-1)+margin('right',490),true);
  g.setAttribute('display',ui.layers.dims?'inline':'none');
}

function renderGrid(){
  $('#gGrid').innerHTML = `<rect x="-20000" y="-20000" width="55000" height="55000" fill="${ui.layers.grid ? 'url(#grid)' : 'transparent'}" data-bg="1"/>`;
}

function renderMeasure(){
  if(!Design.isMeasured(state)){$('#gMeasure').replaceChildren();return;}
  const k = 1/view.s, fs = 12*k;
  const one = (a,b,tmp) => {
    const L = Math.hypot(b.x-a.x, b.y-a.y); if (L < 1) return '';
    let ang = Math.atan2(b.y-a.y, b.x-a.x)*180/Math.PI; if (ang > 90 || ang < -90) ang += 180;
    const mx = (a.x+b.x)/2, my = (a.y+b.y)/2, nx = -(b.y-a.y)/L*5*k, ny = (b.x-a.x)/L*5*k;
    const col = tmp ? '#2f5d62' : '#17654f', S = `stroke="${col}" stroke-width="1.5" vector-effect="non-scaling-stroke"`;
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" ${S}/>
      <line x1="${a.x-nx}" y1="${a.y-ny}" x2="${a.x+nx}" y2="${a.y+ny}" ${S}/><line x1="${b.x-nx}" y1="${b.y-ny}" x2="${b.x+nx}" y2="${b.y+ny}" ${S}/>
      <text x="${mx}" y="${my-5*k}" font-size="${fs}" text-anchor="middle" fill="${col}" font-weight="600" transform="rotate(${ang} ${mx} ${my})"
        stroke="#fff" stroke-width="${3.5*k}" paint-order="stroke">${Math.round(L)} mm</text>`;
  };
  let s = state.measures.map(m => one(m.a,m.b)).join('');
  if (ui.mA && ui.mCur) s += one(ui.mA, ui.mCur, true);
  if (ui.mA) s += `<circle cx="${ui.mA.x}" cy="${ui.mA.y}" r="${3*k}" fill="#2f5d62"/>`;
  $('#gMeasure').innerHTML = s;
}

function renderSel(){
  const k = 1/view.s; let s = '';
  if (ui.sel?.kind === 'furn'){
    const f = getF(ui.sel.id);
    if (f){
      // 触屏上手柄更大、离家具更远，并各带一圈透明的大热区
      const p = 5*k, A = 'stroke="#17654f" vector-effect="non-scaling-stroke"', hs = COARSE ? 1.7 : 1, ro = (COARSE ? 40 : 26)*k, hit = (COARSE ? 24 : 11)*k;
      const sx = f.w/2+p, sy = f.d/2+p;
      s += `<g transform="translate(${f.cx} ${f.cy}) rotate(${f.rot})">
        <rect x="${-f.w/2-p}" y="${-f.d/2-p}" width="${f.w+2*p}" height="${f.d+2*p}" fill="none" ${A} stroke-width="1.5" stroke-dasharray="5 3" pointer-events="none"/>
        <line x1="0" y1="${-f.d/2-p}" x2="0" y2="${-f.d/2-ro}" ${A} stroke-width="1" pointer-events="none"/>
        <circle data-handle="rot" cx="0" cy="${-f.d/2-ro}" r="${hit}" fill="transparent"/>
        <circle data-handle="rot" cx="0" cy="${-f.d/2-ro}" r="${6*hs*k}" fill="#fff" ${A} stroke-width="1.5"><title>${tr('拖动旋转（Shift 自由角度）','Drag to rotate (Shift for free angle)')}</title></circle>
        <circle data-handle="size" cx="${sx}" cy="${sy}" r="${hit}" fill="transparent"/>
        <rect data-handle="size" x="${sx-5*hs*k}" y="${sy-5*hs*k}" width="${10*hs*k}" height="${10*hs*k}" fill="#17654f"><title>${tr('拖动调整尺寸','Drag to resize')}</title></rect></g>`;
      const {hh} = aabb(f);
      s += `<text x="${f.cx}" y="${f.cy+hh+24*k}" font-size="${12*k}" text-anchor="middle" fill="#17654f" font-weight="600" pointer-events="none"
        stroke="#fff" stroke-width="${3*k}" paint-order="stroke">${f.w} × ${f.d}</text>`;
    }
  } else if (ui.sel?.kind === 'room'){
    const r = ROOMS.find(r => r.id === ui.sel.id);
    if (r) s += `<polygon points="${r.poly.map(p=>p.join(',')).join(' ')}" fill="rgba(181,101,58,.08)" stroke="#17654f" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
  } else if (ui.sel?.kind === 'wall'){
    const idx = +String(ui.sel.id).slice(1);
    const w = WALLS[idx];
    if (w){
      const cl = WallWorkbench.wallCenterline(w);
      const r = Math.max(50, 14/view.s);
      s += `<circle class="wall-corner" data-wall-corner="0" data-wall="${ui.sel.id}" cx="${cl.a.x}" cy="${cl.a.y}" r="${r}"><title>${tr('拖角点','Drag corner')}</title></circle>`;
      s += `<circle class="wall-corner" data-wall-corner="1" data-wall="${ui.sel.id}" cx="${cl.b.x}" cy="${cl.b.y}" r="${r}"><title>${tr('拖角点','Drag corner')}</title></circle>`;
    }
  }
  $('#gSel').innerHTML = s;
}

function renderWbPreview(){
  const g = document.getElementById('gPreview');
  if (!g) return;
  let s = '';
  if (ui.tool === 'drawwall' && ui.wbA && ui.wbCur){
    const w = WallWorkbench.wallFromSegment(ui.wbA.x, ui.wbA.y, ui.wbCur.x, ui.wbCur.y, WallWorkbench.DEFAULT_THICK, 'n');
    if (w){
      const pts = WallWorkbench.wallPolygon(w).map(p => p.join(',')).join(' ');
      s += `<polygon class="wall-preview-poly" points="${pts}"/>`;
      const len = Math.round(WallWorkbench.wallSegLen(w));
      const mx = (ui.wbA.x + ui.wbCur.x) / 2, my = (ui.wbA.y + ui.wbCur.y) / 2;
      const fs = Math.max(140, 14/view.s);
      s += `<text class="wall-len-label" x="${mx}" y="${my - 8/view.s}" font-size="${fs}" text-anchor="middle">${Design.isMeasured(state)?len+" mm":"待标定"}</text>`;
    }
    s += `<circle cx="${ui.wbA.x}" cy="${ui.wbA.y}" r="${Math.max(35, 10/view.s)}" fill="#2a5c4f"/>`;
  }
  if (ui.calibA){
    const b = ui.calibB || ui.wbCur;
    s += `<circle class="calib-pt" cx="${ui.calibA.x}" cy="${ui.calibA.y}" r="${Math.max(40, 12/view.s)}"/>`;
    if (b){
      s += `<line class="calib-line" x1="${ui.calibA.x}" y1="${ui.calibA.y}" x2="${b.x}" y2="${b.y}"/>`;
      s += `<circle class="calib-pt" cx="${b.x}" cy="${b.y}" r="${Math.max(40, 12/view.s)}"/>`;
    }
  }
  g.innerHTML = s;
}

function renderAll(){
  validateSel();
  renderGrid(); renderRooms(); renderFurn(); renderWalls(); renderOpenings(); renderLabels(); renderDims();
  renderMeasure(); renderWbPreview(); renderSel(); drawOverlay(); updateHeader(); syncSchemeTitle(); renderPanel();
  window.View3D?.sync();
}
function updateHeader(){
  $('#undo').disabled=!!preview||!undoStack.length;
  $('#redo').disabled=!!preview||!redoStack.length;
  $('#sampleTag').hidden=!state.isSample;
  updateGeomBadge();
  syncWorkspace();
}
const esc = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function clearLayout(){
  const n = state.furniture.length;
  if (!n) return toast(tr('当前没有布置任何家具', 'There is no furniture to clear'));
  if (!confirm(tr(`确定清空全部 ${n} 件家具 / 家电吗？\n墙体、地面材料和测量线会保留，可点「撤销」恢复。`, `Remove all ${n} furniture / appliance items?\nWalls, flooring and measurements are kept. You can Undo this.`))) return;
  ui.sel = null; mutate(() => state.furniture = []);
  toast(tr('已清空布置，可点「撤销」恢复', 'Layout cleared — Undo to restore'));
}
function furnPanel(f){
  return `<section><h3>${tr('家具属性','Furniture')}</h3>
    <div class="form">
      <label class="full">${tr('名称','Name')}<input id="fName" value="${esc(nm(f.name))}"></label>
      <label>${tr('宽','Width')} (mm)<input type="number" id="fW" value="${f.w}" min="50" step="10"></label>
      <label>${tr('深','Depth')} (mm)<input type="number" id="fD" value="${f.d}" min="50" step="10"></label>
      <label>${tr('中心','Center')} X (mm)<input type="number" id="fX" value="${Math.round(f.cx)}" step="10"></label>
      <label>${tr('中心','Center')} Y (mm)<input type="number" id="fY" value="${Math.round(f.cy)}" step="10"></label>
      <label>${tr('旋转','Rotation')} (°)<input type="number" id="fR" value="${f.rot}" step="15"></label>
      <label>${tr('颜色','Color')}<input type="color" id="fC" value="${f.color}"></label>
    </div>
    <label class="keep-item row"><input type="checkbox" id="fLocked" ${f.locked?'checked':''}>
      <span>${tr('锁定给设计助手','Keep in assistant proposals')}<small>${tr('保留位置、尺寸和配色，仍可手动编辑。','Keep geometry and color. Manual changes still work.')}</small></span>
    </label>
    <div class="muted" style="margin-top:8px">${tr('占地面积','Footprint')} ${fmt(f.w*f.d/1e6)} m²</div>
    <div class="actions">
      <button class="btn" id="aRot">${tr('旋转 90°','Rotate 90°')}</button><button class="btn" id="aDup">${tr('复制','Duplicate')}</button>
      <button class="btn" id="aTop">${tr('置于顶层','Bring to front')}</button><button class="btn" id="aBot">${tr('置于底层','Send to back')}</button>
      <button class="btn danger" id="aDel">${tr('删除','Delete')}</button><button class="btn" id="back">${tr('← 返回','← Back')}</button>
    </div></section>
  <section class="muted" style="font-size:12px">${tr('拖动家具移动；拖动上方圆点旋转；拖动右下角方块调整尺寸。开启「贴墙吸附」后靠近墙面会自动贴齐。', 'Drag to move; drag the top dot to rotate; drag the bottom-right square to resize. With "Wall snap" on, items snap flush to nearby walls.')}</section>`;
}
function bindFurnPanel(f){
  const upd = (fn) => mutate(() => { const g = getF(f.id); if (g) fn(g); });
  const num = (id, fn) => $(id).onchange = e => { const v = parseFloat(e.target.value); if (!isNaN(v)) upd(g => fn(g, v)); };
  $('#fName').onchange = e => upd(g => g.name = e.target.value.trim() || g.name);
  num('#fW', (g,v) => g.w = Math.max(50, Math.round(v)));
  num('#fD', (g,v) => g.d = Math.max(50, Math.round(v)));
  num('#fX', (g,v) => g.cx = v); num('#fY', (g,v) => g.cy = v); num('#fR', (g,v) => g.rot = norm(v));
  $('#fC').onchange = e => upd(g => g.color = e.target.value);
  $('#fLocked').onchange = e => {
    const locked=e.target.checked;
    upd(g=>{if(locked)g.locked=true;else delete g.locked;});
    renderChat();
  };
  $('#aRot').onclick = () => rotateSel(90);
  $('#aDup').onclick = duplicateSel;
  $('#aDel').onclick = deleteSel;
  $('#aTop').onclick = () => mutate(() => { const i = state.furniture.findIndex(g => g.id===f.id); state.furniture.push(...state.furniture.splice(i,1)); });
  $('#aBot').onclick = () => mutate(() => { const i = state.furniture.findIndex(g => g.id===f.id); state.furniture.unshift(...state.furniture.splice(i,1)); });
  $('#back').onclick = () => select(null);
}

/* ======================= 操作 ======================= */
function select(sel){
  if (preview)return;
  if(sel?.kind!=='wall'){ui.selWalls.clear();renderWalls();}
  ui.sel=sel; renderSel(); drawOverlay(); renderPanel();
}
function rotateSel(d){ if (ui.sel?.kind==='furn') mutate(() => { const f = getF(ui.sel.id); f.rot = norm(f.rot + d); }); }
function deleteSel(){
  if(ui.sel?.kind==='point'){
    const id=ui.sel.id;
    ui.sel=null;
    mutate(()=>{state.design.points=state.design.points.filter(p=>p.id!==id);});
    return;
  }
  if (ui.sel?.kind==='furn'){
    const id = ui.sel.id; ui.sel = null;
    mutate(() => state.furniture = state.furniture.filter(f => f.id !== id));
  } else if (ui.sel?.kind==='wall'){
    const idx = +String(ui.sel.id).slice(1);
    if (!(idx >= 0) || idx >= WALLS.length) return;
    ui.sel = null;
    mutate(() => {
      WALLS.splice(idx, 1);
      state.demolished = [];
      GEOM_SOURCE = 'custom';
      persistGeometry();
    });
    try { window.View3D?.sync(true); } catch(e) {}
    toast(tr('已删除墙段', 'Wall segment removed'));
  }
}
function duplicateSel(){
  if (ui.sel?.kind !== 'furn') return;
  const f = getF(ui.sel.id), n = {...f, id:uid(), cx:f.cx+200, cy:f.cy+200};
  delete n.locked;
  delete n.counterId;
  ui.sel = {kind:'furn', id:n.id}; mutate(() => state.furniture.push(n));
}
// 新放下的家具若压在墙 / 窗上，沿穿透较浅的方向推出来，刚好贴墙
function pushOut(f){
  for (let n = 0; n < 4; n++){
    let moved = false;
    for (const r of snapRects()){
      const {hw, hh} = aabb(f), ox = Math.min(f.cx+hw, r[2]) - Math.max(f.cx-hw, r[0]), oy = Math.min(f.cy+hh, r[3]) - Math.max(f.cy-hh, r[1]);
      if (ox <= 0 || oy <= 0) continue;
      if (ox < oy) f.cx = f.cx < (r[0]+r[2])/2 ? r[0]-hw : r[2]+hw;
      else f.cy = f.cy < (r[1]+r[3])/2 ? r[1]-hh : r[3]+hh;
      moved = true;
    }
    if (!moved) return;
  }
}
function addItem(it, x, y){
  const [type,name,w,d,color] = it, f = F(type,name,Math.round(x/10)*10,Math.round(y/10)*10,w,d,0,color);
  pushOut(f);
  ui.sel = {kind:'furn', id:f.id};
  mutate(() => type==='rug' ? state.furniture.unshift(f) : state.furniture.push(f));
  toast(tr(`已添加「${name}」${w}×${d}`, `Added "${nm(name)}" ${w}×${d}`));
}
function toggleWall(id){
  const w = WALLS[+id.slice(1)];
  if (w[4]==='b') return toast(tr('承重墙（黑色）不可拆除', 'Load-bearing walls (black) cannot be removed'));
  if (w[4]==='e') return toast(tr('外墙属于建筑外围护结构，不建议拆除', 'Exterior walls are part of the building envelope and should not be removed'));
  const on = state.demolished.includes(id);
  mutate(() => state.demolished = on ? state.demolished.filter(x => x!==id) : [...state.demolished, id]);
  toast(on ? tr('已恢复墙体', 'Wall restored') : tr(`已标记拆除 ${Math.max(w[2]-w[0], w[3]-w[1])} mm 墙体`, `Marked ${Math.max(w[2]-w[0], w[3]-w[1])} mm of wall for removal`));
}

function setTool(t){
  if(t==='measure'&&!Design.isMeasured(state))return startCalibration(true);
  ui.tool = t; ui.mA = null; ui.mCur = null;
  ui.wbA = null; ui.wbCur = null; ui.calibA = null; ui.calibB = null;
  const prompt = document.getElementById('calibPrompt');
  if (prompt && t !== 'calibrate') prompt.classList.remove('show');
  // 面积标定可无两点也打开面板
  if (t === 'calibrate'){$('#calibModeLen').checked=true;$('#calibLen').hidden=false;$('#calibArea').hidden=true;prompt?.classList.add('show');$('#calibHint').textContent='请在图上点选已知长度的两个端点。';}
  svg.setAttribute('class', 'tool-' + t); syncRefDimClass();
  document.querySelectorAll('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  document.querySelectorAll('#wbTools [data-wb]').forEach(b => b.classList.toggle('on', b.dataset.wb === t));
  syncAngleSnapBtn();
  syncModeHint();if(ready)syncWorkspace();
  renderMeasure();
  renderWbPreview();
}
function syncAngleSnapBtn(){
  const b = document.getElementById('wbAngleSnap');
  if (!b) return;
  b.classList.toggle('on', !!ui.angleSnap);
  b.classList.toggle('wb-anglesnap', true);
}
function wallDrawSnapEnabled(shiftKey){
  // 默认 15° 磁吸；Shift 或工具栏关闭 → 自由角度（可斜墙）
  return !!ui.angleSnap && !shiftKey;
}
function snapWallPoint(from, raw, shiftKey){
  const g = WallWorkbench.GRID;
  let p = {x: WallWorkbench.snap(raw.x, g), y: WallWorkbench.snap(raw.y, g)};
  if (from) p = WallWorkbench.angleSnapPoint(from, p, WallWorkbench.ANGLE_SNAP_DEG, wallDrawSnapEnabled(shiftKey));
  // 吸附到已有墙角
  const corner = WallWorkbench.findWallCorner(WALLS, p, 100);
  if (corner) return {x: WallWorkbench.snap(corner.pt.x, g), y: WallWorkbench.snap(corner.pt.y, g)};
  return p;
}
function finishDrawWallChain(){
  ui.wbA = null; ui.wbCur = null;
  renderWbPreview();
  toast(tr('折线结束 · 闭合后点「识别房间」', 'Polyline finished · Detect rooms when closed'));
}
function syncModeHint(){
  const hints = {select:'',
    measure:COARSE ? tr('按住拖出测量线，或依次点两点 · 靠近墙面自动吸附 · 点「选择」退出', 'Hold and drag a line, or tap two points · snaps to walls · tap "Select" to exit')
      : tr('点击两点（或按住拖动）测量距离 · 靠近墙面自动吸附 · Shift 锁定水平/垂直 · Esc 取消', 'Click two points (or drag) to measure · snaps to walls · Shift locks horizontal/vertical · Esc cancels'),
    demolish:tr('点击灰色非承重墙标记拆除，再次点击恢复 · 黑色承重墙不可拆', 'Click a grey non-bearing wall to remove it, click again to restore · black bearing walls cannot be removed'),
    calibrate:tr('标定：点外墙长边两端并输入真实 mm；或改选「建筑面积」填㎡反推比例', 'Calibrate: click two ends of a long exterior wall + real mm; or use building area m²'),
    drawwall:tr('连续折线画墙：点一下继续下一段 · 回车/双击/右键结束 · 默认15°磁吸（Shift或关磁吸=斜墙）· Esc 取消', 'Polyline walls: click to continue · Enter/double-click/right-click ends · 15° snap (Shift/off = free angle)'),
    erasewall:tr('点墙删墙 / 点门窗删门窗 · 删完后请「识别房间」', 'Click wall or opening to delete · then Detect rooms'),
    placeentry:tr('点击墙体放置入户门（漫游入口）· Esc 退出', 'Click a wall to place the entry door · Esc exits'),
    placedoor:tr('点击墙体放置门 · Esc 退出', 'Click a wall to place a door · Esc exits'),
    placewin:tr('点击墙体放置窗 · Esc 退出', 'Click a wall to place a window · Esc exits')};
  hints.point='在图上点一下添加点位 · Esc 退出';
  const h = $('#modehint'); h.textContent = hints[ui.tool] || ''; h.classList.toggle('show', !!hints[ui.tool]);
}

/* ======================= 视图 ======================= */
function applyView(){
  const W = svg.clientWidth, H = svg.clientHeight;
  svg.setAttribute('viewBox', `${view.x0} ${view.y0} ${W/view.s} ${H/view.s}`);
  const ratio = 1/(view.s*PX_MM);
  $('#zoomPct').textContent = Math.round(100*view.s/fitScale)+'%';
  const nice = [100,200,500,1000,2000,5000].find(v => v*view.s >= 60) || 5000;
  $('#sbBar').style.width = nice*view.s + 'px';
  $('#sbText').textContent = nice >= 1000 ? `${nice/1000} m` : `${nice} mm`;
  renderSel(); renderMeasure(); if(ready)drawOverlay();
}

let framedSelection=null;
function fitView(){
  framedSelection=null;
  const w=svg.clientWidth,h=svg.clientHeight,box=BOUNDS();
  if(!w||!h)return;
  const inset=w<580?54:116;
  const spaceY=h<500?95:117;
  fitScale=view.s=Math.max(.001,Math.min((w-inset)/box.w,(h-spaceY)/box.h));
  view.x0=box.x-(w/view.s-box.w)/2;
  view.y0=box.y-(h/view.s-box.h)/2;
  applyView();
  if(ready){renderLabels();renderDims();}
}
function framePreview(){
  const sel=preview?.override;
  if(sel?.kind==='furn'&&currentLayer!=='hard'||sel?.kind==='point'&&currentLayer==='electric')frameSelection(sel);
}
// 从核对表或点位表定位时，按物件真实外框及关联点位取景。普通选中和拖动保留手动缩放。
function frameSelection(sel){
  if(!sel||!['point','furn','room'].includes(sel.kind))return fitView();
  const f=sel.kind==='furn'&&getF(sel.id);
  const pt=sel.kind==='point'&&state.design.points.find(p=>p.id===sel.id);
  const room=sel.kind==='room'&&ROOMS.find(r=>r.id===sel.id);
  if(!f&&!pt&&!room)return fitView();
  let [x,y,u,v]=f?Design.rect(f):room?Design.bounds(room.poly):[pt.x,pt.y,pt.x,pt.y];
  if((f||pt)&&currentLayer==='electric')for(const p of state.design.points){
    if(f?p.itemId!==f.id:!sel.ids?.includes(p.id)&&p.id!==sel.link&&p.id!==pt.controls&&p.controls!==pt.id)continue;
    x=Math.min(x,p.x);u=Math.max(u,p.x);y=Math.min(y,p.y);v=Math.max(v,p.y);
  }
  const w=svg.clientWidth,h=svg.clientHeight;
  const tray=$('#tray'),edge=tray.hidden?0:tray.getBoundingClientRect().right-svg.getBoundingClientRect().left;
  const left=edge&&w-edge>210?edge+12:narrow()?52:82;
  const top=narrow()?50:72,bottom=!preview&&w<=780?94:65;
  const pad=pt?1050:room?200:510;
  const scale=Math.min(.16,(w-left-16)/(u-x+pad*2),(h-top-bottom)/(v-y+pad*2));
  if(scale<fitScale)return fitView();
  framedSelection=sel;
  view.s=scale;
  view.x0=(x+u)/2-(w+left-16)/2/scale;
  view.y0=(y+v)/2-(h+top-bottom)/2/scale;
  applyView();renderLabels();
}
function zoomAt(ns, mx, my){
  framedSelection=null;
  ns = Math.max(Math.min(.012,fitScale*.5), Math.min(2, ns));
  const px = view.x0 + mx/view.s, py = view.y0 + my/view.s;
  view.s = ns; view.x0 = px - mx/ns; view.y0 = py - my/ns; applyView();
}
const zoomCenter = k => zoomAt(view.s*k, svg.clientWidth/2, svg.clientHeight/2);
const setRatio = r => zoomAt(1/(r*PX_MM), svg.clientWidth/2, svg.clientHeight/2);

function toMM(e){
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}

/* ======================= 吸附 ======================= */
const grid = () => 10;
function snapMove(f, cx, cy){
  let nx = Math.round(cx/grid())*grid(), ny = Math.round(cy/grid())*grid();
  if (!ui.layers.wallSnap) return [nx, ny];
  const {hw, hh} = aabb(f), tol = 10/view.s;
  let bx = tol, by = tol;
  for (const r of snapRects()){
    if (!(r[3] < cy-hh-tol || r[1] > cy+hh+tol)) for (const ex of [r[0], r[2]]) for (const c of [ex+hw, ex-hw]) if (Math.abs(c-cx) < bx){ bx = Math.abs(c-cx); nx = c; }
    if (!(r[2] < cx-hw-tol || r[0] > cx+hw+tol)) for (const ey of [r[1], r[3]]) for (const c of [ey+hh, ey-hh]) if (Math.abs(c-cy) < by){ by = Math.abs(c-cy); ny = c; }
  }
  return [nx, ny];
}
function snapPoint(p, shift){
  let x = Math.round(p.x/10)*10, y = Math.round(p.y/10)*10;
  const tol = 8/view.s; let bx = tol, by = tol;
  for (const r of snapRects()){
    for (const ex of [r[0], r[2]]) if (Math.abs(ex-p.x) < bx){ bx = Math.abs(ex-p.x); x = ex; }
    for (const ey of [r[1], r[3]]) if (Math.abs(ey-p.y) < by){ by = Math.abs(ey-p.y); y = ey; }
  }
  if (shift && ui.mA){ if (Math.abs(x-ui.mA.x) > Math.abs(y-ui.mA.y)) y = ui.mA.y; else x = ui.mA.x; }
  return {x, y};
}

/* ======================= 指针交互 ======================= */
let drag = null, pinch = null;
const touches = new Map();                     // 当前按在平面图上的手指
const svgXY = (x, y) => { const r = svg.getBoundingClientRect(); return [x - r.left, y - r.top]; };
function pinchInfo(){
  const [a, b] = [...touches.values()];
  return {d:Math.max(1, Math.hypot(b.x-a.x, b.y-a.y)), c:svgXY((a.x+b.x)/2, (a.y+b.y)/2)};
}
// 结束当前拖动：移动过的家具记入撤销栈
function endDrag(cancel){
  const d = drag; drag = null; svg.classList.remove('panning');
  if (!d) return;
  if (d.kind === 'wall-corner'){
    if (d.moved && !cancel){
      // 拖动中已就地改 WALLS；用 pointerdown 时的 before 入撤销栈，勿走下方 commit(before) 回滚
      if (d.before) commit(d.before);
      else persistGeometry();
      renderAll();
      try { window.View3D?.sync(true); } catch(e) {}
    } else if (cancel && d.before){
      restoreState(JSON.parse(d.before));
    }
    return;
  }
  if (d.kind === 'drawwall') return; // 折线状态由 ui.wbA 保持
  if (d.kind === 'measure'){
    if (cancel){ ui.mA = ui.mCur = null; renderMeasure(); return; }
    if (d.moved && ui.mA && ui.mCur && Math.hypot(ui.mCur.x-ui.mA.x, ui.mCur.y-ui.mA.y) > 20){
      const a = ui.mA, b = ui.mCur; ui.mA = ui.mCur = null; mutate(() => state.measures.push({a, b}));
    }
    renderMeasure(); return;                   // 没拖动：保留起点，等第二次点击
  }
  if (d.kind === 'pan'){
    if (!cancel && !d.moved && ui.tool === 'select') select(d.room ? {kind:'room', id:d.room} : null);
    return;
  }
  if (d.moved){
    if(cancel)return restoreState(JSON.parse(d.before));
    if(d.kind==='point')updatePointLink(state.design.points.find(v=>v.id===d.id));
    commit(d.before); renderAll();
  }
}

svg.addEventListener('pointerdown', e => {
  if (e.button === 1 || e.button === 2) return;
  closeDrawers(); $('details.menu').open = false;
  if (e.pointerType !== 'mouse'){
    touches.set(e.pointerId, {x:e.clientX, y:e.clientY});
    svg.setPointerCapture(e.pointerId);
    if (touches.size >= 2){                    // 第二根手指落下：取消单指操作，进入双指缩放 / 平移
      endDrag(drag?.kind === 'measure' || drag?.kind === 'pan');
      const {d, c} = pinchInfo();
      pinch = {d, c, s:view.s, px:view.x0 + c[0]/view.s, py:view.y0 + c[1]/view.s};
      return;
    }
  }
  if (pinch) return;
  const p = toMM(e), t = e.target;
  if(preview||ui.tool==='pan'){
    drag={kind:'pan',sx:e.clientX,sy:e.clientY,x0:view.x0,y0:view.y0,moved:false};
    svg.setPointerCapture(e.pointerId);return;
  }
  if(ui.tool==='point'){
    placeManualPoint(p);
    return;
  }
  const tag=t.closest('[data-pt]');
  if (tag && ui.tool==='select') {
    const id=tag.dataset.pt, pt=state.design.points.find(v=>v.id===id);
    select({kind:'point',id});
    drag={kind:'point',id,sx:e.clientX,sy:e.clientY,ox:p.x-pt.x,oy:p.y-pt.y,before:snap(),moved:false};
    svg.setPointerCapture(e.pointerId);
    return;
  }
  if (ui.tool === 'measure'){
    const q = snapPoint(p, e.shiftKey);
    if (!ui.mA){ ui.mA = q; ui.mCur = q; drag = {kind:'measure', sx:e.clientX, sy:e.clientY, moved:false}; svg.setPointerCapture(e.pointerId); }
    else { const a = ui.mA; ui.mA = null; ui.mCur = null; if (Math.hypot(q.x-a.x, q.y-a.y) > 20) mutate(() => state.measures.push({a, b:q})); }
    renderMeasure(); return;
  }
  if (ui.tool === 'calibrate'){
    if(ui.calibB){ui.calibA=ui.calibB=null;}
    const q = {x: WallWorkbench.snap(p.x, WallWorkbench.GRID), y: WallWorkbench.snap(p.y, WallWorkbench.GRID)};
    if (!ui.calibA){
      ui.calibA = q; ui.wbCur = q; ui.calibB = null;
      document.getElementById('calibPrompt')?.classList.remove('show');
      $('#modehint').textContent='已选起点，再点一下对应的终点';
      renderWbPreview(); return;
    }
    ui.calibB = q; ui.wbCur = q;
    document.getElementById('calibPrompt')?.classList.add('show');
    const lenEl = $('#calibModeArea').checked?null:document.getElementById('calibLen');
    if (lenEl){ $('#calibHint').textContent='请输入刚才两点之间的真实长度。';lenEl.value = ''; lenEl.focus(); }
    renderWbPreview(); return;
  }
  if (ui.tool === 'drawwall'){
    // 连续折线：点一下起点，再点继续出下一段；不在此结束（回车/双击/右键结束）
    const raw = snapWallPoint(ui.wbA, p, e.shiftKey);
    if (!ui.wbA){
      ui.wbA = raw; ui.wbCur = raw;
      drag = {kind:'drawwall', sx:e.clientX, sy:e.clientY, moved:false};
      svg.setPointerCapture(e.pointerId);
      renderWbPreview(); return;
    }
    const b = raw;
    if (Math.hypot(b.x - ui.wbA.x, b.y - ui.wbA.y) < WallWorkbench.DEFAULT_THICK * 0.35){
      toast(tr('段太短，继续移动再点', 'Segment too short — move farther'));
      return;
    }
    const w = WallWorkbench.wallFromSegment(ui.wbA.x, ui.wbA.y, b.x, b.y, WallWorkbench.DEFAULT_THICK, 'n');
    if (w){
      mutate(() => {
        if (GEOM_SOURCE !== 'custom') GEOM_SOURCE = 'custom';
        WALLS.push(w);
        persistGeometry();
      });
      // 下一段从本段终点继续
      ui.wbA = {x: b.x, y: b.y}; ui.wbCur = {x: b.x, y: b.y};
      toast(tr('已加一段 · 继续点下一段，回车/双击/右键结束', 'Segment added · click next, Enter/dblclick/right-click ends'));
    }
    renderWbPreview(); return;
  }
  if (ui.tool === 'erasewall'){
    // 优先删门窗构件
    const doorEl = t.closest('[data-door]');
    const winEl = t.closest('[data-win]');
    if (doorEl || winEl){
      mutate(() => {
        if (doorEl){
          const di = +doorEl.dataset.door;
          if (di >= 0 && di < DOORS.length) DOORS.splice(di, 1);
        } else {
          const wi = +winEl.dataset.win;
          if (wi >= 0 && wi < WINS.length) WINS.splice(wi, 1);
        }
        if (GEOM_SOURCE === 'ai-draft') GEOM_SOURCE = 'custom';
        persistGeometry();
      });
      renderOpenings();
      try { window.View3D?.sync(true); } catch(e) {}
      toast(tr('已删除门窗', 'Opening removed'));
      return;
    }
    const hitOpen = WallWorkbench.findOpeningAt
      ? WallWorkbench.findOpeningAt({ doors: DOORS, wins: WINS, slides: SLIDES }, p, 160)
      : null;
    if (hitOpen){
      mutate(() => {
        if (hitOpen.type === 'door') DOORS.splice(hitOpen.index, 1);
        else if (hitOpen.type === 'win') WINS.splice(hitOpen.index, 1);
        else if (hitOpen.type === 'slide') SLIDES.splice(hitOpen.index, 1);
        if (GEOM_SOURCE === 'ai-draft') GEOM_SOURCE = 'custom';
        persistGeometry();
      });
      renderOpenings();
      try { window.View3D?.sync(true); } catch(e) {}
      toast(tr('已删除门窗', 'Opening removed'));
      return;
    }
    let idx = -1;
    const el = t.closest('[data-wall]');
    if (el) idx = +el.dataset.wall.slice(1);
    if (!(idx >= 0)) idx = WallWorkbench.findWallIndex(WALLS, p, 160);
    if (!(idx >= 0) || idx >= WALLS.length){ toast(tr('未命中墙/门窗', 'No wall or opening hit')); return; }
    mutate(() => {
      WALLS.splice(idx, 1);
      state.demolished = [];
      GEOM_SOURCE = 'custom';
      ui.selWalls && ui.selWalls.delete(idx);
      // reindex multi-select after splice
      if (ui.selWalls && ui.selWalls.size){
        const next = new Set();
        ui.selWalls.forEach(i => { if (i < idx) next.add(i); else if (i > idx) next.add(i - 1); });
        ui.selWalls = next;
      }
      if (ui.sel?.kind === 'wall') ui.sel = null;
      persistGeometry();
    });
    try { window.View3D?.sync(true); } catch(e) {}
    toast(tr('已删除墙段', 'Wall segment removed'));
    return;
  }
  if (ui.tool === 'placedoor' || ui.tool === 'placewin' || ui.tool === 'placeentry'){
    if (!WALLS.length){ toast(tr('请先画墙再放门窗', 'Draw walls before placing openings')); return; }
    const wi = WallWorkbench.findWallIndex(WALLS, p, 140);
    if (wi < 0){ toast(tr('请点在墙段上', 'Click on a wall segment')); return; }
    const wall = WALLS[wi];
    if(WallWorkbench.wallSegLen(wall)<(ui.tool==='placewin'?440:640))return toast('墙段过短，请选取更长的墙段');
    const cl=WallWorkbench.wallCenterline(wall);
    if(Math.abs(cl.a.x-cl.b.x)>.01&&Math.abs(cl.a.y-cl.b.y)>.01)return toast('斜墙开口暂需单独复核，请在正交墙上放置');
    mutate(() => {
      if (GEOM_SOURCE !== 'custom') GEOM_SOURCE = 'custom';
      if (ui.tool === 'placewin'){
        WINS.push(WallWorkbench.makeWinOnWall(wall, p));
      } else {
        const asEntry = ui.tool === 'placeentry';
        const door = WallWorkbench.makeDoorOnWall(wall, p, asEntry);
        const cx=(door.rect[0]+door.rect[2])/2,cy=(door.rect[1]+door.rect[3])/2;
        const inside=sign=>Design.roomAt(state,cx+sign*door.o[0]*420,cy+sign*door.o[1]*420);
        if(!inside(1)&&inside(-1))door.o=door.o.map(v=>-v);
        if (asEntry) DOORS.forEach(d => { d.entry = false; if (d.name === '入户门') d.name = '门'; });
        DOORS.push(door);
      }
      persistGeometry();
    });
    renderOpenings();
    try { window.View3D?.sync(true); } catch(e) {}
    const which = ui.tool;
    const lastDoor = DOORS[DOORS.length - 1];
    const msg = which === 'placewin' ? tr('已放窗', 'Window placed')
      : (lastDoor && lastDoor.entry ? tr('已放入户门', 'Entry door placed') : tr('已放门', 'Door placed'));
    toast(msg);
    setTool('select');
    return;
  }
  const h = t.closest('[data-handle]');
  const cornerEl = t.closest('[data-wall-corner]');
  if (cornerEl && ui.tool === 'select'){
    const wid = cornerEl.dataset.wall;
    const end = +cornerEl.dataset.wallCorner;
    const idx = +String(wid).slice(1);
    select({kind:'wall', id:wid});
    drag = {kind:'wall-corner', wallIndex:idx, end, sx:e.clientX, sy:e.clientY, before:snap(), moved:false};
  } else if (h && ui.sel?.kind === 'furn'){
    drag = {kind:h.dataset.handle, id:ui.sel.id, sx:e.clientX, sy:e.clientY, before:snap(), moved:false};
  } else if (ui.tool === 'demolish' && t.closest('[data-wall]')){
    toggleWall(t.closest('[data-wall]').dataset.wall); return;
  } else if (ui.tool === 'select' && t.closest('[data-fid]')){
    const f = getF(t.closest('[data-fid]').dataset.fid);
    if (ui.sel?.id !== f.id) select({kind:'furn', id:f.id});
    drag = {kind:'move', id:f.id, sx:e.clientX, sy:e.clientY, ox:p.x-f.cx, oy:p.y-f.cy, before:snap(), moved:false};
  } else if (ui.tool === 'select' && (t.closest('[data-wall]') || WallWorkbench.findWallIndex(WALLS, p, 120) >= 0)){
    let wid = t.closest('[data-wall]')?.dataset.wall;
    if (!wid){
      const wi = WallWorkbench.findWallIndex(WALLS, p, 120);
      if (wi >= 0) wid = 'w' + wi;
    }
    if (wid){
      const widx = +String(wid).slice(1);
      if (!ui.selWalls) ui.selWalls = new Set();
      if (e.shiftKey){
        if (ui.selWalls.has(widx)) ui.selWalls.delete(widx);
        else ui.selWalls.add(widx);
        select({kind:'wall', id:wid});
        renderWalls(); renderSel();
        return;
      }
      ui.selWalls = new Set([widx]);
      select({kind:'wall', id:wid});
      return;
    }
    const room = t.closest('[data-room]');
    drag = {kind:'pan', sx:e.clientX, sy:e.clientY, x0:view.x0, y0:view.y0, room:room && room.dataset.room, moved:false};
  } else {
    const room = t.closest('[data-room]');
    drag = {kind:'pan', sx:e.clientX, sy:e.clientY, x0:view.x0, y0:view.y0, room:room && room.dataset.room, moved:false};
  }
  svg.setPointerCapture(e.pointerId);
});

svg.addEventListener('pointermove', e => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, {x:e.clientX, y:e.clientY});
  if (pinch){
    if (touches.size < 2) return;
    const {d, c} = pinchInfo(), ns = Math.max(Math.min(.012,fitScale*.5), Math.min(2, pinch.s * d / pinch.d));
    framedSelection=null;
    view.s = ns; view.x0 = pinch.px - c[0]/ns; view.y0 = pinch.py - c[1]/ns; applyView();
    return;
  }
  const p = toMM(e);
  ui.lastStagePt = {x:p.x, y:p.y};

  if (!drag){
    const room = e.target.closest && e.target.closest('[data-room]');
    if (ui.tool === 'measure' && ui.mA){ ui.mCur = snapPoint(p, e.shiftKey); renderMeasure(); }
    if (ui.tool === 'drawwall' && ui.wbA){
      ui.wbCur = snapWallPoint(ui.wbA, p, e.shiftKey); renderWbPreview();
    }
    if (ui.tool === 'calibrate' && ui.calibA && !ui.calibB){
      ui.wbCur = {x: WallWorkbench.snap(p.x, WallWorkbench.GRID), y: WallWorkbench.snap(p.y, WallWorkbench.GRID)};
      renderWbPreview();
    }
    return;
  }
  if (drag.kind === 'drawwall'){
    ui.wbCur = snapWallPoint(ui.wbA, p, e.shiftKey); drag.moved = true; renderWbPreview(); return;
  }
  if (drag.kind === 'wall-corner'){
    const far = Math.hypot(e.clientX-drag.sx, e.clientY-drag.sy) >= TAP;
    if (!drag.moved && !far) return;
    drag.moved = true;
    const q = {x: WallWorkbench.snap(p.x, WallWorkbench.GRID), y: WallWorkbench.snap(p.y, WallWorkbench.GRID)};
    WallWorkbench.moveSharedCorner(WALLS, drag.wallIndex, drag.end, q);
    GEOM_SOURCE = 'custom';
    renderWalls(); renderSel(); renderDims(); renderOpenings();
    return;
  }
  const far = Math.hypot(e.clientX-drag.sx, e.clientY-drag.sy) >= TAP;
  if (drag.kind === 'measure'){
    if (far) drag.moved = true;
    ui.mCur = snapPoint(p, e.shiftKey); renderMeasure(); return;
  }
  if (drag.kind === 'pan'){
    if (!drag.moved && !far) return;
    drag.moved = true; svg.classList.add('panning');
    framedSelection=null;
    view.x0 = drag.x0 - (e.clientX-drag.sx)/view.s; view.y0 = drag.y0 - (e.clientY-drag.sy)/view.s; applyView(); return;
  }
  if(drag.kind==='point'){
    if(!far&&!drag.moved)return;
    const pt=state.design.points.find(v=>v.id===drag.id);
    if(!pt)return;
    drag.moved=true;
    pt.x=Math.round((p.x-drag.ox)/10)*10;pt.y=Math.round((p.y-drag.oy)/10)*10;
    drawOverlay();return;
  }
  const f = getF(drag.id); if (!f) return;
  if (!drag.moved && !far) return;             // 轻点家具不应让它抖动一下
  drag.moved = true;
  if (drag.kind === 'move'){
    [f.cx, f.cy] = snapMove(f, p.x-drag.ox, p.y-drag.oy);
  } else if (drag.kind === 'rot'){
    let a = Math.atan2(p.y-f.cy, p.x-f.cx)*180/Math.PI + 90;
    f.rot = norm(e.shiftKey ? a : Math.round(a/15)*15);
  } else if (drag.kind === 'size'){
    const a = f.rot*Math.PI/180, c = Math.cos(a), s = Math.sin(a);
    const dx = p.x-f.cx, dy = p.y-f.cy, lx = dx*c + dy*s, ly = -dx*s + dy*c;
    const ax = -f.w/2, ay = -f.d/2;
    const nw = Math.max(100, Math.round((lx-ax)/10)*10), nd = Math.max(100, Math.round((ly-ay)/10)*10);
    const mx = ax + nw/2, my = ay + nd/2;
    f.cx += mx*c - my*s; f.cy += mx*s + my*c; f.w = nw; f.d = nd;
  }
  renderFurn(); renderSel();
});

function onPointerEnd(e){
  touches.delete(e.pointerId);
  if (pinch){ if (touches.size < 2) pinch = null; return; }   // 双指结束后，剩下的手指不再触发操作
  endDrag(e.type === 'pointercancel');
}
svg.addEventListener('pointerup', onPointerEnd);
svg.addEventListener('pointercancel', onPointerEnd);
// 阻止 iPad Safari 把双指手势当成整页缩放
['gesturestart','gesturechange','gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault()));

svg.addEventListener('wheel', e => {
  e.preventDefault();
  const r = svg.getBoundingClientRect();
  zoomAt(view.s*Math.exp(-e.deltaY*(e.ctrlKey ? .01 : .0015)), e.clientX-r.left, e.clientY-r.top);
}, {passive:false});
svg.addEventListener('dblclick', e => {
  if (ui.tool === 'drawwall' && ui.wbA){ e.preventDefault(); finishDrawWallChain(); return; }
  if (ui.tool==='select' && e.target.closest('[data-fid]')) rotateSel(90);
});
svg.addEventListener('contextmenu', e => {
  if (ui.tool === 'drawwall' && ui.wbA){ e.preventDefault(); finishDrawWallChain(); return; }
  if (ui.tool==='measure'){ e.preventDefault(); ui.mA = null; renderMeasure(); }
});


/* ======================= 键盘 ======================= */
document.addEventListener('keydown', e => {
  if (e.target.matches('input,select,textarea,[contenteditable]') || e.isComposing || $('#modal').open) return;
  if(preview){ if(e.key==='Escape')cancelPreview(); return; }
  if (window.View3D?.walking()) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (mod && k === 'z'){ e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y'){ e.preventDefault(); redo(); return; }
  if (mod && k === 'd'){ e.preventDefault(); duplicateSel(); return; }
  if (mod) return;
  if (k === '[' || k === ']'){ drawer(k === '[' ? 'lib' : 'panel'); return; }
  if (k === 'f' && e.shiftKey){ toggleFullscreen(); return; }
  if (k === 't') setView(is3D() ? '2d' : '3d');
  else if (is3D() && ['v','m','x','f','+','=','-'].includes(k)) return;
  else if (k === 'v') setTool('select');
  else if (k === 'm') setTool('measure');
  else if (k === 'x') setTool('demolish');
  else if (k === 'f') fitView();
  else if (k === 'r') rotateSel(e.shiftKey ? -90 : 90);
  else if (k === 'enter' && ui.tool === 'drawwall' && ui.wbA){ e.preventDefault(); finishDrawWallChain(); }
  else if (k === 'delete' || k === 'backspace'){ e.preventDefault(); deleteSel(); }
  else if (k === 'escape'){
    if(panelKey){closeDrawers();return;}
    if(ui.tool==='calibrate'){setTool('select');drawOverlay();return;}
    if (ui.mA){ ui.mA = null; renderMeasure(); }
    else if (ui.wbA || ui.calibA){
      ui.wbA = ui.wbCur = ui.calibA = ui.calibB = null;
      document.getElementById('calibPrompt')?.classList.remove('show');
      renderWbPreview();
    }
    else { if (ui.tool !== 'select') setTool('select'); select(null); }
  }
  else if (k.startsWith('arrow') && ui.sel?.kind === 'furn'){
    e.preventDefault(); const st = e.shiftKey ? 100 : 10;
    mutate(() => { const f = getF(ui.sel.id); if (k==='arrowleft') f.cx -= st; if (k==='arrowright') f.cx += st; if (k==='arrowup') f.cy -= st; if (k==='arrowdown') f.cy += st; });
  }
  else if (k === '+' || k === '=') zoomCenter(1.25);
  else if (k === '-') zoomCenter(.8);
});

/* ======================= 家具库 ======================= */
const itemOf = el => { const [ci, ii] = el.dataset.key.split(':').map(Number); return LIB[ci].items[ii]; };

// 家具库拖放：用 pointer 事件实现（iPad 上 HTML5 拖放不可靠）。
// 列表设置了 touch-action:pan-y，竖向滑动交给浏览器滚动（会触发 pointercancel），横向拖动才开始拖放。
let libDrag = null;
// 屏幕坐标 → 户型坐标（mm）。2D 取平面图坐标，3D 取射线与地面的交点；s = 该处每 mm 的屏幕像素数
function dropPoint(x, y){
  const r = $('#stage').getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  if (document.elementFromPoint(x, y)?.closest('#tray,.floatbox,#fab,#walkOverlay,#joy,#walkExit')) return null;
  if (is3D()) return window.View3D?.groundAt(x, y) || null;
  const p = toMM({clientX:x, clientY:y}); return {x:p.x, y:p.y, s:view.s};
}
addEventListener('pointermove', e => {
  if (!libDrag || e.pointerId !== libDrag.id) return;
  const {it} = libDrag;
  if (!libDrag.ghost){
    if (Math.hypot(e.clientX-libDrag.sx, e.clientY-libDrag.sy) < TAP) return;
    const g = libDrag.ghost = document.createElement('div'); g.id = 'ghost';
    g.innerHTML = `<svg viewBox="${-it[2]/2} ${-it[3]/2} ${it[2]} ${it[3]}">${furnSVG(it[0],it[2],it[3],it[4])}</svg>`;
    document.body.appendChild(g); libDrag.el.classList.add('dragging');
  }
  // 幽灵图按落点处的比例显示真实大小（3D 中近大远小）
  const g = libDrag.ghost, s = Math.max(dropPoint(e.clientX, e.clientY)?.s || (is3D() ? .05 : view.s), .02);
  Object.assign(g.style, {width:Math.max(28, it[2]*s)+'px', height:Math.max(20, it[3]*s)+'px', left:e.clientX+'px', top:e.clientY+'px'});
  const lib = $('aside.lib');
  if(narrow() && e.clientX>lib.getBoundingClientRect().right)closeDrawers();   // 拖出抽屉后自动收起
});
function endLibDrag(e, ok){
  if (!libDrag || e.pointerId !== libDrag.id) return;
  const d = libDrag; libDrag = null;
  d.el.classList.remove('dragging');
  if (d.ghost){
    d.ghost.remove();
    if (!ok) return;
    const p = dropPoint(e.clientX, e.clientY);
    if (p) addItem(d.it, p.x, p.y);
    else if (is3D() && e.clientX > $('#stage').getBoundingClientRect().left) toast(tr('请拖到地面上', 'Drop it on the floor'));
    return;
  }
  if (!ok) return;
  // 轻点：优先落在光标下房间 / 最近舞台坐标，其次选中房间中心，最后才是画面中心

  const r=ui.sel?.kind==='room'?ROOMS.find(r=>r.id===ui.sel.id):null;
  const pos=r?(r.at||WallWorkbench.centroid(r.poly)):null;
  let p=pos?{x:pos[0],y:pos[1]}:null;
  if(!p&&is3D()){
    const stage=$('#stage').getBoundingClientRect();
    p=window.View3D.groundAt(stage.left+stage.width/2,stage.top+stage.height/2);
  }
  if (!p) p = {x:view.x0 + svg.clientWidth/2/view.s, y:view.y0 + svg.clientHeight/2/view.s};
  addItem(d.it, p.x, p.y);
  closeDrawers();
}
addEventListener('pointerup', e => endLibDrag(e, true));
addEventListener('pointercancel', e => endLibDrag(e, false));

/* ======================= 导入导出 ======================= */
function asciiFallbackName(name, fallback){
  const n = String(name || '');
  if (/^[\x20-\x7E]+$/.test(n) && n.trim()) return n;
  return fallback || 'floorplan-plan.bin';
}
/** Robust download: append <a> to DOM, click, remove. Toast on empty blob. */
function download(name, blob, fallbackName){
  try {
    if (!blob || !(blob instanceof Blob) || blob.size === 0) {
      toast(tr('导出失败：空文件', 'Export failed: empty file'));
      return false;
    }
    const fname = name || fallbackName || 'download.bin';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { URL.revokeObjectURL(a.href); } catch(e) {}
      try { a.remove(); } catch(e) {}
    }, 1500);
    return true;
  } catch (e) {
    console.warn(e);
    toast(tr('下载失败：', 'Download failed: ') + (e.message || e));
    return false;
  }
}

function dataUrlToBlob(dataUrl){
  try {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/i.exec(dataUrl || '');
    if (!m) return null;
    const mime = m[1] || 'application/octet-stream';
    const isB64 = !!m[2];
    const data = m[3] || '';
    if (isB64) {
      const bin = atob(data);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }
    return new Blob([decodeURIComponent(data)], { type: mime });
  } catch (e) { return null; }
}
function canvasToBlob(cv, type, quality){
  return new Promise((resolve) => {
    try {
      if (cv.toBlob) {
        cv.toBlob((b) => {
          if (b && b.size) return resolve(b);
          try {
            const du = cv.toDataURL(type || 'image/png', quality);
            resolve(dataUrlToBlob(du));
          } catch (e) { resolve(null); }
        }, type || 'image/png', quality);
      } else {
        try {
          const du = cv.toDataURL(type || 'image/png', quality);
          resolve(dataUrlToBlob(du));
        } catch (e) { resolve(null); }
      }
    } catch (e) { resolve(null); }
  });
}

function loadImageFromUrl(url, timeoutMs){
  return new Promise((resolve, reject) => {
    const img = new Image();
    let done = false;
    const t = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error('image load timeout'));
    }, timeoutMs || 12000);
    img.onload = () => { if (done) return; done = true; clearTimeout(t); resolve(img); };
    img.onerror = () => { if (done) return; done = true; clearTimeout(t); reject(new Error('image load error')); };
    img.src = url;
  });
}
async function rasterizeSvgClone(clone, W, H){
  const xml = new XMLSerializer().serializeToString(clone);
  // Prefer blob: URL — avoids some data-URL length / encoding pitfalls
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await loadImageFromUrl(url, 15000);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#f7f4ee';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(img, 0, 0, W, H);
    const blob = await canvasToBlob(cv, 'image/png');
    if (!blob) throw new Error('toBlob/toDataURL empty');
    return blob;
  } finally {
    try { URL.revokeObjectURL(url); } catch(e) {}
  }
}
async function exportPNG(){
  try {
    if (is3D()) {
      if (window.View3D && typeof window.View3D.shot === 'function') return window.View3D.shot();
      return toast(tr('3D 未就绪', '3D not ready'));
    }
    toast(tr('正在导出图片…', 'Exporting image…'));
    const { blob, stripped } = await renderPlanPngBlob();
    const name = tr('户型装修方案', 'floor-plan-design') + '.png';
    const ok = download(name, blob, 'floorplan-plan.png');
    if (ok) toast(stripped
      ? tr('已导出平面图（无底图降级）', 'Plan PNG exported (underlay stripped)')
      : tr('已导出平面图', 'Plan PNG exported'));
  } catch (e) {
    console.warn(e);
    toast(tr('导出图片失败：', 'PNG export failed: ') + (e.message || e));
  }
}
/* ======================= 杂项 ======================= */
let toastT;
function toast(msg){ const t = $('#toast'), d=$('#modal');(d.open?d:document.body).append(t);t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1800); }

/* ======================= 2D / 3D 切换 ======================= */
let viewMode = '2d', switching = false, queuedLayer=null;
const is3D = () => viewMode === '3d';

const viewRequests=[];
const viewReady=()=>switching?new Promise(resolve=>viewRequests.push(resolve)):Promise.resolve();
async function setView(m){
  if(m===viewMode || switching)return;
  switching=true;
  try{
    if(m==='3d'){
      if(!Design.isMeasured(state))return toast('先标定真实尺寸，再查看 3D');
      if(!WALLS.length&&!ROOMS.length)return toast('先确认墙线或房间，再查看 3D');
      if(!window.View3D)await import(StudioFiles.bundled?'studio/scene':'./scene.js');
      if(ui.tool!=='select')setTool('select');
      document.body.classList.add('m3d');
      viewMode='3d'; syncWorkspace();
      await window.View3D.enter();
    } else {
      document.body.classList.remove('m3d');
      await window.View3D.exit(); viewMode='2d';applyView();
    }
  }catch(err){
    console.warn('3D unavailable',err.message);
    viewMode='2d';document.body.classList.remove('m3d','walking');
    $('#stage').classList.remove('is3d','animating');
    toast('此设备暂时无法打开 3D，已保留平面方案');
  }finally{
    switching=false;syncWorkspace();
    viewRequests.splice(0).forEach(resolve=>resolve());
    if(queuedLayer){
      const next=queuedLayer;queuedLayer=null;
      requestAnimationFrame(()=>changeLayer(next));
    }
  }
}
$('#zoomPct').onclick=fitView;
$('#zoomIn').onclick = () => zoomCenter(1.25);
$('#zoomOut').onclick = () => zoomCenter(.8);
$('#fit').onclick = fitView;
$('#s60').onclick = () => { setRatio(60); toast(tr('已按 1:60 显示（与原始户型图同比例）', 'Showing at 1:60 (same scale as the original plan)')); };
$('#s100').onclick = () => setRatio(100);
$('#undo').onclick = undo; $('#redo').onclick = redo;
$('#clearAll').onclick = clearLayout;

/* 全屏：标准 API + Safari（iPad）的 webkit 前缀版本 */
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
function toggleFullscreen(){
  const de = document.documentElement;
  if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else {
    const req = de.requestFullscreen || de.webkitRequestFullscreen;
    if (!req) return toast(tr('当前浏览器不支持网页全屏，可在 Safari 中「添加到主屏幕」后以全屏方式打开', 'Fullscreen is not supported here — in Safari, use "Add to Home Screen" to open it fullscreen'));
    Promise.resolve(req.call(de)).catch(() => toast(tr('无法进入全屏', 'Could not enter fullscreen')));
  }
}
function syncFullscreen(){
  const on = !!fsEl(), b = $('#fullscreen');

  b.title=b.ariaLabel=on?'退出全屏':'全屏';
  b.innerHTML=icon(on?'minimize':'maximize');
}
$('#fullscreen').onclick = toggleFullscreen;
['fullscreenchange', 'webkitfullscreenchange'].forEach(t => document.addEventListener(t, syncFullscreen));
// 已从主屏幕以独立 App 方式打开时本就是全屏，隐藏按钮
document.addEventListener('pointerdown', e => { const m = $('details.menu'); if (m.open && !m.contains(e.target)) m.open = false; });

new ResizeObserver(()=>{
  if (!ready || !svg.clientWidth || !svg.clientHeight)return;
  // 采纳后助手高度改变会触发二次适配，只保留主动定位且仍选中的目标。
  const selected=!preview&&ui.sel&&ui.sel===framedSelection;
  fitView();
  if(selected)frameSelection(ui.sel);
  else framePreview();
}).observe(svg);
function applyRefImage(dataUrl, opacity){
  const img = document.getElementById('refBg');
  if (!img) return;
  if (!dataUrl){ img.style.display = 'none'; img.removeAttribute('href'); img.removeAttributeNS('http://www.w3.org/1999/xlink','href'); return; }
  img.setAttribute('href', dataUrl);
  try { img.setAttributeNS('http://www.w3.org/1999/xlink', 'href', dataUrl); } catch(e) {}
  img.setAttribute('opacity', String((opacity ?? 35) / 100));
  img.style.display = '';
  applyRefPlacementAttrs();
}
function syncRefLayerOrder(){
  const img = document.getElementById('refBg');
  if (!img) return;
  if (ui.refOnTop){
    svg.insertBefore(img, document.getElementById('gFurn'));
    svg.classList.add('ref-on-top');
  } else {
    svg.insertBefore(img, document.getElementById('gGrid'));
    svg.classList.remove('ref-on-top');
  }
}
function syncRefDimClass(){
  const pipe = loadPipeline();
  const vis = pipe.imageDataUrl && pipe.refVisible !== false;
  svg.classList.toggle('ref-dim-rooms', !!vis);
}
function syncSchemeTitle(){
  const el = document.getElementById('schemeTitle');
  if (!el) return;
  const fallback = GEOM_SOURCE === 'template' ? '三室两厅两卫 · 装修设计' : '我的临摹方案';
  const t = (state.title && String(state.title).trim()) || fallback;
  if (document.activeElement !== el) el.textContent = t;
}
function syncRefControls(){
  const pipe = loadPipeline();
  const op = pipe.refOpacity != null ? pipe.refOpacity : 35;
  const el = document.getElementById('refOpacity');
  const lab = document.getElementById('refOpVal');
  if (el) el.value = op;
  if (lab) lab.textContent = op + '%';
  applyRefImage(pipe.imageDataUrl, pipe.refVisible === false ? 0 : op);
  const btn = document.getElementById('toggleRef');
  if (btn) btn.textContent = pipe.refVisible === false ? '显示参照图' : '隐藏参照图';
  const topBtn = document.getElementById('toggleRefOnTop');
  if (topBtn) topBtn.classList.toggle('on', !!ui.refOnTop);
  syncRefLayerOrder();
  syncRefDimClass();

  $('#underlayTools').hidden=!pipe.imageDataUrl;
}
(function bindPipelineChrome(){
  const op = document.getElementById('refOpacity');
  if (op) op.oninput = () => {
    const v = +op.value;
    document.getElementById('refOpVal').textContent = v + '%';
    savePipeline({refOpacity: v, refVisible: true});
    applyRefImage(loadPipeline().imageDataUrl, v);
  };
  const tg = document.getElementById('toggleRef');
  if (tg) tg.onclick = () => {
    const p = loadPipeline();
    const next = p.refVisible === false;
    savePipeline({refVisible: next});
    syncRefControls();
  };
  const top = document.getElementById('toggleRefOnTop');
  if (top) top.onclick = () => {
    ui.refOnTop = !ui.refOnTop;
    syncRefLayerOrder();
    top.classList.toggle('on', ui.refOnTop);
    toast(ui.refOnTop
      ? tr('底图叠在房间之上，便于对照描摹', 'Underlay above room fills for tracing')
      : tr('底图回到房间下方', 'Underlay back under room fills'));
  };

})();
/* ======================= 临摹工作台：标定 / 画墙 / 识别房间 ======================= */
(function bindWallWorkbench(){
  const wb = document.getElementById('wbTools');
  if (!wb) return;
  wb.addEventListener('click', e => {
    const b = e.target.closest('[data-wb]');
    if (!b) return;
    const t = b.dataset.wb;
    if (viewMode === '3d'){
      toast(tr('请先切回 2D 平面再标定或画墙', 'Switch to 2D plan before calibrating or drawing walls'));
      return;
    }
    if(t==='calibrate')return startCalibration(false);
    setTool(t);closeDrawers();
  });
  document.getElementById('wbAlignOrtho')?.addEventListener('click', () => { runAlignOrtho(); });
  document.getElementById('wbRedrawSeg')?.addEventListener('click', () => { runRedrawSegment(); });
  function selectedWallIndices(){
    const s = new Set(ui.selWalls || []);
    if (ui.sel?.kind === 'wall'){
      const i = +String(ui.sel.id).slice(1);
      if (i >= 0) s.add(i);
    }
    return [...s].filter(i => i >= 0 && i < WALLS.length).sort((a,b)=>a-b);
  }
  function runAlignOrtho(){
    if (!WALLS.length){ toast(tr('无墙可对齐', 'No walls to align')); return; }
    const idxs = selectedWallIndices();
    const res = WallWorkbench.alignWallsOrtho(WALLS, idxs.length ? idxs : null, {});
    if (!res.changed){
      toast(tr('已接近正交，无需调整（或选中的是斜墙）', 'Already ortho or slanted walls skipped'));
      return;
    }
    mutate(() => {
      WALLS = res.walls;
      if (GEOM_SOURCE === 'ai-draft') GEOM_SOURCE = 'custom';
      persistGeometry();
    });
    try { window.View3D?.sync(true); } catch(e) {}
    toast(tr(`已正交对齐 ${res.changed} 段`, `Ortho-aligned ${res.changed} segment(s)`));
  }
  function runRedrawSegment(){
    const idxs = selectedWallIndices();
    if (!idxs.length){
      toast(tr('请先选中要重画的墙段', 'Select a wall segment first'));
      setTool('select');
      return;
    }
    const idx = idxs[idxs.length - 1];
    const doomed = WALLS[idx];
    const cl = WallWorkbench.wallCenterline(doomed);
    const startCandidates = [cl.a, cl.b];
    mutate(() => {
      WALLS.splice(idx, 1);
      state.demolished = [];
      GEOM_SOURCE = 'custom';
      ui.selWalls = new Set();
      ui.sel = null;
      persistGeometry();
    });
    // 从邻近仍存在的角点吸附起步
    let start = startCandidates[0];
    let best = Infinity;
    startCandidates.forEach(cand => {
      const c = WallWorkbench.findWallCorner(WALLS, cand, 200);
      if (c && Math.hypot(c.pt.x - cand.x, c.pt.y - cand.y) < best){
        best = Math.hypot(c.pt.x - cand.x, c.pt.y - cand.y);
        start = { x: c.pt.x, y: c.pt.y };
      }
    });
    const g = WallWorkbench.GRID;
    start = { x: WallWorkbench.snap(start.x, g), y: WallWorkbench.snap(start.y, g) };
    setTool('drawwall');
    ui.wbA = start; ui.wbCur = start;
    renderWbPreview();
    try { window.View3D?.sync(true); } catch(e) {}
    toast(tr('已删该段 · 从角点继续画墙（回车结束）', 'Segment removed · continue drawing from corner'));
  }
    document.getElementById('wbAngleSnap')?.addEventListener('click', () => {
    ui.angleSnap = !ui.angleSnap;
    syncAngleSnapBtn();
    toast(ui.angleSnap
      ? tr('已开 15° 磁吸（按住 Shift 可临时自由斜墙）', '15° snap on (hold Shift for free angle)')
      : tr('已关磁吸 · 可画任意斜墙', 'Snap off · free slanted walls'));
  });
  syncAngleSnapBtn();
  document.getElementById('calibApply')?.addEventListener('click', () => {
    const modeArea = document.getElementById('calibModeArea')?.checked;
    let cal = null;
    let origin = null;
    if (modeArea){
      const areaM2 = +document.getElementById('calibArea')?.value;
      let worldArea = 0;
      if (ui.calibA && ui.calibB){
        worldArea = Math.abs(ui.calibB.x - ui.calibA.x) * Math.abs(ui.calibB.y - ui.calibA.y);
        origin = {x:(ui.calibA.x+ui.calibB.x)/2, y:(ui.calibA.y+ui.calibB.y)/2};
      } else if (REF_PLACEMENT){
        worldArea = REF_PLACEMENT.w * REF_PLACEMENT.h;
        origin = {x: REF_PLACEMENT.x + REF_PLACEMENT.w/2, y: REF_PLACEMENT.y + REF_PLACEMENT.h/2};
      } else if (WALLS.length){
        const bb = WallWorkbench.bboxOfWalls(WALLS);
        worldArea = bb.w * bb.h;
        origin = {x: bb.x + bb.w/2, y: bb.y + bb.h/2};
      }
      cal = WallWorkbench.calibFactorFromArea(worldArea, areaM2);
      if (!cal){ toast(tr('请填写有效建筑面积㎡（建议量外墙轮廓）', 'Enter valid building area m²')); return; }
      cal.a = origin; cal.b = origin;
    } else {
      if (!ui.calibA || !ui.calibB){ toast(tr('请先点选两个端点', 'Pick two endpoints first')); return; }
      const real = +document.getElementById('calibLen')?.value;
      cal = WallWorkbench.calibFactor(ui.calibA, ui.calibB, real);
      if (!cal||real<100||real>200000){ toast(tr('长度无效', 'Invalid length')); return; }
      origin = cal.a;
    }
    if(!(cal.factor>0&&cal.factor<=100&&cal.factor>=.01))return toast('请核对真实长度及单位');
    mutate(() => {
      const f = cal.factor;
      for(const p of state.design.points){
        p.x=origin.x+(p.x-origin.x)*f; p.y=origin.y+(p.y-origin.y)*f;
        if(p.itemId){p.anchorX=origin.x+(p.anchorX-origin.x)*f;p.anchorY=origin.y+(p.anchorY-origin.y)*f;}
      }
      WALLS = WallWorkbench.scaleWalls(WALLS, origin, f);
      ROOMS = WallWorkbench.scaleRooms(ROOMS, origin, f);
      state.furniture = WallWorkbench.scaleFurniture(state.furniture, origin, f);
      state.measures = (state.measures || []).map(m => ({
        a: {x: origin.x + (m.a.x - origin.x)*f, y: origin.y + (m.a.y - origin.y)*f},
        b: {x: origin.x + (m.b.x - origin.x)*f, y: origin.y + (m.b.y - origin.y)*f}
      }));
      WINS = WallWorkbench.scaleWins(WINS, origin, f);
      DOORS = WallWorkbench.scaleDoors(DOORS, origin, f);
      SLIDES = WallWorkbench.scaleSlides(SLIDES, origin, f);
      BAY_LINTELS = WallWorkbench.scaleWins(BAY_LINTELS, origin, f);
      REF_PLACEMENT = WallWorkbench.scalePlacement(REF_PLACEMENT, origin, f);
      applyRefPlacementAttrs();
      cal.placement = {x: REF_PLACEMENT.x, y: REF_PLACEMENT.y, w: REF_PLACEMENT.w, h: REF_PLACEMENT.h};
      GEOM_CALIB = cal;
      Openings.infer();
      persistGeometry();
      savePipeline({scaleCalib: cal, refPlacement: REF_PLACEMENT});
    });
    ui.calibA = ui.calibB = ui.wbCur = null;
    document.getElementById('calibPrompt')?.classList.remove('show');
    setTool('select');
    renderOpenings();
    renderDims();
    fitView(); afterCalibration();
    try { window.View3D?.sync(true); } catch(e) {}
    if (cal.mode === 'area'){
      toast(tr(`已按建筑面积 ${fmt(cal.areaM2,1)} ㎡ 标定（×${fmt(cal.factor,3)}）`,
               `Calibrated by area ${fmt(cal.areaM2,1)} m² (×${fmt(cal.factor,3)})`));
    } else {
      toast(tr(`已标定：图上 ${fmt(cal.worldMm/1000,2)} m → 真实 ${fmt(cal.realMm/1000,2)} m（×${fmt(cal.factor,3)}）`,
               `Calibrated: ${fmt(cal.worldMm/1000,2)} m on plan → ${fmt(cal.realMm/1000,2)} m real (×${fmt(cal.factor,3)})`));
    }
  });
  updateGeomBadge();
})();