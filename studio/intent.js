/* 解析明确指令并保留用户选区。语言模型只补齐没有明确表达的意图。 */
const Intent = (() => {
  const D=Design;
  const names={relink:'跟随家具调整点位',office:'单人办公',dualOffice:'双人办公',storage:'增加收纳',reading:'阅读角',family:'亲子活动区',dining:'用餐区',
    accessible:'通行优化',sleep:'卧室布置',electrical:'全屋电路',layout:'全屋布置',saver:'控制预算',style:'风格搭配',
    estimate:'费用明细',check:'交付检查',ask:'设计咨询',outlet:'插座',network:'网络口',switch:'开关',light:'灯位',
    appliance:'设备电源',tv:'电视口',lock:'锁定物件',unlock:'解除锁定',locked:'锁定清单',remove:'移除物件',rotate:'旋转物件',move:'移动物件',add:'添加家具',finish:'硬装选材',profile:'居住需求'};
  const patterns=[
    ['dualOffice',/夫妻.{0,6}(办公|工作)|两台电脑|两个工位|两张书桌|双人办公|双工位|(?:两|2|双|二).{0,7}(?:人|位|个).{0,8}(?:工位|办公|工作|书桌|电脑|学习)|(?:办公|工位).{0,3}(?:两人|2人)/],
    ['office',/办公区|办公|工位|书桌|工作台|电脑桌|写字台|学习桌|居家工作|在家工作|改.{0,2}书房/],
    ['reading',/阅读|读书角|看书|读书区/],['storage',/收纳|储藏|储物|放书|书柜|藏书|柜子/],
    ['accessible',/适老|无障碍|轮椅|老人|长辈|通行|动线|过道太窄/],
    ['family',/游戏区|儿童区|活动区|亲子|孩子玩|小孩玩|玩耍|儿童活动|去客厅化/],
    ['dining',/用餐|就餐|餐桌|吃饭/],['sleep',/睡觉|双人床|单人床|客卧|放床|床位/],
    ['electrical',/电路|电气|水电|布电|点位|布线|开关.{0,3}插座|插座.{0,3}开关/],
    ['network',/网线|网口|网络口/],['outlet',/插座|插孔|五孔|充电口|电源口|插排/],
    ['switch',/开关/],['light',/灯位|灯光|照明|顶灯/],
    ['saver',/省钱|便宜|省一点|压低|降本|降预算|降价|控制在|控制预算|节省|压到|超预算|经济型|省预算/],
    ['layout',/(?:设计|一张图|户型图?|量房|平面图)(?:一?直)?到(?:施工)?落地|落地的?(?:装修|设计)?方案|(?:一|1|两|二|2|几)(?:种|套|个|版)(?:可选的?|不同的?|全屋|整屋|装修|平面|布置|设计){0,2}方案|方案设计|全套|全案|整体方案|装修方案|帮我装修|一站式|自动设计|设计新家|硬装.{0,6}软装|软装.{0,6}硬装|试排|布置方案|全屋方案|整套方案|自动布置|布置家具|设计方案|整体设计|来一套|完整方案|平面布置|平面方案|重新布局|搭配家具|配齐|一键设计|出方案|全屋设计|整屋设计|全屋布局|全屋布置/]
  ];
  const aliases=[/客厅|起居室|客餐厅/,/主卧|主人房/,/厨房|餐厨/,/餐厅/,/阳台/,/次卧|子女房|次房/,/儿童房|小孩房|孩子房/,/卫生间|卫浴|洗手间|主卫|客卫/,/书房/,/过道|走廊/];
  const equipmentTerms={
    洗碗机:'dishwasher',洗碟机:'dishwasher',烘干机:'dryer',干衣机:'dryer',洗衣机:'washer',冰箱:'fridge',
    蒸烤箱高柜:'ovencol',蒸烤一体机:'ovencol',蒸烤箱:'ovencol',电热水器:'waterheater',
    空气净化器:'purifier',柜机空调:'aircon',柜式空调:'aircon',挂机空调:'acwall',挂式空调:'acwall',空调:'acwall'
  };
  const equipmentWords=new RegExp(Object.keys(equipmentTerms).sort((a,b)=>b.length-a.length).join('|'),'g');
  // 按词组分辨采购、只留电源和明确排除。设备的功率始终来自用户填写。
  function deviceRequests(text){
    const matches=[...text.matchAll(equipmentWords)],out=[];
    const boundary=/[。；;！!？，,、]|同时|另外|然后/;
    let negative=false;
    for(const [i,match] of matches.entries()){
      const word=match[0],prev=matches[i-1];
      const gap=text.slice(prev?prev.index+prev[0].length:0,match.index);
      const before=gap.split(boundary).at(-1);
      const tail=text.slice(match.index+word.length,matches[i+1]?.index);
      const after=tail.replace(/^[，,](?=(?:额定)?功率|只预留|只留)/,'').split(boundary)[0];
      const isList=!!prev&&/^(?:[、和与及或还有]|以及)*$/.test(gap);
      const omit=/(?:不要|别|不|不用|不需要|不必|不想|不打算|无需|暂缓|取消|去掉|保留|已经有|已有|不考虑)(?:再|新|增加|加|买|装|放|添|摆|要|做|预留|考虑|安装|原有|现有|一个|一台|的){0,4}$/.test(before);
      negative=omit||isList&&negative||/^(?:先)?(?:不要|不加|不买|不需要|不用|不装|不放|不考虑|保留|不动)/.test(after);
      const power=/(?:设备)?电源|插座|电位|电路点位|用电点/.test(after)||/(?:预留|留个|留一个).{0,5}(?:电源|插座)/.test(before);
      const reserve=power&&(!negative||/只(?:要|留|预留)/.test(after));
      const type=equipmentTerms[word];
      if(out.some(d=>d.type===type&&!d.skip))continue;
      const watts=after.match(/^(?:设备电源|电源|插座|预留|只留|只|的|调整为|改成|改为|设为|功率|额定|为|约|是|[（(，,:：])*(\d{1,6}(?:\.\d{1,3})?)\s*(千瓦|kW|瓦|W)(?![a-z])/i);
      const powerValue=watts?+watts[1]*(/千瓦|kw/i.test(watts[2])?1000:1):null;
      const updatePower=/功率/.test(before+after)&&/调整|改成|改为|修改|填|设为|更新/.test(before+after);
      out.push({type,word,skip:negative&&!reserve,reserve:reserve||updatePower,updatePower,watts:powerValue>0&&powerValue<1e7?D.amount(powerValue):null});
    }
    if(/(?:只|仅)(?:需要|要|做|给)?(?:预留|留).*(?:电源|插座|电位|用电点)/.test(text)&&!/[，,。；;]/.test(text))
      for(const d of out)if(!d.skip)d.reserve=true;
    return out;
  }
  function deviceRoom(s,type){
    const preferred={dishwasher:/厨/,ovencol:/厨/,fridge:/厨/,washer:/洗衣|生活阳台/,dryer:/洗衣|生活阳台/}[type];
    const choices=preferred?D.usable(s).filter(r=>preferred.test(D.roomName(s,r))):[];
    return choices.length===1?choices[0]:null;
  }
  const furnitureTerms={...equipmentTerms,单人沙发:'armchair',转角沙发:'cornersofa',边几:'sidetable',办公椅:'officechair',阅读椅:'armchair',鞋柜:'shoecab',餐边柜:'cabinet',飘窗垫:'baycushion',钢琴:'piano',水槽:'ksink',橱柜:'counter',沙发:'sofa',茶几:'coffeetable',地毯:'rug',电视柜:'tvstand',绿植:'plant',床头柜:'nightstand',床:'bed',
    书桌:'desk',椅子:'chair',餐椅:'chair',餐桌:'table',书架:'bookshelf',衣柜:'wardrobe',落地灯:'floorlamp',电视:'tv'};
  function price(t) {
    // “预算15w”和“洗碗机1800W”同句时，设备功率不能写进目标预算。
    if(t.match(equipmentWords)||/功率|电源|瓦数|耗电/.test(t)){
      t=t.replace(/\d+\.?\d*(?:kW|W|千瓦|瓦)/gi,(word,i)=>{
        const explicit=/(?:预算|造价|总价|控制在|压到|最多|上限|花费|花)[^\d，,]{0,5}$/.test(t.slice(0,i));
        return explicit&&/^\d+\.?\d*w$/i.test(word)?word:'';
      });
    }
    const numerals='零一二三四五六七八九';
    t=t.replace(/([零一二三四五六七八九两十百]+)(?=[万千])/g,m=>{
      let value=0,digit=0;
      for(const c of m.replaceAll('两','二')){
        if(c==='百'||c==='十'){value+=(digit||1)*(c==='百'?100:10);digit=0;}
        else digit=numerals.indexOf(c);
      }
      return String(value+digit);
    });
    const budgets=[...t.matchAll(/(?:预算|造价|总价)[^\d，,。；;]{0,6}(\d+\.?\d*)\s*([wW万千]?)/g)];
    const general=budgets.filter(b=>{
      const before=t.slice(0,b.index).split(/[，,。；;]/).at(-1);
      return /(?:总|全屋|整屋|整体)$/.test(before)||!Object.keys(furnitureTerms).some(word=>before.endsWith(word)||before.endsWith(word+'的'));
    });
    if(budgets.length&&!general.length)return null;
    const m=general.at(-1)||t.match(/(?:控制在|控制到|压到|不超|最多|上限|降到|花费|花)[^\d，,。；;]{0,5}(\d+\.?\d*)\s*([wW万千]?)(?![\d.米厘米毫公分人个口置处层盏张把件台瓦天时]|mm|cm|[m㎡%])/i)||t.match(/(\d+\.?\d*)\s*([万wW])/);
    return m ? Math.min(1e8,+m[1]*(/[wW万]/.test(m[2])?10000:m[2]==='千'?1000:1)) : 0;
  }
  function findRoom(s,t) {
    const rs=s.geometry.rooms.slice().sort((a,b)=>D.roomName(s,b).length-D.roomName(s,a).length);
    const direct=rs.find(r=>t.includes(D.roomName(s,r).replace(/\s/g,'')));
    if(direct)return direct;
    const re=aliases.find(re=>re.test(t));
    if(/主卫|客卫/.test(t))return rs.find(r=>D.roomName(s,r).includes(t.match(/主卫|客卫/)[0]));
    if(re)return rs.filter(r=>re.test(D.roomName(s,r))).sort((a,b)=>D.roomName(s,a).length-D.roomName(s,b).length)[0];
  }
  const categories={硬装:'hard',软装:'soft',电路:'electric',家电:'equipment',电器:'equipment'};
  const costItems=[...Object.keys(furnitureTerms),...Object.keys(categories)].sort((a,b)=>b.length-a.length);
  // 先隔离单件、分类与房间限价，避免“洗碗机预算 3000”变成添置洗碗机或降低全屋预算。
  function limitParts(s,text){
    const limits=[];
    const command=text.split(/([，,。；;！!？?\n])/).map(clause=>{
      const t=clause.replace(/\s/g,'');
      const part=t.match(/^(.+?)(?:的)?((?:预算|限价|价格|单价|总价|造价|不超过?|最多|至多|上限|控制在|控制到|压到)(?:是|为|在|改为|改成|不超过?|控制在|控制到|上限|最多|约|只要|¥|￥)*)([零一二三四五六七八九十百两\d.]+[千万元wW]?)(?:块钱?|元)?(?:以内|左右|内|以下)?$/);
      if(!part)return clause;
      const [,subject,,sum]=part;
      const key=costItems.find(word=>subject.endsWith(word));
      const prefix=key?subject.slice(0,-key.length):subject;
      const room=findRoom(s,prefix);
      const zone=aliases.find(re=>re.test(prefix));
      const roomOnly=room&&prefix.endsWith(D.roomName(s,room))||zone&&prefix.endsWith(zone.exec(prefix)[0]);
      if(!key&&!roomOnly)return clause;
      const ambiguous=room&&zone&&!prefix.includes(D.roomName(s,room))&&
        s.geometry.rooms.filter(r=>zone.test(D.roomName(s,r))).length>1;
      const action=/(?:加|放|添|购买|买|安装|需要|想要|换|试排|布置|摆|移走|移除|锁定|不要|规划)/.test(prefix);
      // 用电功率、家具长度等带单位的数值不作为金额。
      if(/[wW]$/.test(sum)&&equipmentTerms[key]&&!/预算|造价|价格|单价|限价/.test(t))return clause;
      const cap=price('预算'+sum);
      if(!cap)return clause;
      limits.push({label:(room?D.roomName(s,room):zone?zone.exec(prefix)[0]:'')+(key||''),type:furnitureTerms[key],
        group:categories[key],roomId:room?.id,unknown:ambiguous||!!zone&&!room,cap});
      return action?subject:'';
    }).join('').replace(/^[，,。；;！!？?\n]+|[，,。；;！!？?\n]+$/g,'');
    return {command:limits.length?command:text,limits};
  }
  function priceClause(s){
    return /^(?:(?:请|帮我|把|将|修改|调整|更新|设置|我的|目标|整体|全屋|整屋|总){0,5}(?:预算|造价|总价)(?:为|是|改为|改成|调整为|调到|控制在|控制到|约|上限|不超过?|降到|最多|¥|￥){0,3}|(?:控制在|控制到|压到|不超过?|最多|上限|降到))[零一二三四五六七八九十百两\d.]+[万千wW]?元?(?:以内|内|左右)?$/.test(s.replace(/\s/g,''));
  }

  function familyClause(s){
    const t=s.replace(/\s/g,'');
    const label=D.household(t).label;
    return !!label&&/^(?:现在|我们家?|我家|家里|家里有|常住成员|常住人数|人数|改成|改为|改到|变成|调整为|是|有|为|共|一共|就|只有|目前)*(?:了|人)?$/.test(t.replace(label,''));
  }
  function parse(s,text,selected,model) {
    const {command,limits}=limitParts(s,text);
    const raw=command.trim().replace(/\s+/g,'').replace(/不(?:想|打算|希望|允许|准备)(?:再)?/g,'不');
    const noElectric=/(?:不(?:用|需要|必|要|做|动|改|加|考虑|调整|规划|设计|变动)|别(?:动|改|加|做)|保留|保持)(?:再|去|加|改|做|原有|现有|原来|任何|设计|规划|增加|全屋|的){0,3}(?:电路|用电|水电|电气|插座|点位|灯位|开关|布线|网口)|(?:电路|用电|点位)(?:先)?(?:别动|不变|不动|保留|不要)/.test(raw);
    const noFurniture=/(?:不(?:动|改|换|要动|要改|要换|移动|调整|改变)|保留|保持|别动).{0,4}(?:家具|布置|现状|软装)|(?:家具|布置|软装)(?:保持)?(?:不变|不动|保留)/.test(raw);
    const noFinish=/(?:保留|保持|不(?:要)?(?:动|改|换|更换|调整)|别动).{0,4}(?:硬装|饰面|地板|地面)|(?:硬装|地面|地板)(?:保持)?(?:不变|不动|保留)/.test(raw);
    const skipDining=/(?:不需要|不用|不必|不要|别|不)(?:再|新|多|加|摆|放|添|做|布置|一张|留){0,4}(?:餐桌|用餐区|餐厅|餐椅)/g;
    const skipBed=/(?:不需要|不用|不要|不能|禁止|别|不)(?:在书房|给书房|再|新|多|加|安|增|摆|放|添|布置|一张|单人|双人|兼作|改成|做){0,6}(?:床(?!头)|客卧|卧室|客房)/g;
    const noDining=!!raw.match(skipDining);
    const keepStudy=!!raw.match(skipBed)||/(?:保留|保持|独立|不改|不动|只当|只做|只用作)(?:原有|现有|独立|的)?书房|书房[^，,。；;]{0,6}(?:独立|不变|保留|不动|不改|只办公|只用来办公)/.test(raw);
    const excludeFurniture=/(?:不要|不用|不加|不放|不摆|不需要|不布置)(?:新|任何|新增|加|摆|布置|放|添置){0,2}(?:家具|软装)/.test(raw);
    // 先排除否定句，再识别要执行的动作。原话完整保留给项目记录。
    const t=raw.replace(skipDining,'').replace(skipBed,'')
      .replace(/(?:不需要|不用|不必|不要|别|不)(?:再|去|加|改|做|原有|现有|动|考虑|调整|规划|设计|布置|放|摆|新增|增加|全屋|的){0,4}(?:电路|用电|水电|电气|插座|点位|灯位|开关|布线|网口|双人办公|办公|书桌|阅读角|家具|软装|硬装|地板|地面)/g,'')
      .replace(/(?:保留|保持)(?:原有|现有|原|的){0,2}(?:电路|点位|家具|软装|硬装|地板|地面)/g,'')
      .replace(/(?:电路|用电|点位|硬装|软装|家具|地面|地板)(?:先|保持)?(?:别动|不变|不动|保留|不要)/g,'');
    const picked=selected?.kind==='furn'?s.furniture.find(f=>f.id===selected.id):null;
    const pt=selected?.kind==='point'?s.design.points.find(p=>p.id===selected.id):null;
    const focus=selected?.kind==='room'?s.geometry.rooms.find(r=>r.id===selected.id):
      picked?D.roomAt(s,picked.cx,picked.cy):pt?D.roomAt(s,pt.x,pt.y):null;
    const named=findRoom(s,t);
    const zone=aliases.find(re=>re.test(t));
    const matching=zone?D.usable(s).filter(r=>zone.test(D.roomName(s,r))&&(!/主卫|客卫/.test(t)||D.roomName(s,r).includes(t.match(/主卫|客卫/)[0]))):[];
    const exact=matching.filter(r=>t.includes(D.roomName(s,r).replace(/\s/g,'')));
    const ambiguous=exact.length===1||matching.some(r=>r.id===focus?.id)?[]:matching.length>1?matching:[];
    const global=/全屋|整屋|所有房间|全部空间|每个房间|全房/.test(t);
    const theme=/胡桃|复古|中古|深木/.test(t)?'walnut':/奶油|法式/.test(t)?'cream':/灰|现代|极简|冷色/.test(t)?'grey':/原木|橡木|日式|自然风|木质|北欧/.test(t)?'oak':null;
    const total=price(t),target=total||0;
    const count=t.match(/([一二三四五六两\d])(?:个|处|组|张|只|盏|把)/)?.[1];
    const n=Math.max(1,Math.min(6,Number(count)||'一二三四五六'.indexOf(count)+1||(count==='两'?2:1)));
    const people=D.household(t).label;
    const protect=Object.entries(furnitureTerms).filter(([word])=>new RegExp('(保留|不动|不换|不改|别动|不要移走|不要动|不移动|留下|沿用).{0,5}'+word+'|'+word+'(不动|不换|保持|保留)').test(raw)).map(([,type])=>type);
    const requests=deviceRequests(raw),devices=requests.filter(d=>!d.skip&&!(d.reserve&&noElectric));
    const device=devices[0];
    const item=Object.keys(furnitureTerms).sort((a,b)=>b.length-a.length).find(k=>t.includes(k));
    const namedItem=s.furniture.filter(f=>f.name&&t.includes(f.name.replace(/\s/g,'')))
      .sort((a,b)=>b.name.length-a.name.length)[0];
    const literal=namedItem&&namedItem.name.replace(/\s/g,'').length>=(item?.length||0)?namedItem:null;
    const floor=Object.keys(MATS).find(k=>t.includes(MATS[k].name.replace(/\s/g,'')))||
      (/木地板/.test(t)?(/胡桃/.test(t)?'walnut':'wood'):/防滑砖/.test(t)?'antislip':/地砖/.test(t)?'tile800':null);
    const wall=WALL_FINISHES.find(w=>t.includes(w.name)&&/墙|刷|涂/.test(t))?.id||(/白墙|墙.*白色|刷白/.test(t)?'white':null);
    const ceiling=/吊顶/.test(t)?(/不吊顶|取消吊顶/.test(t)?'keep':/铝/.test(t)?'aluminum':'gypsum'):null;
    const tasks=patterns.filter(([,re])=>re.test(t)).map(([id])=>id).filter(id=>!noElectric||(!D.kinds[id]&&id!=='electrical'));
    let intent=tasks[0];
    const diningSet=intent==='dining'&&/餐桌.*餐椅|餐椅.*餐桌|[两二三四234]人(?:的)?餐桌/.test(t);
    const forbidden=/拆.{0,4}墙|拆.{0,3}柱|承重墙.{0,5}(打通|去掉|拆掉)|电线规格|断路器|空气开关|电线截面|怎么接线|接线图|几平方的?线/.test(t.replace(/不拆墙|不动承重墙/g,''));
    if(forbidden)intent='safety';
    else if(/住得下|住不住得下|够.{0,6}住吗|睡得下|睡不睡得下|能住几|床位.{0,6}(够|还差|缺|几个|多少)|几[张个]床|餐位.{0,6}(够|还差|缺|几个|多少)|能坐几人/.test(t)&&!/再加|帮我放|请加/.test(t))intent='capacity';
    else if(/^(?:帮我)?(?:重做|恢复撤销)(?:一步|上一步)?[。！!]*$/.test(t))intent='redo';
    else if(/撤回|撤销|回到上一|恢复上一/.test(t))intent='undo';
    else if(/锁定清单|锁定列表|哪些.*锁|锁.{0,3}(?:哪些|什么)|查看.*锁定|看看.*锁定/.test(t))intent='locked';
    else if(/不要解锁|别解锁|别锁定|不要锁定|不解锁|不锁定/.test(t))intent='preserve';
    else if(/解锁|解除.{0,10}锁定|取消.{0,10}锁定|不再锁定/.test(t))intent='unlock';
    else if(/锁定|锁住|(?:以后|一直|始终|今后|下次|永久).{0,8}(?:不许动|不要动|保留|不改|不能动|别动|别改|不动)|(?:别动|不能动|不许动|不要动).{0,3}(?:这个|这件|它)$|(?:这个|这件|它).{0,4}(?:别动|不能动|不许动|不要动)$/.test(raw))intent='lock';
    else if(/验收|交付|导出|开工|施工清单|交底/.test(t))intent='deliver';
    else if(/(?:查|检查|核对|排查|看看).*(?:冲突|问题|遗漏|哪些|风险|漏了)|缺什么|还差什么/.test(t))intent='check';
    else if(/多少钱|多少预算|要花多少|预算是?多少|费用多少|花了?多少|预算明细|造价明细|费用明细|采购清单|预算清单|报价|估价|看.{0,3}预算|算.{0,2}预算|预算表|超了多少/.test(t))intent='estimate';
    else if(/(?:跟随|跟着|重排|同步|重定|重定位|校正|调整关联).{0,8}(?:点位|插座|电源|网口|电路)|(?:点位|插座|电路).{0,4}(?:跟随|跟着|重排|同步|重定位)/.test(t)&&!noElectric)intent='relink';
    else if(/取消吊顶/.test(t))intent='finish';
    else if(/删|移除|拿掉|去掉|不要了|取消这个|搬走|撤掉/.test(t.replace(/(?:不要|别)(移除|删掉|去掉|搬走|撤掉)/g,'')))intent='remove';
    else if(/旋转|转向|转个方向/.test(t))intent='rotate';
    else if(/(?:向|往)(左|右|上|下)|左移|右移|上移|下移/.test(t))intent='move';
    else if(/可以吗|合适吗|为什么|可不可以|能不能|怎么样|[?？]$/.test(t)&&!/(帮我|加|放|改|布置|想要)/.test(t))intent='ask';
    else if(device&&device.reserve)intent='appliance';
    else if(device&&(!intent||['layout','saver','electrical'].includes(intent)||/要|添|装|加|摆|安排|放|需要|想买/.test(t)))intent='add';
    else if(requests.length&&!devices.length&&!intent)intent='preserve';
    else if(/(加|放|添|设|装|布置|摆|换).{0,8}(插座|网口|开关|灯位|灯光|网络口)/.test(t)&&!/(套|电路|开关.*插座|插座.*开关)/.test(t))
      intent=tasks.find(i=>D.kinds[i])||intent;
    else if(!tasks.length&&(floor||wall||ceiling))intent='finish';
    else if(item&&!diningSet&&!equipmentTerms[item]&&/添|加|放|摆|换/.test(t)&&!['dualOffice','office','reading','family','electrical','outlet','light','network','switch','accessible'].includes(intent))intent='add';
    if((!raw&&limits.length)||(!intent&&total===null&&!theme&&!people))intent='itemLimit';
    if(people&&s.furniture.length&&familyClause(raw))intent='profile';
    if(target&&priceClause(raw))intent=D.budget(s).total>target?'saver':'profile';
    if(!intent&&/面积|多大|几平/.test(t))intent='ask';
    const itemControl=['lock','unlock','locked','move','rotate','remove'].includes(intent);
    if(!intent&&/硬装|软装|风格|配色|墙面颜色/.test(t))intent='style';
    if(!intent&&!theme&&/帮我设计|帮忙设计|帮我规划|设计一下|设计新房|装修一下/.test(t)&&!noElectric&&!excludeFurniture)intent='layout';
    if(!intent&&!theme&&!people&&!target&&(noElectric||noFurniture||noFinish||excludeFurniture||noDining||keepStudy))intent='preserve';
    const reuseBrief=!!s.design.brief&&!theme&&!people&&!target&&!named&&!limits.length&&
      (!intent||intent==='layout')&&/(?:参照|按照|沿用|根据|按|满足|符合).{0,9}(?:需求|要求)/.test(t)&&
      /(?:设计|试排|方案|规划|布置)/.test(t);
    if(reuseBrief)intent='layout';
    const explicit=!!(intent||theme||target||people);
    if(!intent) intent=theme?'style':people?'layout':target?(D.budget(s).total>target?'saver':'profile'):model?.intent||'ask';
    const r=(!exact.length&&matching.some(r=>r.id===focus?.id)&&focus)||named||(!global&&focus)||(!explicit&&!global&&model?.room!=='全屋'&&model?.room&&findRoom(s,model.room));
    const match=t.match(/(?:左|右|上|下)(?:边|面)?(?:移|挪|移动)?(\d+\.?\d*)(毫米|mm|厘米|公分|cm|米|m)?/i);
    const direction=t.match(/(?:向|往)?(左|右|上|下)(?:移|挪|边|面|\d|$)/)?.[1];
    const distance=match?Math.min(5000,+match[1]*(/^(米|m)$/.test(match[2])?1000:/^(厘米|公分|cm)$/.test(match[2])?10:1)):200;
    const seatCount=t.match(/([两二三四234])(?:把餐椅|人(?:的)?餐桌)/)?.[1];
    const seats=seatCount?(Number(seatCount)||'一二三四'.indexOf(seatCount)+1||2):4;
    const useDevice=!!device&&(intent==='add'||intent==='appliance');
    const deviceScope=useDevice?(r||deviceRoom(s,device.type)):null;
    return {intent,theme:intent==='finish'||itemControl?null:theme||(!explicit&&D.themes[model?.style]?model.style:null),target,people,explicit,
      picked:(!global&&(!named||r?.id===focus?.id))?picked:null,pt:(!global&&(!named||r?.id===focus?.id))?pt:null,ambiguous,room:deviceScope||r||null,global:global&&!named&&!useDevice,tasks,
      selection:selected,devices,excludedDevices:requests.filter(d=>d.skip).map(d=>d.type),device:useDevice?device:null,
      itemType:useDevice?device.type:itemControl&&literal?literal.type:furnitureTerms[item],itemName:itemControl?literal?.name:null,n,floor,wall,ceiling,text,direction,distance,protect,
      unknownRoom:!named&&aliases.some(re=>re.test(t))&&!/改成|改为|做成|变成|设计成|需要|想要/.test(t),
      limits,command,reuseBrief,seats,noDining,keepStudy,noElectric,noFurniture:noFurniture||excludeFurniture,noFinish,excludeFurniture};
  }
  // 只有明确要换图、提供自己的图时才切换入口。“从一张图到落地”仍按当前图试排。
  function drawingRequest(input,sample=false){
    const t=input.trim();
    if(/CAD|DXF|DWG|JSON|换图层|(?:不|别|取消)[^\n，,。；;]{0,6}(?:上传|导入|换|用我|发图|用自己的)/i.test(t))return null;
    const pattern=/(?:请|帮我|我想要?|我要|我准备|先|现在|可以|怎么|如何|能不能|我能|我自己){0,4}(?:(?:上传|导入|发给你|传给你|换上|换成|改用|切换到|换|重新上传)(?:一下|成|一张|张|另一张|新的?|我(?:们)?(?:家|自己)?的?|自己家?的?|实际的?){0,4}(?:户型图?|平面图|图片|底图|图)|(?:用|按|根据|基于)(?:我(?:们)?(?:家|自己)?的?|自己家?的?)(?:户型图?|平面图|底图|图)|我(?:家|这里|手上|现在)?有(?:一张|个|张|自己的)?(?:户型图|平面图)|换图|上传图片?|发图)(?:来设计|来试排|重新试排|试试|试排|开始|吗|呢|吧)?/;
    const match=t.match(pattern);
    if(!match)return null;
    const own=/我(?:家|这里|手上|现在)?有|(?:用|按|根据|基于)(?:我|自己)/.test(match[0]);
    if(own&&!sample&&!/上传|导入|发给你|换|改用|新图/.test(t))return null;
    const reset=/^(?:重新开始|从头开始|不沿用(?:之前的?|原来(?:的)?)?要求|不[要用]示例(?:需求|要求|方案)?|不带[入上](?:原来|之前)的?要求|全新的?需求)$/;
    const parts=t.replace(match[0],'').split(/[，,。；;！!？?\n]/).map(v=>v.trim()).filter(Boolean);
    return {wish:parts.filter(v=>!reset.test(v)).join('，'),reset:parts.some(v=>reset.test(v))};
  }
  // 在“导出”进入普通交付流程之前，先区分 CAD 的方向、格式和否定表达。
  function cadRequest(text){
    const t=text.normalize('NFKC').replace(/\s/g,'').toUpperCase();
    if(!/(?:CAD|DXF|DWG|会审底图|给(?:设计师|电工|施工方).{0,5}底图)/.test(t))return null;
    if(/(?:不要|不用|不想|不需要|无需|取消|别|不)(?:再|先|给我|帮我|去|急着|要){0,3}(?:导出|下载|生成|导入|上传|出图|出CAD|CAD|DXF|DWG|会审底图)|(?:CAD|DXF|DWG|底图)(?:先)?(?:别了|算了|不要了|不要|不用了)$/.test(t))return 'skip';
    if(/(?:导入|上传|读入|读取|识别|加载|打开文件|打开(?:CAD|DXF|DWG)(?:文件|图纸))/.test(t))return 'import';
    if(/DWG/.test(t))return 'dwg';
    if(/导出|下载|生成|会审底图|给我|给(?:设计师|电工|施工方).{0,5}底图|出(?:一份|一张|个|CAD|DXF)|^(?:CAD|DXF)(?:图|底图|文件)?[。!?]*$/.test(t))return 'export';
    return null;
  }
  function archiveRequest(text){
    const t=text.normalize('NFKC').replace(/\s/g,'').toUpperCase();
    return /^(?:请|帮我|我想|想|能不能|可以|让我|给我){0,3}(?:回看|重看|再看|再看看|看看|看下|看一下|重新看|比较|对比|再比较|再对比|重新对比|重新比较|打开)(?:下|一下|看|上次|刚才|当时|原来|之前|那|没选|另一|的){0,5}(?:(?:方案)?A(?:和|与|或|、|\/|对比)?B|(?:方案)?[AB]|[另两那]一?套|[另两那]一?版|两种|上次比选|比选|对比|没选的那版|一版)(?:的|方案|对比|比选|比较|布局|差别|好吗|吗|吧|呢){0,4}[。!?]*$/.test(t);
  }
  function reviewRequest(text){
    const t=text.replace(/\s+/g,'');
    if(/(?:不要|暂不|不用|不需要|别).{0,3}(?:核对|检查|回顾)/.test(t))return false;
    if(/(?:核对|检查|对照|确认|复核|回顾)(?:一下|我的|原来的|之前的|设计|生活|项目){0,3}(?:需求|要求)|需求核对/.test(t))return true;
    // “出一套满足需求的方案”需要试排，只有在询问现有结果时才打开只读核对表。
    if(/(?:帮我|请|能不能|给我|想要|希望).{0,10}(?:规划|设计|给出|出一|出两|生成|一套|两套|提供)|(?:满足|符合).{0,10}(?:需求|要求)的(?:全屋|整屋|装修)?(?:设计|方案)/.test(t))return false;
    const asking=/哪些|什么|多少|是否|有没有|还差|了没|没[有能]?满足|还没|漏了|做到哪|[吗么呢未没？?]/.test(t);
    return asking&&/(?:需求|要求).{0,8}(?:满足|实现|做到|漏了|落实|达成|还差)|(?:满足|实现|达成|符合|漏掉).{0,8}(?:需求|要求)/.test(t);
  }
  // 预览期间的追问可以引用与当前画布不同的分支。注明分支和直接采纳是两种操作。
  function followUp(text){
    const t=text.normalize('NFKC').replace(/\s/g,'').toUpperCase();
    const layout=t.match(/([AB])(?:方案|版)?的?(?:平面布置|平面|布局|布置|家具位置|摆法)/);
    const look=t.match(/([AB])(?:方案|版)?的?(风格|配色|色调|硬装|选材|面材)/);
    const idx=letter=>letter==='B'?1:0;
    if(layout&&look&&layout[1]!==look[1]&&!/[?？]|不要|不保留|不喜欢|不想|换掉|不采用/.test(t))
      return {type:'blend',layout:idx(layout[1]),look:idx(look[1]),part:look[2]};
    if(/差价|差在哪|差了?多少钱|贵在|贵了?多少|便宜了?多少|钱差|省在哪|省了多少|多花|费用差|(?:为啥|为什么|怎么|为何).{0,10}(贵|便宜|省|价格|费用|差)|(?:预算|费用|价格).{0,5}(?:区别|怎么差|差异|对比)/.test(t))
      return {type:'cost'};
    if(/你推荐|推荐哪|建议选|怎么选|如何选|哪[套个版种].{0,6}(合适|更好|办公|便宜|实用|值得)|选哪个|哪个好/.test(t))
      return {type:'advice'};
    const branch=t.match(/^(?:(?:帮我|想要|我喜欢|我更喜欢|我选|我想|优先|就在|先|以|在|按|基于|沿用|照着|选择|采用|就用|就选|选|用|切到|看看|看|方案)){0,5}([AB])(?:版|方案)?(?:的?基础上|上)?(?:[,、。:]+)?(?:然后|并且)?(.*)$/);
    if(branch&&branch[2]&&!/[AB]/.test(branch[2])&&!/^(?:或|和|还是|与|对比|跟|比|有何|有什么|为什么)/.test(branch[2]))
      return {type:'edit',index:idx(branch[1]),text:branch[2]};
    return null;
  }
  return {parse,findRoom,names,archiveRequest,familyClause,priceClause,limitParts,reviewRequest,followUp,deviceRoom,cadRequest,drawingRequest};
})();
