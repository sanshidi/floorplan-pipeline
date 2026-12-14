/* 按实测比例识别候选门洞。核对窗口只编辑临时列表，确认后一次性提交。 */
const Openings=(()=>{
  const W=WallWorkbench;
  const mid=rect=>[(rect[0]+rect[2])/2,(rect[1]+rect[3])/2];
  const pending=()=>DOORS.filter(d=>d._heuristic).length;
  function infer(){
    if(GEOM_SOURCE!=='ai-draft'||!GEOM_CALIB||!WALLS.length||state.design.dirty)return;
    const manual=DOORS.filter(d=>!d._heuristic);
    const proposed=W.doorGaps(WALLS,[...manual,...WINS,...SLIDES]);
    if(!proposed.length&&manual.length===DOORS.length)return;
    const all=[...manual,...proposed];
    const found=W.findRoomsFromWalls(WALLS,{openings:[...all,...WINS,...SLIDES],minAreaM2:.32});
    if(!found.length||found.length<ROOMS.length)return;
    for(const d of proposed){
      const [x,y]=mid(d.rect);
      const side=sign=>found.find(r=>W.containsPoint(r.poly,x+d.o[0]*sign*400,y+d.o[1]*sign*400));
      if(!side(1)&&side(-1))d.o=d.o.map(n=>-n);
    }
    if(found.length!==ROOMS.length){
      const used=new Set();
      // 用户已经命名过的空间沿用与旧中心点对应的用途，未命名空间按新编号排列。
      const old=ROOMS.map(r=>({r,info:state.rooms[r.id]}));
      const names={};
      for(const r of found){
        const prev=old.find(({r:o,info})=>info&&!/^房间\s*\d+$/.test(info.name)&&!used.has(o.id)&&W.containsPoint(r.poly,...(o.at||W.centroid(o.poly))));
        if(prev){names[r.id]=prev.info;used.add(prev.r.id);}
      }
      ROOMS=found;state.rooms=names;syncRoomStateFromROOMS();
    }
    DOORS=all;
    state.design.review=true;
  }
  async function edit(thenReview=false){
    if(!Design.isMeasured(state))return startCalibration(true);
    const rows=DOORS.map(d=>({type:d.entry?'entry':'door',d:Design.clone(d),guessed:!!d._heuristic}));
    // 已有窗和推拉门可以直接在绘图工具中删除重放。此处集中核对门的用途和开启方向。
    if(!rows.length){drawer('build');return toast('未发现候选门洞，请选入户门或放门工具');}
    if(imageRef.imageDataUrl&&rows.some(r=>r.guessed)){
      const version=revision;
      try{
        const img=await loadImageFromUrl(imageRef.imageDataUrl,7500);
        const frame=Trace.raster(img);
        for(const row of rows){
          if(!row.guessed)continue;
          const guess=Trace.readSwing(row.d,frame,REF_PLACEMENT);
          if(guess){Object.assign(row.d,guess);row.read=true;}
        }
      }catch{/* 原图不可读时仍可核对缺口。 */}
      if(version!==revision||preview)return;
    }
    const b=W.bboxOfWalls(WALLS),scale=Math.max(b.w,b.h),pad=scale*.055;
    const opts=[['door','房门'],['entry','入户门'],['win','窗'],['slide','推拉门'],['reject','忽略缺口']];
    const underlay=imageRef.imageDataUrl?`<image x="${REF_PLACEMENT.x}" y="${REF_PLACEMENT.y}" width="${REF_PLACEMENT.w}" height="${REF_PLACEMENT.h}" opacity=".36" href="${imageRef.imageDataUrl}"/>`:'';
    const markup=rows.map(({type,d,guessed,read},i)=>`<div class="opening-row" data-opening="${i}">
      <label><b>${i+1}</b>${Math.round(d.len)} mm ${read?'<small>读图</small>':guessed?'<small>待核</small>':''}</label>
      <select aria-label="门洞 ${i+1} 类型" data-type="${i}">${controls(opts,type)}</select>
      <div class="opening-actions"><button data-flip="${i}" type="button">反向开启</button><button data-hinge="${i}" type="button">换铰链侧</button></div></div>`).join('');
    dialog('核对门洞',`<div class="opening-grid">
      <div class="opening-canvas"><svg role="img" aria-label="门洞编号与开启方向" viewBox="${b.x-pad} ${b.y-pad} ${b.w+pad*2} ${b.h+pad*2}">
        ${underlay}${$('#gWalls').innerHTML}<g id="openingMarks"></g></svg></div>
      <div class="opening-list"><p class="subtle">按编号对照底图。候选门洞根据墙线缺口推算，请指出入户门，并核实扇形所示的开门方向。${rows.some(r=>r.read)?'“读图”表示从底图圆弧推测了方向。':''}</p>${markup}</div></div>
      <div class="delivery-footer"><span>忽略缺口后，相关空间可能需要重新识别。点击编号定位。</span>
        ${actionBtn('close','取消')}<button id="saveOpenings" class="btn primary">确认门洞${thenReview?'并继续':''}</button></div>`,true);
    function paint(active){
      const radius=scale/36;
      $('#openingMarks').innerHTML=rows.map(({d,type},i)=>{
        const [x,y]=mid(d.rect),[a,b]=d.h,alpha=type==='reject'?.35:1;
        const color=type==='entry'?'#12654f':type==='win'||type==='slide'?'#2c6a9a':'#454d48';
        const shape=['entry','door'].includes(type)?
          `<path d="M${a} ${b}l${d.o[0]*d.len} ${d.o[1]*d.len}A${d.len} ${d.len} 0 0 ${d.o[0]*d.c[1]-d.o[1]*d.c[0]>0?1:0} ${a+d.c[0]*d.len} ${b+d.c[1]*d.len}Z" fill="${color}" fill-opacity=".13" stroke="${color}" stroke-width="${radius*.11}"/>`:
          `<rect x="${d.rect[0]}" y="${d.rect[1]}" width="${d.rect[2]-d.rect[0]}" height="${d.rect[3]-d.rect[1]}" fill="${color}"/>`;
        return `<g data-mark="${i}" opacity="${alpha}">${shape}
          <circle r="${radius}" cx="${x}" cy="${y}" fill="${i===active?'#0a8161':color}" stroke="#fff" stroke-width="${radius*.12}"/>
          <text x="${x}" y="${y+radius*.36}" font-size="${radius}" fill="white" text-anchor="middle">${i+1}</text></g>`;
      }).join('');
      all('[data-opening]').forEach((item,i)=>{
        item.classList.toggle('current',i===active);
        item.querySelector('.opening-actions').hidden=!['entry','door'].includes(rows[i].type);
        const field=item.querySelector('select');
        if(field.value!==rows[i].type)field.value=rows[i].type;
      });
    }
    $('#openingMarks').onclick=e=>{
      const el=e.target.closest('[data-mark]');if(!el)return;
      const i=+el.dataset.mark;paint(i);
      all('[data-opening]')[i].scrollIntoView({block:'nearest'});
    };
    all('[data-opening]').forEach((item,i)=>{
      item.onclick=e=>{
        const d=rows[i].d;
        if(e.target.matches('[data-flip]'))d.o=d.o.map(n=>-n);
        if(e.target.matches('[data-hinge]')){
          d.h=d.h.map((v,k)=>v+d.len*d.c[k]);d.c=d.c.map(n=>-n);
        }
        paint(i);
      };
      item.querySelector('select').onchange=e=>{
        if(e.target.value==='entry')for(const row of rows)if(row.type==='entry')row.type='door';
        rows[i].type=e.target.value;paint(i);
      };
    });
    paint(0);
    $('#saveOpenings').onclick=()=>{
      const removed=rows.some(row=>row.type==='reject');
      mutate(()=>{
        DOORS=[];
        for(const {d,type} of rows){
          if(type==='reject')continue;
          if(type==='win'){WINS.push(d.rect);continue;}
          if(type==='slide'){SLIDES.push({rect:d.rect,v:d.rect[3]-d.rect[1]>d.rect[2]-d.rect[0]});continue;}
          delete d._heuristic;
          d.entry=type==='entry';d.name=d.entry?'入户门':d.name==='待核门洞'||d.name==='入户门'?'门':d.name;
          DOORS.push(d);
        }
        if(removed){state.design.dirty=true;state.design.review=true;}
        persistGeometry();
      });
      closeDialog();renderChat();
      if(removed)return rebuild();
      if(thenReview&&state.design.review)return reviewSpaces();
      toast('已更新门洞与开启方向');
    };
  }
  return {infer,edit,pending};
})();
