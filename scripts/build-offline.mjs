/* 用 node scripts/build-offline.mjs [输出文件] 打包，无第三方依赖。 */
import {readFileSync, writeFileSync, readdirSync, mkdirSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const target=resolve(process.argv[2]||resolve(root,'dist/间序-离线版.html'));
const source=file=>readFileSync(resolve(root,file),'utf8');
const data=(file,mime)=>'data:'+mime+';base64,'+readFileSync(resolve(root,file)).toString('base64');

function collect(dir,ext){
  return readdirSync(resolve(root,dir),{withFileTypes:true}).flatMap(item=>{
    const path=dir+'/'+item.name;
    return item.isDirectory()?collect(path,ext):path.endsWith(ext)?[path]:[];
  }).sort();
}
const files=Object.fromEntries(collect('./assets','.webp').map(f=>[f,data(f,'image/webp')]));
files['./demo-openings.png']=data('demo-openings.png','image/png');
const imports={'three':data('vendor/three/three.module.min.js','text/javascript'),
  'studio/scene':data('studio/scene.js','text/javascript')};
for(const path of collect('vendor/three','.js')){
  if(!path.endsWith('three.module.min.js'))imports[path.replace('vendor/three/','three/addons/')]=data(path,'text/javascript');
}
const notices=['floorplan-3d','three','lucide'].map(lib=>source('vendor/'+lib+'/LICENSE')).join('\n');
const html=source('index.html')
  .replace('<head>',()=>`<head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src data:; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline' data:; base-uri 'none'; form-action 'none'">`)
  .replace('<title>间序 · AI 家装设计</title>','<title>间序 · 离线设计工作台</title>')
  .replace('./assets/mark.svg',()=>data('assets/mark.svg','image/svg+xml'))
  .replace(/<link rel="stylesheet" href="([^"]+)">/g,(_,path)=>'<style>\n'+source(path)+'\n</style>')
  .replace(/<script type="importmap">[\s\S]*?<\/script>/,()=>`<!--\n${notices}\n-->
  <script type="application/json" id="studio-files">${JSON.stringify(files)}</script>
  <script type="importmap">${JSON.stringify({imports})}</script>`)
  .replace(/<script src="([^"]+)"><\/script>/g,(_,path)=>'<script>\n'+source(path).replace(/<\/script/gi,'<\\/script')+'\n</script>');
if(/<(?:script src=|link rel="stylesheet")/.test(html)||!html.includes('id="studio-files"'))throw new Error('离线入口打包不完整');
mkdirSync(dirname(target),{recursive:true});
writeFileSync(target,html);
console.log('已生成 '+target+' · '+Object.keys(files).length+' 个素材 · '+Object.keys(imports).length+' 个模块');
