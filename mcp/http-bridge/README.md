# znk-mcp HTTP 桥（stdio → Streamable HTTP）

零依赖的 HTTP 前置层：把一个只支持 **stdio** 的 `znk-mcp`（`../server.cjs`）暴露成
**MCP Streamable HTTP** 端点，供 Dify / Coze 这类只接 HTTP 的客户端使用。

- 运行时只用 Node 内置模块：`http` / `crypto` / `child_process` / `readline` / `fs` / `path` / `url`。
- **不改** `server.cjs`：桥以子进程方式启动它，通过 stdin/stdout 的换行分隔 JSON-RPC 通信。
- **只监听 127.0.0.1**（默认端口 `9701`），没有 `--host` 选项；不提供 TLS / 鉴权 / 公网入口。

## 结构

```
客户端 (Dify/Coze/curl)
        │  HTTP  POST/GET/DELETE /mcp
        ▼
bridge.cjs  ── 每个 Mcp-Session-Id 一个子进程 ──►  node server.cjs  (stdio MCP)
   │                                                   │
   └─ GET /healthz                                    └─ 调 znk2_cli（只读/几何工具）
```

会话按 `Mcp-Session-Id` 复用：`initialize` 成功时由桥生成 UUID 并放在响应头；
后续请求带同一 header 就复用同一个子进程。没有 header 的非 `initialize` 请求返回 400；
未知/过期会话返回 404（客户端应重新 `initialize`）。

## 启动

```powershell
# 需要 Node >= 18；几何工具还需要内核 CLI 与许可证（路径换成你自己的）
$env:ZNK2_CLI          = 'C:\path\to\znk2_cli.exe'
$env:ZNK2_LICENSE_FILE = 'C:\path\to\your.lic'

# 在 mcp/ 目录下运行：
node http-bridge/bridge.cjs --port 9701
# 或在仓库根目录运行：
node mcp/http-bridge/bridge.cjs --port 9701
```

启动日志（stderr）示例：

```
[bridge] ... znk-mcp-http-bridge v0.1.0 listening on http://127.0.0.1:9701/mcp
[bridge] ... server=...\server.cjs maxConcurrency=4 maxBody=2097152 maxSessions=16
[bridge] ... sessionIdleMs=300000 requestTimeoutMs=180000 cors=off
```

## 端点

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/healthz` | 存活探针，返回 `{"ok":true,...}`（含 sessions / uptime） |
| `POST` | `/mcp` | 接收 JSON-RPC；按 `Accept` 回 `application/json` 或 `text/event-stream` |
| `GET` | `/mcp` | 建立 SSE 流（服务端主动消息；无消息时每 15s 发 `: ping`） |
| `DELETE` | `/mcp` | 终止会话并杀掉对应子进程，回 `204` |

`POST` 行为：

- `initialize`：桥新建会话 + 子进程，转发请求，响应带 `Mcp-Session-Id`（不得在 `initialize` 上带该 header）。
- 通知（无 `id`，如 `notifications/initialized`）：转发后回 `202 Accepted`，无 body。
- 普通请求：按 JSON-RPC `id` 关联子进程响应；客户端断开时立即杀掉该会话。
- 批处理数组：按 MCP 现行规范拒绝（`-32600`）。
- 响应类型：`Accept: application/json` → JSON；`Accept: text/event-stream`（且不接受 JSON）→ 一条 SSE `message` 事件。

CORS 默认**关闭**。跨源浏览器请求会被 403；确需跨源时用 `--cors <origin[,origin]>` 显式放行，
`Access-Control-Expose-Headers` 会暴露 `Mcp-Session-Id`。

## 配置

优先级：命令行 > 环境变量 > 默认值。

| 命令行 | 环境变量 | 默认 | 含义 |
|---|---|---|---|
| `--port` | `MCP_BRIDGE_PORT` | `9701` | 监听端口（始终 127.0.0.1） |
| `--server` | `MCP_BRIDGE_SERVER` | `../server.cjs` | stdio MCP 服务路径 |
| `--max-concurrency` | `MCP_BRIDGE_MAX_CONCURRENCY` | `4` | 同时处理的 POST /mcp 上限，超出回 429 |
| `--max-body` | `MCP_BRIDGE_MAX_BODY` | `2097152`（2 MiB） | 请求体上限，超出回 413 |
| `--session-idle-ms` | `MCP_BRIDGE_SESSION_IDLE_MS` | `300000`（5 min） | 空闲会话回收时间 |
| `--request-timeout-ms` | `MCP_BRIDGE_REQUEST_TIMEOUT_MS` | `180000` | 单请求超时；超时杀会话并回 504 |
| `--max-sessions` | `MCP_BRIDGE_MAX_SESSIONS` | `16` | 活会话上限，超出回 503 |
| `--cors` | `MCP_BRIDGE_CORS` | 关 | 逗号分隔的允许 Origin；`*` 表示全放行（不推荐） |
| `--quiet` / `--verbose` | `MCP_BRIDGE_QUIET=1` / `MCP_BRIDGE_VERBOSE=1` | — | 日志开关 |

端口：默认 `9701`；如被占用，用 `--port` 或 `MCP_BRIDGE_PORT` 换端口。

## 进程泄漏保护

- 每个会话一个子进程；`DELETE`、空闲超时、请求超时、**请求进行中客户端断开**、桥退出都会杀会话。
- Windows 上用 `taskkill /PID <pid> /T /F` 杀**进程树**，避免 `znk2_cli` 孙进程残留。
- 子进程异常退出时，挂起请求统一回 502；会话从表中移除。
- 并发上限只限制 HTTP 入口，不限制会话内的 JSON-RPC 并行（`server.cjs` 自己串行化 CLI 调用）。

> 注意：会话空闲回收依赖 `lastUsed`；持续打开的 `GET /mcp` SSE 会用心跳保活，不会空闲回收。

## 安全提示（重要）

1. **不要直接暴露公网。** 桥只有回环监听，没有 TLS、没有鉴权、没有租户隔离。
2. Coze 要求 **HTTPS 域名**；Dify 要求 HTTP transport。上线时应由反向代理（Caddy/Nginx）
   终止 TLS、加鉴权/限流/访问日志，再转发到 `127.0.0.1:9701`，而不是把桥改成 `0.0.0.0`。
3. 即使 CORS 关闭，非浏览器客户端（curl/服务端）不受 CORS 约束；安全边界是回环 + 反向代理鉴权。
4. `--cors *` 只适合本机调试；它会允许任意网页跨源访问工具，不要在生产使用。
5. 桥不记录请求正文；子进程 stderr 只在内存保留尾部 8 KiB 用于错误诊断（`--verbose` 时才打印）。
6. 几何工具会读 `ZNK2_LICENSE_FILE`；许可证路径放在服务环境变量里，不要写进客户端请求。

## curl 验收（实测命令）

```powershell
curl.exe -sS -o healthz.json -w '%{http_code}' http://127.0.0.1:9701/healthz
# 200, {"ok":true,...}

# initialize（响应头里取 Mcp-Session-Id）
curl.exe -sS -D init.headers -o init.json -w '%{http_code}' `
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' `
  --data-binary '@initialize.req.json' http://127.0.0.1:9701/mcp
# 200, serverInfo = znk-mcp 0.1.4

# tools/list / tools/call（带会话头）
curl.exe -sS -o list.json -H 'Content-Type: application/json' `
  -H "Mcp-Session-Id: $sid" --data-binary '@tools-list.req.json' http://127.0.0.1:9701/mcp
curl.exe -sS -o call.json -H 'Content-Type: application/json' `
  -H "Mcp-Session-Id: $sid" --data-binary '@tools-call.req.json' http://127.0.0.1:9701/mcp

# 收尾：DELETE 会话，再 GET /healthz 看 sessions=0
curl.exe -sS -o NUL -w '%{http_code}' -X DELETE -H "Mcp-Session-Id: $sid" http://127.0.0.1:9701/mcp
```

本机 2026-11-28 验收结果（Windows 11 / Node 24.19.0 / znk-mcp 0.1.4）：

- `/healthz` 200；`initialize` 200 且 `serverInfo=znk-mcp 0.1.4`；
- `tools/list` 200，10 个工具（含 `znk_describe`）；
- `tools/call znk_capabilities` 200，`isError=false`，内核 2.28.1 / CLI 1.0.0；
- 并发 3 个 `initialize` 全部 200，3 个不同会话；期间 3 个子进程 + 主会话共 4 个；
- 4 个会话 `DELETE` 后子进程计数回 0（`Get-Process node` 6 → 5，回到基线）；
- 空闲 10s 的会话被自动回收（sessions=0、children=0）；
- 边界：GET SSE `text/event-stream`、SSE-only POST、2.2MB 请求 413、`Origin: https://evil.example` 403。

上述结果可用本节命令复现；不依赖任何外部证据目录。

## 限制

- 未接真实 Coze / Dify 云端；公开接入还需要域名、HTTPS 证书、鉴权与备案/白名单（本任务明确不部署公网）。
- 没有 OAuth、没有多租户配额、没有持久化审计日志；并发/会话上限是固定值，不做动态限流。
- `GET /mcp` 只承载服务端主动消息；当前 `server.cjs` 不发这类消息，因此实际只有心跳。
- 桥按 MCP `2025-06-18` / `2025-03-26` 的 Streamable HTTP 形状实现，兼容性以本地实测为准。

## 文件

| 文件 | 说明 |
|---|---|
| `bridge.cjs` | 桥本体（零依赖） |
| `README.md` | 本文件 |
