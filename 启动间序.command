#!/bin/zsh
# 在 Finder 或终端打开。本脚本只启动回环地址，首次缺失依赖时按锁文件安装。
set -eu
cd "${0:A:h}/server"
export HOST=127.0.0.1 PORT=8787
url="http://$HOST:$PORT"
studio_ready(){
  curl --noproxy '*' -fsS --max-time 2 "$url/health" 2>/dev/null | grep -q '"app":"floorplan-studio"'
}
open_studio(){
  print "间序已就绪  $url/"
  if [[ "${NO_OPEN:-0}" != 1 ]]; then open "$url/"; fi
}
if studio_ready; then
  open_studio
  exit 0
fi
if curl --noproxy '*' -s --max-time 2 "$url/" >/dev/null; then
  print -u2 "8787 端口已有其他服务。请先核实占用情况，未停止任何程序。"
  exit 1
fi
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
node_supported(){
  command -v node >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0])>=18?0:1)'
}
if ! node_supported; then
  for bin in "${NVM_DIR:-$HOME/.nvm}"/versions/node/*/bin(NOn); do
    export PATH="$bin:$PATH"
    if node_supported; then break; fi
  done
fi
if ! node_supported; then
  print -u2 "请先安装 Node.js 18 或更高版本，建议使用 22 LTS。"
  exit 1
fi
if ! node -e "for(const name of Object.keys(require('./package.json').dependencies))require.resolve(name)" 2>/dev/null; then
  print '正在按 package-lock.json 安装本机服务所需依赖…'
  npm ci --no-audit --no-fund
fi
print "正在启动间序。保持本窗口打开，按 Ctrl+C 停止。"
node src/index.js &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM HUP
for i in {1..80}; do
  if ! kill -0 "$pid" 2>/dev/null; then wait "$pid"; exit 1; fi
  if studio_ready; then
    open_studio
    wait "$pid"
    exit $?
  fi
  sleep 0.15
done
print -u2 "本机服务未在预期时间内启动，请检查上方日志。"
exit 1
