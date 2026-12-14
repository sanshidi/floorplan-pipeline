'use strict';

// 可选的 Mac Vision 标注读取。仅允许本机请求，不访问远端识墙服务，不在磁盘保存图片或识别文本。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const compile = promisify(execFile);
const command = '/usr/bin/clang';
const available = () => process.platform==='darwin' && +os.release().split('.')[0]>=21 &&
  process.env.DESIGN_VISION!=='off' && fs.existsSync(command) &&
  (fs.existsSync('/Library/Developer/CommandLineTools/usr/bin/clang')||
   fs.existsSync('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang'));
let binary;
async function build(){
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'jianxu-vision-'));
  const out=path.join(dir,'labels');
  const cleanup=()=>{try{fs.rmSync(dir,{recursive:true,force:true});}catch{}};
  try{
    await compile(command,['-fobjc-arc','-framework','Vision','-framework','Foundation','-framework','CoreGraphics',
      path.join(__dirname,'annotations.m'),'-o',out],{timeout:25000});
    process.once('exit',cleanup);
    return out;
  }catch(e){cleanup();throw e;}
}

async function recognize(buffer){
  if(!available())throw new Error('Vision unavailable');
  const exe=await (binary ||= build().catch(e=>{binary=null;throw e;}));
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,[],{timeout:15000,maxBuffer:128*1024},(err,output)=>{
      if(err)return reject(err);
      try{resolve(JSON.parse(output));}catch(e){reject(e);}
    });
    child.stdin.on('error',reject);
    child.stdin.end(buffer);
  });
}
function validImage(input){
  return Buffer.isBuffer(input)&&input.length>32&&input.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&
    input.toString('ascii',12,16)==='IHDR'&&[16,20].every(i=>input.readUInt32BE(i)>0&&input.readUInt32BE(i)<=2048);
}
function mount(app,auth,raw){
  let busy=false;
  const local=require('./local')({sameOrigin:true});
  app.get('/v1/annotations',local,auth,(_req,res)=>res.json({available:available()}));
  app.post('/v1/annotations',local,auth,raw({type:'image/png',limit:'12mb'}),async(req,res)=>{
    if(!available())return res.status(503).json({error:'本机没有可用的文字识别'});
    if(busy)return res.status(429).json({error:'本机正在识别图纸'});
    if(!validImage(req.body))return res.status(400).json({error:'需要最长边 2048 像素内的 PNG 图片'});
    busy=true;
    try{res.json({labels:await recognize(req.body)});}
    catch{res.status(503).json({error:'识别未完成，请继续手动核对'});}
    finally{busy=false;}
  });
}
module.exports={mount,recognize,validImage,available};
