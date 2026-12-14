'use strict';

// 私有能力同时校验连接来源和 Host。本机独立静态站可以调用文本模型，图片只接受同源工作台。
function localOnly({sameOrigin=false}={}){
  const host=/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
  const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
  return (req,res,next)=>{
    const origin=req.get('origin');
    const validOrigin=!origin||(sameOrigin?origin===req.protocol+'://'+req.get('host'):
      /^https?:\/\//i.test(origin)&&host.test(origin.replace(/^https?:\/\//i,'')));
    res.set('Cache-Control','no-store');
    if(!loopback.has(req.socket.remoteAddress)||!host.test(req.get('host')||'')||!validOrigin)
      return res.status(403).json({error:sameOrigin?'仅限本机同源工作台':'仅限本机工作台'});
    next();
  };
}
module.exports=localOnly;
