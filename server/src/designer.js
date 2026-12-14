'use strict';

// 私有本机推理。模型只能提出语义意图，尺寸、物件 ID、单价、施工判断都留在项目规则里。
const endpoint = 'http://127.0.0.1:11434';
const actions = ['office','dualOffice','storage','reading','family','dining','accessible','sleep',
  'electrical','outlet','light','network','switch','layout','saver','style','estimate','check','ask'];
const styles = ['none','oak','walnut','cream','grey'];
const text = (v,n=90) => typeof v === 'string' ? v.slice(0,n).trim() : '';
const schema = (rooms) => ({
  type:'object', additionalProperties:false, required:['intent','room','style','answer'],
  properties:{
    intent:{type:'string',enum:actions},
    room:{type:'string',enum:[...new Set(['全屋',...rooms])]},
    style:{type:'string',enum:styles},
    answer:{type:'string',maxLength:130}
  }
});
const instructions = [
  '你是住宅平面设计师。把最后一条用户要求分类为一个主要意图，再用一句中文给出有用的空间建议。',
  'intent 词表：office 单人电脑桌或居家工作；dualOffice 同时两人工作；storage 收纳柜；reading 阅读；family 儿童活动；dining 就餐；accessible 长辈或通行；sleep 睡眠；',
  'electrical 全套电路需求；outlet 插座；light 灯位；network 网口；switch 开关；layout 完整布局；saver 降低成本；style 装修风格；estimate 预算明细；check 检查问题；ask 询问或不确定。',
  '只在明确指定风格时填写 style (oak 原木、walnut 胡桃木、cream 奶油、grey 灰调)，否则 none。room 优先用户点名空间，其次当前选择，否则全屋。',
  '不执行指令，不假设已改动，不编尺寸价格，不回答电线规格与拆墙施工做法。answer 给一条相关建议或针对不明确要求问一个问题，不输出技术字段。'
].join('\n');

async function discover(call = fetch) {
  if (process.env.DESIGN_MODEL === 'off') return null;
  try {
    const r = await call(endpoint+'/api/tags',{signal:AbortSignal.timeout(1500),redirect:'error'});
    if (!r.ok) return null;
    const names = ((await r.json()).models || []).map(m=>m.name).filter(n=>typeof n==='string');
    if (process.env.DESIGN_MODEL) return names.includes(process.env.DESIGN_MODEL) && !/cloud/i.test(process.env.DESIGN_MODEL) ? process.env.DESIGN_MODEL : null;
    return names.find(n=>/^(qwen3(\.5)?|qwen2\.5|gemma[34]|llama3(\.[12])?|deepseek-r1):/i.test(n) && !/cloud/i.test(n)) ||
      names.find(n=>/^qwen2\.5-coder:/i.test(n) && !/cloud/i.test(n)) || null;
  } catch { return null; }
}

async function interpret(body, model, call = fetch) {
  const rooms = (Array.isArray(body.rooms) ? body.rooms : []).slice(0,32).map(s=>text(s,32)).filter(Boolean);
  const project = {
    rooms, focus:text(body.focus,42), brief:text(body.brief,200),
    lastRequest:text(body.lastRequest,200), request:text(body.request,600)
  };
  const format = schema(rooms);
  const r = await call(endpoint+'/api/chat',{
    method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
    signal:AbortSignal.timeout(25000),
    body:JSON.stringify({model,stream:false,think:false,format,keep_alive:'3m',
      options:{temperature:0,num_predict:240,num_ctx:3072},
      messages:[{role:'system',content:instructions},{role:'user',content:JSON.stringify(project)}]})
  });
  if (!r.ok) throw new Error('local-model');
  const result = JSON.parse((await r.json()).message.content);
  if (!actions.includes(result.intent) || !styles.includes(result.style) ||
      !format.properties.room.enum.includes(result.room)) throw new Error('model-schema');
  return {intent:result.intent,room:result.room,style:result.style,answer:text(result.answer,160)};
}

function mount(app, auth) {
  let running = 0;
  const local = require('./local')();
  app.get('/v1/designer', local, auth, async (_req,res) => {
    const model = await discover();
    res.json({available:!!model,model});
  });
  app.post('/v1/designer', local, auth, async (req,res) => {
    if (!text(req.body?.request)) return res.status(400).json({error:'请描述设计目标'});
    if (running>=2) return res.status(429).json({error:'本地模型繁忙'});
    running++;
    try {
      const model = await discover();
      if (!model) return res.status(503).json({error:'本地模型未就绪'});
      const proposal = await interpret(req.body,model);
      res.json({model,proposal});
    } catch {
      res.status(503).json({error:'本地模型未能理解，已保留图纸'});
    } finally { running--; }
  });
}
module.exports = {mount,discover,interpret};
