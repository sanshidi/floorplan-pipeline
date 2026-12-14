/* 图片文字仅供人工核对。按实际位置把候选标注分配给墙边和空间，绝不据此直接改动设计。 */
const Annotations=(()=>{
  'use strict';
  let available=false,readings=[],busy=false,done=false,seq=0;
  const url='/v1/annotations';
  function reset(){readings=[];busy=done=false;seq++;}
  function headers(){
    const key=FloorplanAiDraft.apiKey();
    return key?{'X-API-Key':key}:{};
  }
  async function check(){
    if(safeApi()!==location.origin)return;
    try{
      const res=await fetch(url,{headers:headers(),redirect:'error',signal:AbortSignal.timeout(2500)});
      available=res.ok&&(await res.json()).available===true;
      if(available&&imageRef.imageDataUrl&&ready&&!preview)renderChat();
    }catch{}
  }
  const labelRE=/^(?:主卧室?|次卧室?|卧室|卧房|大卧室|小卧室|小孩房|儿童房|子女房|老人房|父母房|男孩房|女孩房|客卧|客房|客厅|起居室|起居厅|餐厅|餐厨|厨房|西厨|中厨|厨卫|客餐厅|阳台|露台|生活阳台|景观阳台|洗衣阳台|卫生间|卫浴|公卫|主卫|客卫|次卫|洗手间|浴室|洗衣房|家政间|储物间|储藏室|衣帽间|过厅|入户花园|过道|走廊|玄关|门厅|书房|工作室|茶室|多功能房|活动室|儿童活动室)[一二三四五1-5]?$/;
  function normalize(rows){
    return rows.slice(0,300).flatMap(row=>{
      if(!(row?.score>=.35&&row.x>=0&&row.x<=1&&row.y>=0&&row.y<=1)||typeof row.text!=='string')return [];
      const t=row.text.normalize('NFKC').replace(/\s/g,'').replace(/^[-—+↑|]/,'').replace(/[-—|]$/,'');
      const name=t.replace(/\d+(\.\d+)?(㎡|m²|m2|平方米)$/i,'');
      const center={x:row.x,y:row.y,score:row.score};
      if(labelRE.test(name))return [{...center,name}];
      const m=t.match(/^(\d{1,5}(?:\.\d+)?)(毫米|mm|米|m)?$/i);
      if(!m)return [];
      const length=Math.round(+m[1]*(/^(米|m)$/i.test(m[2])?1000:1));
      return length>=500&&length<=60000?[{...center,length}]:[];
    });
  }
  const world=(label,p)=>[p.x+label.x*p.w,p.y+label.y*p.h];
  function suggestSize(labels,p,edge){
    if(!edge)return null;
    const {a,b}=edge;
    const distance=Math.hypot(a.x-b.x,a.y-b.y);
    if(!distance)return null;
    const candidates=labels.filter(label=>label.length).flatMap(label=>{
      const [x,y]=world(label,p);
      const offset=Math.abs((x-a.x)*(b.y-a.y)-(y-a.y)*(b.x-a.x))/distance;
      const center=Math.abs((x-(a.x+b.x)/2)*(b.x-a.x)+(y-(a.y+b.y)/2)*(b.y-a.y))/distance;
      if(offset>.17*distance||center>.075*distance)return [];
      return [{length:label.length,delta:offset+center*2}];
    }).sort((a,b)=>a.delta-b.delta);
    return candidates.length&&candidates.every(l=>l.length===candidates[0].length)?candidates[0].length:null;
  }
  function suggestName(labels,p,r){
    const possible=labels.filter(t=>t.name&&WallWorkbench.containsPoint(r.poly,...world(t,p)));
    const choices=[...new Set(possible.map(t=>t.name))];
    return choices.length===1?choices[0]:null;
  }
  const guess=r=>suggestName(readings,REF_PLACEMENT,r);
  const distance=()=>suggestSize(readings,REF_PLACEMENT,calibrationEdge());
  const canRead=()=>available&&!!imageRef.imageDataUrl&&!done&&safeApi()===location.origin;
  function button(){
    if(!canRead())return '';
    return `<div class="annotation-read"><button type="button" class="textbtn" data-action="annotations" ${busy?'disabled':''}>${icon(busy?'loader-circle':'scan-line')}${busy?'正在读取图上文字…':'本机读取标注'}</button>
      <small>仅发送至本机的 Mac 文字识别服务，结果需确认。</small></div>`;
  }
  async function canvasFile(img){
    const canvas=document.createElement('canvas');
    const factor=Math.min(2,1800/Math.max(img.naturalWidth,img.naturalHeight));
    const w=canvas.width=Math.max(1,Math.round(img.naturalWidth*factor));
    const h=canvas.height=Math.max(1,Math.round(img.naturalHeight*factor));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
    const frame=ctx.getImageData(0,0,w,h),pixels=frame.data;
    for(let i=0;i<pixels.length;i+=4){
      const l=pixels[i]*.299+pixels[i+1]*.587+pixels[i+2]*.114;
      pixels[i]=pixels[i+1]=pixels[i+2]=(l-120)*1.95;
    }
    ctx.putImageData(frame,0,0);
    return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('图片处理失败')),'image/png'));
  }
  async function read(){
    if(!canRead()||busy)return;
    const call=++seq;
    busy=true;renderChat();
    try{
      const img=await loadImageFromUrl(imageRef.imageDataUrl,12000);
      const body=await canvasFile(img);
      if(call!==seq||!canRead())return;
      const res=await fetch(url,{method:'POST',headers:{...headers(),'Content-Type':'image/png'},body,
        signal:AbortSignal.timeout(45000),redirect:'error'});
      if(!res.ok)throw new Error();
      const labels=normalize((await res.json()).labels);
      if(call!==seq||!state.design.review)return;
      readings=labels;done=true;
      const size=distance(),names=labels.filter(t=>t.name).map(t=>t.name);
      const message=names.length?'读到'+names.slice(0,7).join('、')+(names.length>7?'等':'')+'，核对空间时会按位置预填。':'暂未读到明确的房间名称，稍后可以手动指定。';
      reply(message+(Design.isMeasured(state)||size?'':' 高亮边的长度仍需填写。'));
    }catch{if(call===seq)reply('本机文字识别未完成。可以直接告诉我真实长度和房间用途。');}
    finally{if(call===seq){busy=false;renderChat();}}
  }
  return {check,reset,read,button,distance,guess,normalize,suggestName,suggestSize};
})();
