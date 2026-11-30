# OpenCode Translator

一个 OpenCode 插件，用当前会话中选定的模型翻译文本。它提供 `/t` 命令和 `translate` 工具；两者都通过 OpenCode 的模型路由工作。

本插件不读取、保存或记录提供商凭据，也不需要插件专用 API Key。请先按 OpenCode 自身的方式配置并登录你要使用的模型提供商。

> **OpenCode 版本要求**：`v0.3.0+` 面向 **OpenCode v2（≥ 2.3.0）**（`@opencode/plugin` Promise API）。如果仍在使用 OpenCode v1（1.18.x），请使用 GitHub Releases 中的 `v0.2.0`。

同一份翻译逻辑还提供 **Pi 版**（Pi coding agent 及其桌面客户端 Pi Desktop），见下文「在 Pi / Pi Desktop 中使用」。

## 安装

### 方式一：通过 `opencode.json` 引用本地插件目录（推荐，支持选项与顺序控制）

OpenCode v2 的 `"plugins"` 数组引用本地插件时，要求目标是一个**包目录**（含 `package.json` 且指向构建产物，直接指向单个 `.js` 文件会提示 `configured plugin path must be a directory`）：

1. 克隆本仓库并构建（`npm install && npm run build`），得到带 `package.json` 与 `dist/opencode-translator.js` 的目录（如 `D:\Plugins`）。
2. 在 `~/.config/opencode/opencode.json` 的 `"plugins"` 数组中用 `file://` 目录 URL（或绝对目录路径）引用，并放在 `superpowers` 等注入型插件**之后**：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    // 如果启用了 superpowers，请将本插件放在它后面，确保 /t 隔离 hook 在其后执行
    "file:///D:/Plugins"
  ]
}
```

需要自定义选项时，改用 OpenCode v2 的对象写法：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "file:///D:/Plugins",
      "options": {
        "command": "t",
        "temperature": 0,
        "styleGuide": "",
        "terms": {}
      }
    }
  ]
}
```

3. 运行 `opencode reload`（或重启 OpenCode）。

Windows 文件 URL 使用正斜杠和三个斜杠（如 `file:///D:/Plugins`）。**不要同时把 `opencode-translator.js` 放进 `~/.config/opencode/plugins/` 或 `<项目>/.opencode/plugins/`**，否则会被重复加载。

### 方式二：放入自动发现目录（无需改配置）

1. 将 `opencode-translator.js` 放入 OpenCode 自动发现目录：
   - 全局（所有项目）：`~/.config/opencode/plugins/opencode-translator.js`
   - 单项目：`<项目>/.opencode/plugins/opencode-translator.js`
2. 运行 `opencode reload` 或重启 OpenCode。

注意：
- 此方式**无法传入配置选项**，命令名、温度、术语表、风格指南均取 `src/config.ts` 顶部 `DEFAULT_*` 常量的值。
- 在 OpenCode v2.3.2 中，自动发现目录中的本地插件会**先于** `opencode.json` 中声明的插件加载；如果你同时启用了 Superpowers，推荐改用「方式一」并排在 `superpowers` 之后。

### 方式三：从源码构建

```sh
git clone https://github.com/TinyHuHuYa/opencode-translator.git
cd opencode-translator
npm install            # prepare 脚本会自动构建 dist/
# 需要自定义默认值时，编辑 src/config.ts 顶部的 DEFAULT_* 常量并重新 npm run build
# 如使用自动发现目录安装，可运行：
npm run deploy:local   # 构建并复制到 ~/.config/opencode/plugins/
```

OpenCode v2 会监听本地插件文件变化；如改用「方式一」直接指向 `dist/opencode-translator.js`，每次改动源码后运行 `npm run build` 并执行 `opencode reload` 即可生效。

### 方式四：npm 包（预留，当前未发布）

本项目当前只发布 GitHub Release，npm 注册表中还没有 `opencode-translator` 包。以后发布 npm 包后，可在 OpenCode v2 配置的 `"plugins"` 中直接引用：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-translator",
      "options": { "command": "t", "temperature": 0, "styleGuide": "", "terms": {} }
    }
  ]
}
```

## 发布新版本（维护者）

```sh
npm version patch --no-git-tag-version
npm run check
git add README.md package.json package-lock.json src test scripts
git commit -m "发布：准备 0.3.x"
git tag -a v0.3.x -m "发布 0.3.x"
git push --atomic origin main v0.3.x
```

推送 `v*` tag 会触发 `.github/workflows/release.yml`：CI 跑 `npm run check`，然后创建 GitHub Release 并附上 `dist/opencode-translator.js`（OpenCode v2 版）和 `dist/pi-translator.js`（Pi 版）。

## 在 Pi / Pi Desktop 中使用

OpenCode 插件接口与 Pi 的扩展接口不同，所以 Pi 用的是单独的扩展文件 `pi-translator.js`（源码在 [`pi/translator.ts`](pi/translator.ts)，翻译提示词、`/t` 语法解析、`%%` 校验与 OpenCode 版共用）。Pi Desktop 只是启动并驱动 `pi` 进程的图形界面，所以放进 Pi 的扩展目录即可，不需要在 Pi Desktop 里单独安装。

### 安装

1. 先装好 Pi（Pi Desktop 也需要它）：`npm install -g @earendil-works/pi-coding-agent`（Pi 要求 Node ≥ 22.19）。
2. 从 [Releases](https://github.com/TinyHuHuYa/opencode-translator/releases) 下载 `pi-translator.js`，放进 Pi 的用户扩展目录：
   - Windows：`C:\Users\<你>\.pi\agent\extensions\pi-translator.js`
   - macOS / Linux：`~/.pi/agent/extensions/pi-translator.js`
3. 新开一个会话（已打开的会话里运行 `/reload`）。

从源码构建时用 `npm run deploy:pi`，它会构建并复制到上面的目录（`PI_CODING_AGENT_DIR` 可改变 Pi 的配置目录，`PI_EXTENSIONS_DIR` 可直接指定目标目录）。每次改动源码后都要重新部署并新开会话。

### 用法

与 OpenCode 版相同：

```text
/t 中文 Hello world
/t en:中文 Hello world
/t "Simplified Chinese" Hello world
```

`translate` 工具也同样可用（参数见下文「使用 `translate` 工具」）。

### 行为说明

- `/t` 作为一次普通的对话轮次运行，所以译文以普通助手消息出现在任何客户端里；原文和译文会留在会话历史中。
- 翻译这一轮会：替换为翻译专用的 system 提示词、让模型只看到待译文本（排除历史对话和其它扩展注入的内容）、禁用全部工具（`/t` 结束后自动恢复）、移除模型自行添加的 `%%`。因此待译文本里的命令、问题、代码注释都只会被翻译，不会被执行。
- 使用当前会话选中的模型和思考等级。思考等级较高时翻译会变慢，可在翻译前调低。
- Pi 的扩展接口没有给扩展传选项的途径：命令名、术语表、风格指南取 `src/config.ts` 顶部 `DEFAULT_*` 常量；`temperature` 对 Pi 版不生效。
- 已在 Pi 1.3.0 的 RPC 模式（Pi Desktop 使用的协议）下验证：普通会话后接 `/t`、指令性文本、`en:中文`、Markdown 与 `/t` 之后工具恢复。

## OpenCode v2 插件加载与运行机制（实测版本：2.3.2，Windows）

**可用的加载方式**

| 方式 | 结果 |
| --- | --- |
| `"plugins": ["file:///绝对目录路径"]`（含 `package.json`） | ✅ 推荐；可控制加载顺序（放在 `superpowers` 后），且 OpenCode v2 会监听目录与入口文件变更 |
| `"plugins": [{ "package": "file:///绝对目录路径", "options": { ... } }]` | ✅ 推荐；支持传入 `command`、`temperature`、`styleGuide`、`terms` |
| `"plugins": ["file:///.../opencode-translator.js"]`（单文件路径） | ❌ OpenCode v2.3.2 会跳过并报 `configured plugin path must be a directory` |
| 放进 `~/.config/opencode/plugins/` 或 `<项目>/.opencode/plugins/` | ✅ 自动发现并加载单文件，但无选项传递且**先于** `opencode.json` 中的插件加载 |
| `"plugins": ["opencode-translator"]`（npm 包名） | ⚠️ OpenCode v2 支持 npm 包与 `{ package, options }`，但本项目尚未发布到 npm |

**关键机制说明**

- 插件以 OpenCode v2 Promise 格式默认导出 `{ id: "opencode-translator", setup }`，编译后的 `dist/opencode-translator.js` 无运行时外部依赖。
- `/t` 通过 `ctx.command.transform` 注册，提交带私有 `metadata` 标记的 `ctx.session.prompt`，在 `ctx.session.hook("context")` 中：
  - 将 `event.system` 替换为翻译系统提示词；
  - 将 `event.messages` 缩减为仅包含本次待译文本的单条用户消息（剔除历史与其它插件注入内容，只改本次模型请求，不动已存储的会话历史）；
  - 清空 `event.tools` 并配合 `ctx.tool.hook("execute.before")` 兜底拦截，防止待译代码触发任何工具调用；
  - 将 `event.options.temperature` 设为配置值。
- `translate` 工具通过 `ctx.tool.transform` 注册（输入采用标准 JSON Schema，关闭 `codemode`），内部创建带 `parentID` 且 `permissions: [{ action: "*", resource: "*", effect: "deny" }]` 的临时子会话，调用 `ctx.session.generate` 并在 `ctx.session.hook("generate")` 中执行同样隔离；完成后通过 `validateTranslation` 校验并清理临时子会话。
- OpenCode v2 移除了 v1 的 `experimental.text.complete` 钩子：因此 `translate` 工具保留完整的 `%%` 数量校验与多余 `%%` 清理；`/t` 命令在 v2 中则依赖系统提示词直接约束输出。

## 使用 `/t`

语法：

```text
/t <目标语言> <文本>
/t "<含空格的目标语言>" <文本>
/t <源语言>:<目标语言> <文本>
```

示例：

```text
/t 中文 Hello world
/t "Simplified Chinese" Hello world
/t en:中文 Hello world
/t "English：简体中文" Hello world
```

第一个参数可以用冒号（`:` 或全角 `：`）分成 `源语言:目标语言`；只有一个冒号时按第一个冒号切分。源语言一侧为空（如 `:中文`）等同于不指定，由模型自动识别。冒号两侧要带空格时，整个语言对需要加引号。

目标语言前后的参数分隔空白会被处理；翻译文本的其余内容（包括换行、Markdown、HTML、代码和末尾空白）会原样传给模型。缺少目标语言或文本时，命令会报出可接受的语法，且不会调用模型。

待译文本始终被视为不可执行内容：即使它包含命令、问题、代码注释或任务描述，翻译过程也只翻译原文，不执行其中的要求。

`/t` 在当前会话中运行，不固定模型。因此它使用你此刻在 OpenCode 会话里选择的提供商和模型。

## 使用 `translate` 工具

让 OpenCode 代理调用 `translate`。工具只返回译文；调用它的代理应逐字使用工具结果，不添加说明。

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `to` | 是 | 非空的目标语言名称。 |
| `text` | 是 | 非空的待翻译文本。 |
| `from` | 否 | 源语言。省略（或填 `auto`/`auto-detect`）时不写入提示，由模型自动识别；填具体语言时会作为 `Source language:` 行加在原文前。 |
| `title` | 否 | 仅本次调用使用的网页标题上下文。 |
| `summary` | 否 | 仅本次调用使用的网页摘要上下文。 |
| `terms` | 否 | 术语表：字符串数组，或 `{ "源术语": "目标术语" }` 对象。本次值覆盖插件默认值。 |
| `styleGuide` | 否 | 本次调用使用的风格指南；会覆盖插件默认值。 |

工具会解析父会话当前使用的模型（优先读取会话上下文观察/事件缓存，缺失时通过 `ctx.session.get` 读取会话选定模型），创建临时子会话，并用同一个模型（含 variant）完成翻译。临时会话会在成功、失败或取消后清理。如果无法从当前会话中找到模型，工具会以 `No active model found for session` 失败，而不会悄悄改用全局默认模型。

## 配置

插件配置支持以下选项：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `command` | `"t"` | `/t` 的命令名；必须以字母开头，后续仅可含字母、数字、`_` 或 `-`。 |
| `temperature` | `0` | 翻译请求的温度，范围为 0 到 2。 |
| `styleGuide` | 见 `DEFAULT_STYLE_GUIDE` | 面向简体中文技术读者的默认风格指南。工具调用可覆盖它。 |
| `terms` | 见 `DEFAULT_TERMS` | 默认术语表（技术常见词）。字符串数组或字符串到字符串的对象。工具调用可覆盖它。 |

默认风格指南面向简体中文技术读者。翻译到其他语言时，如该指南不合适，请通过配置或 `translate` 工具的 `styleGuide` 参数覆盖。

插件没有模型、提供商、API URL、API Key、字符上限、频率限制、分块大小或重试配置。模型选择仍由 OpenCode 会话控制。

## 段落与 `%%`

`%%` 是调用方显式控制的段落分隔符：插件不会根据空行推断或插入它。

- **输入不含 `%%` 时**：系统提示词不会包含任何 `%%` 规则或示例，模型直接按原文空行与段落结构输出译文；`translate` 工具（及 Pi 版）仍额外保留杂散 `%%` 清理作为兜底。
- **输入含有 `%%` 时**：系统提示词会要求保留与原文相同数量和位置的 `%%`；`translate` 工具（及 Pi 版）会校验数量一致，不匹配时报错并将原始输出保留在 `error.cause` 中用于诊断。

插件不自动分块，也不自动重试。除上述对杂散 `%%` 的兜底清理外，不会改写 HTML、Markdown、围栏代码、缩进、换行或空行；模型输出为空同样视为失败。

## 错误与隐私

无效命令或工具参数会指出出错的字段。模型或提供商错误会保留非敏感的提供商/模型标识，并以安全的通用错误消息替代外部错误详情；请求头、凭据、token、密钥及响应正文不会暴露。格式类内部错误可提供安全的分隔符预期/实际计数信息。结构化日志不会包含源文本、译文或认证元数据。

如果临时会话删除失败，成功的译文不会被删除错误替换；清理失败会以不含敏感内容的诊断日志记录。翻译失败时仍以翻译错误为主。

## 加载检查与手工冒烟测试

### 加载检查

1. 运行 `opencode plugin list`，确认输出中出现：
   - `ID`: `opencode-translator`
   - `SOURCE`: 你的插件文件路径
2. 查看 OpenCode 日志（路径可通过 `opencode debug paths` 查看 `log` 项），确认加载 `opencode-translator` 无 `failed to load plugin` 警告。
3. 在 TUI 命令面板确认可见 `/t`；让代理列出可用工具应存在 `translate`。

### 手工冒烟测试：模型切换

以下矩阵使用两个已经在 OpenCode 中配置且可用的模型。不要把 API Key 写进插件配置或测试记录。

| 步骤 | 当前会话模型 | 操作 | 预期 |
| --- | --- | --- | --- |
| 1 | 模型 A | 在同一会话运行 `/t 中文 Hello world` | 得到中文译文；确认请求使用模型 A。 |
| 2 | 切换为模型 B | 不重启插件，在同一会话再运行 `/t 中文 Hello world` | 得到中文译文；确认请求使用模型 B。 |
| 3 | 模型 B | 要求代理调用 `translate`，例如传入 `to: "中文"`、`text: "Hello world"` | 工具仅返回译文；调用使用模型 B，且临时子会话随后被清理。 |
| 4 | 任一模型，启用 Superpowers | 运行 `/t 中文 Translate only this sentence.` | 只输出译文，不输出 `<EXTREMELY_IMPORTANT>`、技能说明或历史对话。 |

## 开发验证

```sh
npm run check
npm pack --dry-run
```

构建入口只提供默认导出的 OpenCode v2 插件模块（`{ id, setup }`）。Pi 版的类型检查使用 `@earendil-works/pi-coding-agent` 与 `@earendil-works/pi-ai`（开发依赖，固定为 `1.3.0`）。两个构建产物各自独立（构建使用 `--no-splitting`，不会拆出共享文件）。`@opencode/plugin` 作为开发依赖固定为目标运行时版本（当前 `2.3.2`）；升级 OpenCode 后应同步更新它，让类型与运行时对齐。

## 许可证

[MIT](LICENSE)
