/* 同一套界面用于 HTTP 项目和单文件离线包，后者只读构建时嵌入的素材。 */
const StudioFiles=(()=>{
  const script=document.getElementById('studio-files');
  const files=script?JSON.parse(script.textContent):null;
  const bundled=!!files;
  const url=path=>{
    if(!bundled)return path;
    if(!Object.hasOwn(files,path))throw new Error('离线素材缺失 · '+path);
    return files[path];
  };
  return {bundled,url};
})();
