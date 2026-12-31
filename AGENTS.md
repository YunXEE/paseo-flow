# Flow 仓库规则

## 说明

- 本仓库是 Paseo 插件 Flow（`paseo-flow`）的源码，用 TypeScript 编写，在 GitHub 上公开。
- 功能见 `README.zh-CN.md`，工具、设置细节、数据和权限见 `OVERVIEW.zh-CN.md`，发布步骤见 `scripts/RELEASING.md`。

## 目录与依赖

- `index.server.ts` 和 `index.client.tsx` 是插件入口，只做注册。逻辑写在 `server/` 和 `client/`。
- `server/` 运行在 daemon 的子进程里。`client/` 运行在桌面、网页、iOS 和 Android，不引用 Node 模块。
- `shared/` 放两端共用的 Zod 契约、常量和纯函数，只引用 `zod`、`@getpaseo/plugin` 和同目录文件。
- `client/` 和 `server/` 不互相引用，只有测试可以跨目录引用。
- Paseo 主机 API 的类型从 `server/paseo-types.ts` 和 `client/paseo-types.ts` 引用。随包发布的代码不引用 `@getpaseo/client` 和 `@getpaseo/protocol`。
- `preview/` 放本地预览和页面测试，`scripts/` 放打包和发布脚本，都不进发布包。
- 开发者页只供 Git 安装使用，只能经 `client/flow-developer-entry.tsx` 和 `server/flow-developer-entry.ts` 接入，打包时两者换成空实现。开发者页增减文件时，同步修改 `scripts/release-developer.mjs`。

## RPC 与运行状态

- RPC 和订阅在 `shared/` 里用 `defineRpc`、`defineSubscription` 声明，名称以 `flow.` 开头。
- 用到 `FlowRuntime` 的 RPC 用 `server/flow-rpc.ts` 的 `flowRpc` 注册，全程使用调用者的 client 和权限。旧式远端执行的 RPC 在 `server/flow-remote-worker.ts` 里自己切换调用者。
- 请求返回后还要继续的工作，例如派发、定时检查和收到的 Webhook，用插件自己的 client。会从请求里启动的，在开始执行的地方先用 `caller.exit` 离开调用者。
- 调用者没有权限的操作直接报错，不换成插件的 client 重试。
- 运行状态只经 `FlowStore` 修改。改一次运行用 `update`，新建、导入和模板用 `change`。界面不显示的记录传 `quiet`。
- 中间有 `await` 的操作放进该运行的锁 `locked`。拿到锁后重新读取运行，再核对条件。锁不可重入，已经持有锁时直接调用内部方法，不再套 `locked`。
- 一条规则只在一处判断，其他地方只用结果。进行中的运行是否「待归档」由 `server/flow-delivery-review.ts` 的 `archiveChanges` 决定，已结束的由 `shared/flow.ts` 的 `deliveryReview` 决定。节点沿用哪个工作区由 `server/flow-relay.ts` 的 `existingWorkspace` 决定。
- 「显示待归档工作区」关闭时，待归档的工作区一律隐藏，没有例外。用户自己选的工作区回到「其他工作区」，不带 Flow 状态。

## 兼容

- 最低 Paseo 版本以 `paseo-plugin.json` 的 `requirements.paseo` 为准。较新版本才有的接口，使用前先判断是否存在，并保留旧宿主的做法。
- 已保存的运行必须一直能读。存储字段只增加可选的或有默认值的，需要转换的旧数据在 `FlowStore` 读取时处理。
- 其他主机上的 Flow 可能较旧。RPC 的新字段设为可选，缺少时按旧行为处理。
- 跨主机复制的内容新增字段时，在 `shared/flow-replica.ts` 的 `payloadForPeer` 里为会严格校验的旧版本去掉。协议号 `replicaProtocol` 相同的主机才能同步，正式安装还要求 Flow 版本相同。
- 同一个界面里可能同时装着几份 Flow。它们共用的状态放在 `Symbol.for("paseo-flow.<名称>.v<版本>")` 下。

## 界面

- 新功能用现有组件拼装。先找 `@getpaseo/plugin/client/ui`，再找 `client/flow-ui.tsx`（按钮、输入框、卡片、标签页、面板）和 `client/popover.tsx`（菜单）。新的通用组件也放进这两个文件。
- 尺寸沿用 Paseo 的档位。控件高度用 `controlHeight`，字号写 12、14、15、16，图标写 12、14、16。
- 面板里的文字用 `client/flow-theme.tsx` 的 `Text`，图标用 `client/flow-icon.tsx` 的 `Icon`，由它们换成宿主的字号和触控尺寸。侧栏行和画布上的节点自己计算字号，直接用 React Native 的 `Text`。
- 颜色取自 `theme.colors` 和 `client/status-colors.ts`，不在组件里新写色值。
- 图标只用 Paseo 开放的，不自己绘制。维护者点名要的专属图标除外，例如领航员的北极燕鸥。
- `shared/flow.ts` 的 `attentionLabels` 和 `sessionLabels` 已有的状态名称，不另写一份。
- 浏览器 API 只写在 `client/web.ts`，在其他平台上不做事或返回原生结果。
- 窄屏布局看宿主的 `layout.compact`，触控尺寸看 `useFlowTheme().touch`。
- 同一份数据用同一个 query key，例如 `["flow-native-profiles", host]`。

## 文字

- 界面文字在代码里写中文并用 `tr()` 包住，英文写进 `client/i18n-en.ts`。变量写成 `{name}`，英文单复数写成 `{n:item:items}`。
- 同一句中文需要不同英文时，在 key 末尾加 `@@语境`，例如 `删除@@status`。
- `server/` 和 `shared/` 给用户看的消息写中文，界面用 `trText()` 翻译，英文也写进 `client/i18n-en.ts`。消息里的名称放在「」里，英文用 “ ”。
- 已保存的记录和旧主机可能还带着旧文案。改这类文案时保留旧 key。
- 发给 Agent 的任务说明、提醒、工具标题、工具返回和报错写中文，工具的 `description` 和参数说明写英文。

## 代码与注释

- 仓库没有格式化工具，各文件的空格写法不同，新代码沿用所在文件的写法。
- 缩进两格，字符串用双引号，语句加分号。没有类型标注的单个箭头参数不加括号。
- 注释写英文，说明原因、限制和旧版本的情况。产品名词保留中文，例如 待归档、领航员。

## 测试

- 测试用 `node:test` 和 `node:assert/strict`。新的测试文件要加进 `package.json` 的 `test` 脚本，否则不会运行。
- 逻辑测试放在被测文件旁边，命名为 `*.test.ts`。要渲染组件的测试放在 `preview/*.test.mjs`。
- 测试名写清条件和结果，语言跟随所在文件，多数是中文。
- 修复问题时补上能重现它的测试。
- 测试、示例和文档不写私人项目、主机、账号和路径，用「实现阶段」「Laptop」这类中性名称。
- 提交前运行 `npm run typecheck`、`npm test`、`node --test scripts/release-source.test.mjs` 和 `git diff --check`。CI 在 Windows 和 macOS 上再跑类型检查和测试。

## 文档

- README 和 OVERVIEW 都有英文和中文两份，在同一个提交里一起改。
- README 写安装、功能和实验选项。OVERVIEW 写工具、设置细节、数据与权限和限制。
- 用户能看到的新行为，和代码在同一个提交里写进文档。
- 会把内容发给 Provider、修改文件或执行 Git 操作的行为，写进 OVERVIEW 的「数据和权限」。

## 交付工作流配置

- 提交标题写英文，格式为 `<类型>(<范围>): <改动>`，例如 `fix(sidebar): …`。类型用 `feat`、`fix`、`docs`、`test`、`ci`、`chore`。正文写英文，说明原因和结果。
- 每个版本在 `dev/X.Y.Z` 分支上开发，由同仓库的一个 PR 合入 `main`。
- PR 标题写英文，列出用户能看到的改动，以 `in Flow X.Y.Z` 结尾，GitHub 用它生成发布说明。正文写中文，分为候选、本版内容、测试、影响和回退。
- 维护者本人验收后才能开 PR。测试通过和智能体审查都不算验收。合并和 `npm-production` 审批由维护者操作。
- 版本号、审批和发布失败的处理见 `scripts/RELEASING.md`。
