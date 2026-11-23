# CoCoWorkbench · CoCo工作台

在 Paseo 的「设置 → 侧边栏 → 侧栏视图」选择 **CoCo工作台**。点侧栏顶部的 **CoCo工作台**，可以一起看到各台已连接主机上正在运行的 Flow、等你结束的运行和 Flow 库。连接多台主机时，每条记录都标明主机名。点运行查看它在所属主机上的图和记录，点模板进入所属主机的编辑器。点「新建 Flow」直接打开空白画布，保存到右上角选中的主机。命令中心的「打开 CoCo工作台」也会进入这个首页。

在「Flow 库」点「删除模板」并确认，可以移除这一份模板。已有运行图、群聊和交付记录保存在运行所属主机，继续从工作台或「查看运行历史」打开。

在「设置 → 插件 → CoCo工作台 → Flow 数据」点「清除缓存」，可以永久清除设置页标明的主机上的全部 Flow 模板和运行历史，包含群聊、交付记录和预览。请先结束该主机上尚未结束的 Flow。

在画布顶部修改 Flow 名称。从形状栏拖一个 Agent 或判断符到网格上，也可以先点形状再点放置位置。拖住整个节点移动。从节点右侧圆点拉到目标即可接线，判断节点的右侧为「是」、下方为「否」。触屏也可以依次点出口和目标。

Agent 节点选择自己的执行工作区，指标节点选择 JSON 文件所在的工作区。同一张 Flow 可使用该主机上不同项目的工作区。可以先保存草图，启动时会检查各节点需要的配置。重新运行旧模板前，如有指标节点沿用了旧版的启动目录，请在该节点选定文件所在的工作区。旧运行继续使用已保存的目录。

在 Agent 节点的「执行主机」选择另一台已连接的 Paseo 主机，再配置「执行工作区」和 Agent Profile。选「沿用工作区」时指定已有工作区。选「运行时新建工作区」时选目标主机上的项目，Flow 到达该节点后会在项目的现有检出目录下新建 Paseo 工作区。两台主机需运行同版本的 CoCo 工作台。保持 Paseo 客户端连接两台主机以派发和接收交付，连接恢复后会继续处理同一轮节点。

文件、Git 提交与命令校验在执行主机运行。原 Flow 收到交付后继续下一节点，人工判断仍在原运行处理。工作区选择和交付校验均可在没有 `COCO.json` 的项目中使用。

点「框选」后从空白处拖出选框，桌面也可按住 Shift 拖动空白处。拖动选中组内任一节点可整体移动。点「复制」「粘贴」，或聚焦画布后按 Ctrl/Cmd+C 和 Ctrl/Cmd+V，可复制单个或多个节点。粘贴会保留组内连线，复制的工作树节点需要填写各自的新分支名。

在「选择」模式拖动空白处可平移，滚轮或双指缩放，「适合画面」可找回全图。选中节点或连线即可编辑属性。桌面上可左右拖动分隔条，键盘聚焦分隔条后可用左右方向键调整宽度。窄屏从「属性」打开面板。画布聚焦时支持 Delete、Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做、F 适合画面。右下角「保存」保存草图，点「运行此 Flow」开始派发。

## Webhook 判断

画布和运行图的空出口都可以添加「Webhook」。节点属性支持「GitHub PR」「GitHub 事件」和「自定义」。分支结果写入节点记录，同一签名投递重复送达只接力一次。

### 并行任务和 GitHub PR

在画布将各实施 Agent 设为起点，运行 Flow 会启动所有起点。在 Agent 属性选「新建工作树」和仓库工作区，直接填写「来源分支 A」（例如 `origin/master`）和「新分支 B」（例如 `fix/input-conflict`）。到达节点时先 fetch 指定的远端来源，再从 A 创建 B 和工作树。找不到 A、B 已占用或建树失败时，错误写入该节点记录。旧模板中分支名留空的节点需要填写 B。

开启「PR 合并后清理本地工作树」后，工作台会在该工作区空闲且干净、当前提交与已合并的 PR 一致时清理本地工作树和任务分支。

在每个实施 Agent 添加一个「GitHub PR 链接」校验的交付项，再把它连到「GitHub PR」判断符。只有一个候选时自动绑定，有多个候选时在判断符选择具体交付项。判断符读取 Agent 实际交付的 PR，并可让 Paseo 的 Agent 订阅原生 PR 通知。Flow 主机需要已登录的 GitHub CLI。

GitHub 报告合并受阻时走「否」，可连到独立修复 Agent，再接回原判断符。启用「自动合并」后，判断符在 GitHub 允许时发起普通合并。关闭时可在节点记录中点「合并 PR」。确认 GitHub 已合并才走「是」。下一个 Agent 可设为等所有前驱，通过两条「是」线汇合。

### GitHub 检查和评论

- **指定一次 Actions 运行。** 粘贴形如 `https://github.com/owner/repo/actions/runs/123` 的链接，节点会等待整次运行的结果。这也适用于直接推送到分支触发的 CI。
- **跟随一个 PR。** 粘贴 PR 链接，选「测试结果」并填 GitHub Checks 中的完整检查名称。接到完成事件时，工作台会核对 PR 当前提交和对应的检查。选「评论」时，指定的 GitHub 用户在该 PR 的对话中单独发一条 `/flow yes` 或 `/flow no` 即可选择分支。该账号须为仓库所有者、组织成员或协作者。个人仓库默认使用所有者账号，组织仓库请填写具体登录名。
- **读取已有结果。** 当节点开始等待，在「节点记录」点「核对当前检查」。工作台使用运行主机的 GitHub CLI 读取现状，已经完成的检查也能交接。请在这台主机使用运行 Paseo 的账号登录 `gh`。

自己临时试收推送，可以在节点记录复制接收地址和签名密钥，在 **Flow 所属主机** 使用 GitHub 官方 CLI 转发。以 PowerShell 为例，先把复制的地址和密钥分别放入当前终端的环境变量 `COCO_WEBHOOK_URL` 和 `COCO_WEBHOOK_SECRET`，然后运行以下命令。将 `OWNER/REPO` 换成实际仓库，保持终端运行，结束时按 Ctrl+C 并在仓库的 Webhooks 设置核对临时订阅已移除。[GitHub CLI 转发说明](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/using-the-github-cli-to-forward-webhooks-for-testing)

```powershell
gh extension install cli/gh-webhook
gh webhook forward --repo OWNER/REPO --events check_run,workflow_run,issue_comment --url "$env:COCO_WEBHOOK_URL" --secret "$env:COCO_WEBHOOK_SECRET"
```

长期接收推送时，在 GitHub 仓库的 Webhooks 中填写自己的 HTTPS 入口、`application/json` 和节点提供的密钥，按需订阅 Check runs、Workflow runs 或 Issue comments。代理仅转发对应的 `/hooks/github/owner/repo` 路径，保留原始请求体和签名头，将上游 Host 设为节点所示的 `127.0.0.1:端口`。同一主机上的同一仓库共用该入口，Laptop 和 MacBook 各用自己的地址与密钥。[GitHub 签名验证说明](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)

### 自定义来源

填写一个来源名，例如 `build-results`。发送方以 `application/json` 向节点记录里的地址 POST，正文包含事件发生时刻 `at`（带时区的 ISO 8601 时间）及事件，例如 `{"type":"check","result":"success","at":"2026-11-20T09:15:00Z"}`。每次实际投递使用事件自己的时间。也支持 `failure`、`pending` 或评论 `{"type":"comment","body":"/flow no","at":"…"}`。用来源密钥对原始正文字节计算 HMAC-SHA256，将 `sha256=<十六进制摘要>` 放入 `X-CoCo-Signature-256`，在 `X-CoCo-Delivery` 中放入本次投递的 UUID。重发同一事件沿用原 UUID。

## 项目设置

点 CoCo 工作台侧栏标题右侧的齿轮，可以直达插件的「项目设置」。同一主机上同一个 Paseo Project 的工作区和 worktree 共用设置。连接多台主机时，按插件设置页标明的主机分别保存。

| 模式 | 行为 |
| --- | --- |
| Paseo 原生 | 使用 Paseo 的原生工作区和 diff。 |
| CoCo + 原生 diff | 启用 CoCo 项目侧栏和精简 Explorer，使用 Paseo 原生 diff。 |
| CoCo + 分类更改 | 启用 CoCo 项目功能，并按 Workspace / Agent 聚合代码、二进制资产和未推送提交。 |

- Flow 创建的工作区自动启用侧栏展开。点击 Agent 行下的 Flow 名称打开群聊。跨主机执行时，群聊打开在发起 Flow 的主机上。
- 旧项目首次保存前沿用按 Project 根目录解析的 `COCO.json` 设置。点「导入旧设置」可一次性保存这些模式，也可逐项选择。保存后该项目由插件设置接管。仓库里的 `workspaces` 标签可继续用于团队协作约定。
- 分类更改需要 Git Project。跨项目打开更改时，使用目标 Git Project 自己的设置。
- 分组和 Workspace 行共用项目图标。同一项目在多台主机上有副本时，可以使用其他副本已有的图标。项目按 Paseo 的项目标识匹配，同名的独立仓库各自取图。

## 侧栏样式

在 CoCo 侧栏右上角点「显示偏好 → 侧栏样式」。拖动字号、行内留白、会话缩进和圆角滑块，或选择强调色，左侧工作区会立即更新。样式自动保存在当前设备。点「恢复默认样式」可还原。

运行 `npm run preview:build` 可生成离线[示例网页](.artifacts/sidebar-preview.html)。用 Paseo 的 HTML 查看器打开，可以对照不同宽度、主题和仓库配置。网页导出的 JSON 可在「侧栏样式 → 导入样式 JSON」中使用。

本地开发也可以运行 `npm run preview`，或从本项目 Workspace 的 Scripts 启动 `sidebar-preview`。服务使用 Paseo 分配的端口，独立启动时默认监听本机 4173。

## 工作机制

- 每个 Agent 节点填写节点名、任务说明和逐项命名的交付清单，选择 Workspace 和当前主机的 Paseo Agent Profile。可在 Paseo 的 Agent Profiles 设置里创建配置，再回到节点点「刷新」。每次启动 Flow 固定本轮使用的模型、模式、思考设置和选项，退回同一节点时继续原会话。旧草图可继续编辑并补选 Profile。
- 「交付内容」下先点「添加约束」或「添加鼓励」，再填写该项。编辑实时写入草稿，点画布的「保存」一并保存。输入 `/` 可以从节点所属 Workspace 的原生 Skill 清单中选择。约束写入每轮任务的必做要求，鼓励写入建议。旧节点的 Skill 会显示在「约束」里。
- 在「交付内容」逐项填写名称和说明，也可以从 JSON 加入一个对象或数组。工作台分配稳定的 ID。Agent 收到每项的原文，使用 flow_finish 的 deliveries 按 itemId、value 上报。每项默认只要求给出实际交付值。少交任何一项，节点会提示具体项目并等待补交。
- 普通后继自动启动。多条普通后继并行。可以选择「等所有前驱汇合」或「每次到达即启动」。节点记录未开始、进行中、阻断和已完成。
- 在「Flow 任务」里点运行图右上角的全图按钮，选一种节点，再点画布空白处就能单独放置。把几个前驱的出口拖到同一个新节点，在「多个前驱到达时」选择「等待汇合」（新节点的默认值），首次启动会等各路前驱交付。如果判断只退回其中一路，重做完成后会沿用其余分支已交付的结果。
- 点「应用到本次运行」才会派发。没有前驱的新节点会立即开始，已完成节点会沿上次实际走过的出口向新接入且尚未执行的节点交付。原有节点、连线和交付记录保留，Flow 库中的模板继续使用原来的版本。「进行中」和「待你结束」的运行都能编辑，归档后可以全图回看。
- 在运行图全图选中未启动的节点，可以修改任务说明、交付项、约束、鼓励、Workspace 和 Agent Profile，也可编辑尚未开始的判断条件。点「应用到本次运行」后生效。若节点在编辑期间已经启动，面板会提示合并最新运行图。
- 点空出口的「＋」可以快速追加一个后继。运行图的 v 是启动时的模板版本，+N 是本次运行追加的节点数。
- 运行图上的 Agent 卡片用左侧色条标记执行状态。蓝色表示进行中，琥珀色表示阻断，绿色表示已完成。已交付的出口、该出口的每条连线和中点箭头一起变绿。判断节点用绿色标出实际走过的最近一次分支。
- 「我判断」把是／否交给用户。量化判断读取节点所选工作区内的 JSON 结果文件，支持同维单位换算、上下限和增减百分比。配置错误或证据缺失保留阻断原因，其他分支继续。百分比示例：基线 16 ms，当前 10 ms，降低 37.5%。当前 10 s 时走否分支。
- 在运行记录打开群聊。节点通过 flow_post_message、flow_read_chat 协作，普通问题可边问边做。节点通过 flow_finish 交付，flow_block 报告实际阻断。用户判断和归档由工作台交互驱动。
- 节点交付可附 commits 和 artifacts。提交按工作目录解析为完整 Git 哈希。PNG、GIF、JPEG、WebP 或自包含 HTML 以交付时的内容保存，可以对照多轮候选并在群聊给出反馈。HTML 在桌面与网页版的隔离预览区打开。
- Agent 交付后会立即驱动后继，侧栏显示「待查看」。打开该轮交付记录后显示「已完成」。人工、指标或 Webhook 判断通过时，可自动归档本次通向判断节点且已经看过的上游交付。尚未看的显示「待归档」。看过该轮交付后，点归档按钮即可。人工判断点「是」直接通过，点「否」时填写的修改建议会送到返工节点。
- 执行路径走完显示「待你结束」。手动结束也会保留未看的会话，可在工作台的「待结束与待归档」打开记录。运行图、群聊和交付物均可回看。
- **CoCo工作台** 侧栏右上角的「显示偏好」管理分组、排序、标题、行内信息、主机与项目筛选及后台工作区。首次打开按项目和创建时间排列。修改记在本设备。每个分组默认列出全部符合筛选条件的工作区，行间隔为 10 px。项目可手动展开、折叠和拖动排序。点项目旁的加号或空项目下的「新建 workspace」会进入 Paseo 的创建页。选择手动排序后，可在项目内拖动工作区，或从工作区菜单上移、下移。
- 在「分组」选择「状态」可查看运行中和已完成等分组。点工作区标题进入原生视图，并展开它的子会话。标题在展开后仍可点。左侧箭头只展开或收起列表，主区域停在当前页。空工作区直接进入 Paseo 的「新建标签页」。点子会话立即打开对话，同一工作区的 Flow 会话共用右侧「Flow 任务」页签，切换会话时更新页签内容。图下按次列出节点的交付、快照和 Git 提交。点子会话的 Flow 名打开群聊，再点工作区标题可回到原生视图。
- 在 CoCo 工作台侧栏下，接入的 Project 使用精简的桌面 Explorer 页签，并隐藏右侧内置「文件」。右侧根据项目模式显示「分类更改」或 Paseo 原生「更改」。
- 「显示」可以选择分支、项目、主机、拉取请求、检查和服务。行末可显示差异统计或最近活动。开启提交聚合后，差异统计会显示对应工作区或节点的提交。桌面悬停可直接归档或打开更多操作菜单，触屏可从菜单归档。
- 节点的任务说明和每项交付说明会随文字、换行及属性栏宽度自动调整高度。

## 工作台入口

| 入口 | 使用方式 |
|---|---|
| 分类更改 | 在当前 Workspace、Agent 或仓库查看代码、二进制资产、LFS、未推送提交与文件历史。从节点打开交付的哈希能查看确切版本。原有 Workspace 归属筛选仍沿用会话标题和提交标题的匹配规则。 |
| 主机性能 | 打开后显示 Windows 主机 CPU、内存、GPU 与主要进程组。离开后停止轮询，采集器会在空闲后退出。 |
| 图定义 JSON | 从画布复制定义到项目仓库，或将已有定义读入当前画布。项目规范和节点 Skill 可继续跟随代码库。 |

插件运行 ID 沿用 `paseo-flow`。Flow 运行与草图保存在相应主机 Paseo home 的 `flow-workbench` 目录。本项目独立安装开发依赖、构建和维护。

## 安装到其他主机

CoCoWorkbench `1.1.0` 的 Paseo 兼容范围为 `>=0.16.1 <0.18.0`，覆盖 `0.17.x` 的补丁更新，对应 Git 标签 `v1.1.0`。确保运行 Paseo 的账号能用 Git 读取这个私有仓库，且能运行 npm。用 GitHub CLI 登录的主机可通过 `gh auth setup-git` 让 Git 使用该账号。

首次安装时，在目标主机的终端执行以下命令。Paseo 会从 GitHub 拉取源码，按照锁文件安装运行依赖并加载插件。

```sh
paseo plugin install git:YunXEE/CoCoWorkbench --ref main
paseo plugin ls paseo-flow --json
```

看到 `"status": "running"` 后，在 Paseo 的侧栏视图中选择「CoCo工作台」。每台通过 Git 安装的主机分别执行下面的命令更新。同一客户端连接多台主机时，侧栏会使用其中一台提供的界面代码，保持版本一致可让它读取各台主机的项目图标和工作区配置。

```sh
paseo plugin update paseo-flow --ref main
```

各台主机分别保存自己的模板、运行记录和项目设置。首页会标出未连接的主机，其余主机的记录仍可打开。「主机性能」查看标题栏当前选中的主机，性能采样目前支持 Windows。

### 用 Git 更新开发目录

要检出源码，在平时放仓库的目录执行 `gh repo clone YunXEE/CoCoWorkbench`。要在这个检出目录开发，首次进入仓库后执行 `npm ci --legacy-peer-deps`，再用 `paseo plugin install .` 登记本地目录。

已经用本地检出目录安装的主机，在仓库里执行以下命令即可拉取并热重载。如果这次拉取更新了 `package-lock.json`，在热重载前再执行一次 `npm ci --legacy-peer-deps`。

```sh
git pull --ff-only
paseo plugin reload paseo-flow
```

### 离线安装

维护者在装好开发依赖的仓库中执行 `npm pack --ignore-scripts`，即可生成包含运行依赖的 `coco-workbench-1.1.0.tgz`。

把安装包放入 Mac 的「下载」目录，在终端执行以下命令。

```sh
plugin_dir="$HOME/GitProjects/paseo-plugins/CoCoWorkbench"
mkdir -p "$plugin_dir"
tar -xzf "$HOME/Downloads/coco-workbench-1.1.0.tgz" -C "$plugin_dir" --strip-components=1
paseo plugin install "$plugin_dir"
paseo plugin ls paseo-flow --json
```

目录安装的更新方式是把新版解压到同一目录，再运行 `paseo plugin reload paseo-flow`。

## 自定义交付项

下面两项都可直接粘贴到节点的「从 JSON 添加」。第一项由人看设计，第二项在 Agent 交付时检查文件。

~~~json
[
  {"name":"盔甲侵蚀的候选画面","des":"给我两种覆盖方向的对比预览链接"},
  {"name":"文档","des":"给我一份 Markdown 文档链接","check":{"type":"file","extensions":[".md"],"text":true}}
]
~~~

文件校验接受 Workspace 相对路径或 Markdown 文件链接，检查实际文件及可选后缀，记录路径、大小与 SHA-256。勾选「要求文本内容」时还会流式核对文本编码和二进制控制字符。32 MiB 以内的受支持文件会随本次交付留存预览，可在运行记录中打开当时的文档、图片或视频。网页链接校验处理 HTTP(S) 地址格式及可选后缀。Git Commit 校验解析当前节点仓库中的真实提交并接入分类更改。

对于项目自己的判断，可以填写命令和分开的参数。例如，下面的检查在节点 Workspace 运行。脚本从标准输入读取一行含 itemId、name、des、value、visit 的 JSON，退出码 0 放行，其他退出码保留节点并显示输出。每次重新交付都会重新校验，单次执行限时 30 秒。

~~~json
{"name":"回归结果","des":"提交能通过项目校验的报告链接","check":{"type":"command","program":"node","args":["tools/check-report.mjs"]}}
~~~

## 本地验证

安装开发依赖后运行 `npm run typecheck` 和 `npm test`。在目标 Paseo 版本上安装或热重载插件后，运行 `npm run smoke`，可核对 Flow 列表、Git 文件历史和 Windows 主机采样。测试中的会话与人工判断使用隔离夹具。

确认过的改动在推送前增加补丁版本，例如 `1.0.1 → 1.0.2`。随 Paseo 更新做兼容适配时，增加次版本并将补丁版本归零，例如 `1.0.2 → 1.1.0`，同时更新 `paseo-plugin.json` 的宿主兼容范围。兼容上限使用下一个 Paseo 次版本的排他边界，例如适配 `0.17.x` 时使用 `<0.18.0`，让同一系列的补丁版本自动落在范围内。同步更新 `package.json` 和 `package-lock.json`，验证后为版本提交打对应的 `v<版本>` 标签。
