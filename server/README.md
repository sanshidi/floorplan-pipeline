# 间序本机服务

同一地址提供工作台、结构分享、可选的识墙任务、图纸文字识别和本机语言模型。普通项目和照片默认保存在浏览器。操作示例见 [主说明](../README.md)。

## 运行

建议 Node.js 22 LTS，最低版本 18。在 `server/` 目录执行以下命令，或在 Mac 上双击根目录的 [启动间序.command](../启动间序.command)。

```bash
npm ci
npm start
```

打开 [本机工作台](http://127.0.0.1:8787/)。保持进程运行，按 Ctrl+C 停止。`GET /health` 返回 `app: "floorplan-studio"`、引擎、语义后处理开关和分享前缀。健康检查成功后仍需分别验证 Python、Vision 和模型。

### 可选能力

- **基础工作台**　在浏览器中读墙、试排、解析常用指令、计价和生成 ZIP，无需模型和 Python。
- **本机读取标注**　macOS 12+ 且已安装 Xcode 或 Command Line Tools。用户点选后，浏览器将预处理的 PNG 发到同源本机服务。首次按需用系统 clang 将 `src/annotations.m` 编译到临时目录。Vision 从标准输入读图，服务不保存图片或标注。设置 `DESIGN_VISION=off` 可关闭。
- **口语理解**　Ollama 接口固定在 `http://127.0.0.1:11434`。服务读取 `/api/tags` 并调用 `/api/chat`，不下载模型。自动寻找支持的 Qwen、Gemma、Llama 或 DeepSeek 系列，也能以 `DESIGN_MODEL` 指定本机已有的完整名称。忽略名字含 cloud 的模型，请自行确认所用模型的来源及实际运行方式。可设 `DESIGN_MODEL=off`，也可在页面设置里关闭。
- **重新识墙**　仅在服务端 CV 识墙时需要 OpenCV、NumPy 和 Pillow。在本目录执行以下命令，或指定已安装依赖的 `PYTHON` 解释器。

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

## 路由和访问范围

设置 `API_KEY` 后，下表标记“受控”的请求均需 `X-API-Key` 或 `Authorization: Bearer …`。默认不检查密钥。凭据请用运行环境传入。私有能力另外检查回环连接和 Host。浏览器发送 Origin 时，文字接口要求同源，文本模型要求本机来源。

| 方法和路径 | 范围 | 输入与结果 |
| --- | --- | --- |
| `GET /health` | 公开 | 服务状态 |
| `GET /v1/annotations` | 受控、本机同源 | `{ available }` |
| `POST /v1/annotations` | 受控、本机同源 | `image/png`，最长边 2048 px，最多 12 MB。返回 `{ labels: [{ text, score, x, y }] }`，以左上角为原点，文字中心坐标在 0 至 1 之间 |
| `GET /v1/designer` | 受控、本机 | `{ available, model }` |
| `POST /v1/designer` | 受控、本机 | JSON 包括 `request`、`rooms` 和可选 `focus`、`brief`、`lastRequest`。返回 `{ model, proposal: { intent, room, style, answer } }`。工作台校验意图并计算几何和价格 |
| `POST /v1/vectorize` | 受控 | multipart `file`，可选正数 `scaleMmPerPx` 或 `areaM2`。最大 12 MB，返回 202 和 `{ jobId }` |
| `GET /v1/jobs/:id` | 受控 | `queued`、`running`、`succeeded` 或 `failed`，附进度、`result` 或 `error`。仅驻留内存，重启后失效 |
| `POST /v1/projects` | 受控 | JSON 必填 `geometry`，可传 `title` 和 `id`。提供现有 ID 会覆盖，返回 201 和 `{ id, shareUrl, updatedAt }` |
| `PUT /v1/projects/:id`、`PATCH /v1/projects/:id` | 受控 | PUT 写入指定 ID，PATCH 更新已存在的数据 |
| `GET /v1/projects/:id`、`GET /v1/projects/:id/meta` | 持链接公开 | 内容或元数据，配置 API_KEY 后仍可读 |

私有能力返回 403 时检查页面和服务地址。429 表示忙，503 表示能力未就绪或处理失败。仍可手工标定和使用明确设计指令。单文件独立版不显示服务入口。

### 识墙与比例

```bash
curl --silent --show-error http://127.0.0.1:8787/health
curl --silent --show-error -F file=@../test-floorplan.png -F scaleMmPerPx=9.47867 http://127.0.0.1:8787/v1/vectorize
```

用返回的 `jobId` 读取任务。`result.walls` 通常是 `[x0,y0,x1,y1,kind,thick]` 毫米中心线。优先使用显式比例，其次按面积和图幅估计，两者都缺时暂按长边 12 m。实际长度仍要核对，算法不能鉴定承重性质。

默认 `cv-hough-v1` 在系统临时目录写入图片，Python 处理结束后尝试删除。可选 `semantic-post-v1` 补充房间环和门洞候选。`ENGINE=external` 会将上传内容转发至配置的第三方服务，使用前请确认授权、隐私和成本。外部失败时尝试 CV。CV 失败可能返回 `stub-heuristic-v1` 测试外框。请检查 `result.meta.engine` 和 `result.meta.fallback`。工作台拒绝用测试外框覆盖实际图纸。

### 存储与配置

- 只公开白名单文件以及 `studio/`、`assets/`、`vendor/`。请勿直接公开仓库根目录。
- 「分享户型结构」只提交结构与通用标题。兼容 API 仍接受 `thumbnailDataUrl`、`meta`，直接调用方需主动移除敏感内容。数据落在 `server/data/projects/{id}.json`，可通过 `share.html?id=…` 或旧入口 `editor.html#/share/…` 阅读。
- 默认绑定回环，通用 CORS 允许跨源，默认无 API 密钥。请勿直接暴露到公网。团队部署需另行设计身份认证、分享撤销、TLS、数据清理与访问控制。
- 识墙和结构客户端的服务地址按 `window.FP_API`、`?api=`、`localStorage.FP_API`、`http://127.0.0.1:8787` 的顺序选择。临时跨源地址不继承原来源的密钥。

| 环境变量 | 默认 | 用途 |
| --- | --- | --- |
| `HOST`、`PORT` | `127.0.0.1`、`8787` | 通过 npm 启动时的地址、端口。Mac 脚本固定使用默认值 |
| `PUBLIC_BASE` | `http://127.0.0.1:${PORT}` | 分享链接前缀 |
| `PROJECTS_DIR` | `server/data/projects` | 存档目录 |
| `API_KEY`、`CORS_ORIGIN` | 空、`*` | API 密钥及逗号分隔的允许来源 |
| `DESIGN_MODEL`、`DESIGN_VISION` | 自动发现 | 两项均可分别设为 `off` |
| `ENGINE`、`SEMANTIC_POST` | `cv`、启用 | 引擎可为 `cv`、`stub`、`external`。后处理可设 `0`、`false`、`off` 关闭 |
| `PYTHON`、`PYTHON3`、`CV_TIMEOUT_MS` | 见说明、45000 ms | 依次尝试 PYTHON、本目录虚拟环境、PYTHON3、python3 |
| `EXTERNAL_VECTORIZE_URL`、`EXTERNAL_FORMAT` | 空、`auto` | 外部地址，格式兼容 `native`、`xmarva`、`rasterscan` |
| `EXTERNAL_API_KEY`、`EXTERNAL_TIMEOUT_MS` | 空、25000 ms | 外部凭据与超时 |

## 回归验证

在本目录执行 `npm test`，覆盖引擎响应归一化与工作台业务脚本，无需联网。启动服务后单独测试浏览器、真实识图结果、模型和导入导出。可以用 [交付包核验工具](../scripts/verify-delivery.py) 检查下载结果。
