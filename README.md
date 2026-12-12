<p align="center">
  <img src="icon.svg" width="88" alt="hammer icon">
</p>

<h1 align="center">小锤子 · hammer-for-deepseek</h1>

<p align="center">
  输入框下面的一把小锤子：不开心就敲一下，DeepSeek 会知道。<br>
  <sub>A little hammer under the composer — every whack reaches the running session.</sub>
</p>

> [!IMPORTANT]
> **非官方项目**：本项目由社区维护，与 DeepSeek / DeepSeek Harness 官方无关，也未获其背书或支持。
>
> **Unofficial project**: community-maintained, not affiliated with, endorsed by, or supported by DeepSeek or the DeepSeek Harness team.

---

输入框下方（`conversation.composer.dock`）多出一个小锤子。不开心的时候敲它：

- 页面抖约 0.3 秒，锤子自己挥一下、冒一声「咚!」，计数加一；
- **第一下立刻**送进当前会话，模型那边马上有反应；
- 冷却期（1.8 秒）内的追加敲击合并成一批（`hits` = 这一批几下），不刷屏；
- 那声「咚」不固定：单下有「咚! 铛! 哐! 嘭!」，连击有「连击! 噼啪! 哐当!」；
- 累计 **20 / 50 / 100** 下时锤子会战损：先裂一道缝 → 再缠胶带、断成半截柄 → 最后只剩锤头。计数写在 `localStorage`（`dsh-hmr.total`），刷新页面不归零。

没有浏览器也不耽误：`/hammer` 命令直接在输入框里敲。

> 这是给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）写的 Web 小部件插件，同时带一个 Host 半身。开发环境验证于 DSH `0.2.2-rc.5`。

---

## 安装

插件通过 DSH 的 `plugin_manager` 安装。先把仓库放到本地任意目录，再把**绝对路径**交给它（下面用 `~/path/to/...` 占位，换成你自己机器上的真实路径；Windows 就是 `%USERPROFILE%\hammer-for-deepseek` 这种绝对路径）：

```text
plugin_manager  install_bundle  { "target": "link:~/path/to/hammer-for-deepseek" }
```

装好后：

- 插件管理器里会出现「小锤子 / Hammer」；
- 页面需要 **刷新一次**（F5，必要时 Ctrl+F5）才会画出小锤子；
- Client 半即时加载，Host 半在插件启用时加载。

卸载：

```text
plugin_manager  remove_bundle  { "target": "hammer-for-deepseek" }
```

## 使用

| 操作 | 结果 |
| --- | --- |
| 点小锤子 | 敲 1 下，立刻送进当前会话 |
| 连点 | 冷却期内的敲击合并成一批，只发一条 |
| `/hammer` | 敲 1 下（不需要浏览器半身） |
| `/hammer 3` | 敲 3 下（上限 20） |
| `/hammer diag` | 打印诊断：版本、Agent 能力、路由数、最近的错误 |

送达后那一轮对话里会多一条形如下面这样的**用户消息**，模型据此回一句话：

```text
🔨 咚！用户刚刚用小锤子敲了你 1 下（这次会话累计 3 下）。

（这是「小锤子」插件代用户发出的敲击。他/她此刻不满意——用一句话回应这次敲击，
然后说明你接下来会怎么改；不要把它当成一个新任务。）
```

## 两种送达方式

改 `cordis.patch.yml` 里那一行的 `config.mode`：

- `nudge`（默认）：以**用户消息**进入会话并唤醒模型，DeepSeek 会回一句话；
- `quiet`：只注入上下文，模型在下一步里看到，不额外回一轮。

`followup` 被拒时（例如模型正在回答）会自动退化为 `inject`，只记进上下文，不会报「没敲到」。

## 两个半身

- **Host 半**（`host.js`）在 Node 里跑，通过 `connection.fetch.register` 注册 HTTP 路由；把敲击构造成一条完整的 user 消息（`id` + `role` + `content` + `source` 缺一不可），再用 `followup` 唤醒模型。另外注册 `/hammer` 命令，并在每次事件后重写 `host-state.json` 心跳。
- **Client 半**（`client.js`）在页面里跑，通过 `connection.rpc.call('/api', …)` 调主机，失败时退化为同源 `fetch` POST。

两条通道：`x-hammer`（送达）与 `x-hammer-probe`（诊断，返回主机看到的版本、路由数和 Agent 能力）。

**只接受本机回环来源**（`localhost` / `127.0.0.0/8` / `[::1]`），且只收 `POST` + `application/json`。插件不发任何外部网络请求。

## 排查

插件出问题时先看 `host-state.json`，它比界面诚实：

```json
{
  "v": "1.0.0",
  "routeCount": 2,
  "brokenRoutes": [],
  "problems": [],
  "requests": 7,
  "probes": 5,
  "lastRequest":  { "sessionId": "session-…", "hits": 1 },
  "lastOutcome":  { "ok": true, "delivered": "nudge", "total": 2 }
}
```

- `lastOutcome.ok === false` → 错误原因就在同一条里（`hammer/no-agent`、`followup:…` 等）；
- `requests` 不涨 → 请求根本没到主机：页面跑的是旧 bundle，刷新一次，或检查端口/来源；
- `problems` 里出现 `hammer/not-local` → 页面的 Host/Origin 不是本机回环，被拦了。

## 已知坑（都是踩过的）

- **改包名要三处一起改**：`package.json` 的 `name`、`cordis.patch.yml` 的 `name`、`client.js` 里 `window.__ModuleLoader__.load({ id })`。漏一处，管理器会去找一个不存在的包，整个插件从页面上消失。
- **Node 按 URL 缓存 ESM**：原地改已加载的 Host 文件不会生效。换新包名（或新文件名 + 新 `exports`）重装才有效。
- **Client 半改完要刷新页面**（F5，必要时 Ctrl+F5）才会加载新代码；Host 半不受影响。
- `host-state.json` 是运行期状态，**别提交**（`.gitignore` 已经挡住）。

## 文件

| 文件 | 作用 |
| --- | --- |
| `host.js` | Host 半：注册 `/api/*` 通道与 `/hammer` 命令，把敲击交给当前 Session 的 Agent，写心跳 |
| `client.js` | Client 半：锤子按钮、抖动/挥锤/火花动画、发送与冷却、状态提示 |
| `cordis.patch.yml` | 插入 `hammer-for-deepseek` 这一行（id 与包名必须一致） |
| `locale/{zh,en}.json` | 插件管理页里的标题与说明 |
| `icon.svg` | 插件图标（锤子，自绘） |

## English

**hammer-for-deepseek** puts a tiny hammer under the DSH composer. Click it when you are unhappy with the answer: the page quakes, the hammer swings, and the whack is delivered into the running session as a user message, so the model knows it is being whacked and answers it. Hits within 1.8 s merge into one batch, the hammer accumulates damage at 20 / 50 / 100 hits, and `/hammer [n|diag]` does the same from the keyboard.

Install by pointing DSH's `plugin_manager` at this folder (replace the `~/path/to/...` placeholder with the absolute path on your machine; on Windows that is something like `%USERPROFILE%\hammer-for-deepseek`):

```text
plugin_manager install_bundle { "target": "link:~/path/to/hammer-for-deepseek" }
```

The Host half only accepts loopback origins, only `POST` + `application/json`, and makes no outbound network calls. `host-state.json` is runtime diagnostics, not source.

## Keywords

`deepseek` · `deepseek-harness` · `dsh` · `dsh-plugin` · `cordis` · `web-widget` · `javascript` · `chat-ui` · `小锤子` · `hammer`

## License

[MIT](LICENSE)
