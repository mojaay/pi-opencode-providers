# pi-opencode-providers

[English](README.md) | 简体中文

pi 的 OpenCode 双 provider 扩展：**OpenCode Zen** 与 **OpenCode Go**，注册在 pi 自有的
provider id `opencode` 与 `opencode-go` 下。

- 登录走 console 设备码流程。一次批准覆盖两个 provider，访问令牌自动续期，会话中途无需重新登录。
- 模型目录取自 OpenCode 客户端读的那份，即 `https://models.opencode.ai/experimental/v2.0/api.json`，
  它给出基础模型、每个模型的协议与端点、上下限与价格。console 的 V2 配置（`/console/api/v2/config`）
  只覆盖工作区的改动，例如停用的模型以及路由与元数据的替换。覆盖层没有提到的模型仍留在列表里。
  仓库内不内置任何模型清单。`OPENCODE_MODELS_URL` 可以把目录指向镜像，镜像没有 v2 路径时先收到 404，
  随后读 v1 的 `/api.json` 并做转换，与 OpenCode 客户端的处理一致。
- `chat` 条目发布为 pi 的对话模型。`decision` 条目即 Jev 模型，发布为 pi 的分类模型，只能通过
  `classify()` 调用。`image` 条目不发布，因为需要本扩展没有路由的图像端点。
- 推理标记与思考档位取自同一份目录响应，即 `capabilities.reasoning` 及其 `effort` 取值。
- 扩展注册的是 pi 自有的 id，因此内置的同名定义被替换，而不是并存一份。

## 环境要求

- pi 1.3.0 或更新版本，依赖的 peer 包是 `@earendil-works/pi-ai` 与 `@earendil-works/pi-coding-agent`。
- 一个可访问 Zen 或 Go 的 OpenCode 账号，两者都有亦可。

## 安装

```bash
pi install /path/to/pi-opencode-providers
```

随后运行 `/login`，选 **Sign in with an account**，再选 provider，在浏览器里批准设备码并选择工作区。
要用的每个 provider 各自登录一次，各自保留自己的凭据，登出其中一个不影响另一个。同一会话里第二次登录会
复用刚取得的 token，因此不需要第二次批准。登录列表里没有 API key 输入项，两个 provider 都不要填密钥。

## 命令

```
/opencode [status]      登录来源、工作区与模型数量
/opencode usage [range]  Go 额度、逐模型用量与目录差异，range 取 24h、7d 或 30d
/opencode switch-org     切换工作区，仅本次会话有效，要保留须重新登录
/opencode refresh        立即重新拉取 console 目录
```

## 设置

默认输出英文。在 pi 的设置文件顶层加一个 `language` 键即可切换：

```json
{ "language": "zh-Hans" }
```

| 取值 | 结果 |
| --- | --- |
| `zh`、`zh-Hans`、`zh-CN`、`zh-SG` | 简体中文 |
| `zh-Hant`、`zh-TW`、`zh-HK`、`zh-MO` | 英文，未提供繁体文案 |
| `en`、缺失、其它任意值 | 英文 |

这个键在每次执行命令时读取，改动后不必重启 pi 即对命令输出生效。只有本扩展读它，pi 自身没有语言
设置层。文案由 i18next 渲染，单复数形式也由它给出，例如 `1 request` 与 `2 requests`。文案表位于
`src/i18n.ts`。

## 目录结构

| 路径 | 职责 |
|---|---|
| `index.ts` | pi 入口模块，重新导出 `src/extension.ts`，使启动摘要把包名报出来 |
| `src/console.ts` | console 客户端，负责设备码流程、续期授权、工作区列表与 V2 配置 |
| `src/catalog.ts` | OpenCode 目录与 V2 覆盖合成 pi 对话与分类模型，含路由、价格、上下限与可用性 |
| `src/catalog-source.ts` | OpenCode 目录拉取、能力标记与思考档位映射 |
| `src/request.ts` | 逐 provider 包装请求，Go 加会话头，Zen 加身份头 |
| `src/token.ts` | 记住最近一次 console 凭据，使第二个 provider 登录无需二次批准 |
| `src/monitor.ts` | Go 额度、用量与目录差异接口，含缓存与格式化 |
| `src/snapshot.ts` | 落盘的 Go 目录快照与一次性差异通知 |
| `src/i18n.ts` | 经 i18next 提供中英文案，语言由设置解析 |
| `src/extension.ts` | provider 注册、目录刷新与命令 |

## 致谢

本扩展的思路与实现方式来自另一个 pi 扩展。感谢 `opencode-zen-oauth`，本扩展的登录方式沿用它所建立的
console 设备码流程。

## 许可

MIT
