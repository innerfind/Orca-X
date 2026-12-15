# X 侧栏 · 测试与打包

## 调试

运行时依赖只有 Orca 和支持 Chromium 调试管道的本机浏览器。开发环境使用 Node.js 24、npm、Orca CLI 和 Edge / Chrome。验证命令从仓库根目录执行。

```powershell
npm ci --ignore-scripts
npm run check
```

- `orca plugin validate .` 检查清单及素材。`orca plugin check .` 检查 Orca 支持的组件。这里采用 HTML 面板，另用 TypeScript 和浏览器测试检查面板。
- `orca plugin test .` 测试路由、数据筛选、管道、帧率与大小、输入取消、专用窗口的模拟生命周期等。真实浏览器离线用例使用临时目录，在浏览器内响应测试页面，不提交登录信息。
- `npm run test:panel` 用 Playwright Core 和模拟的 Orca 接口打开实际面板，覆盖窄栏、深浅主题、快捷键、输入、收藏、错误恢复和隐藏。没有安装浏览器时需检查跳过数量。可用 `$env:TEST_BROWSER` 指向可信浏览器的完整路径。
- `npm run smoke` 是可选的联网验证。它以临时配置访问 x.com 的公开主页、帖子和登录页面，无需账号。截图只写入本机 `.orca/smoke`。X 的登录要求、网络或页面变化可能影响结果。不要上传这些截图。
- `npm run demo` 使用本地虚构示例和实际面板生成 `assets/marketplace`，不读取 X 账号和现有收藏。请在有中文字体的机器上检查四张图片。该命令会改写目录内的图标、封面和两张预览。

开发加载用 `orca plugin dev load .`。读完权限提示后按本机输出批准，再运行 `orca plugin open local.x-sidebar`。通过 `orca plugin logs local.x-sidebar` 查看日志。调试结束后使用 `orca plugin dev request . x.close` 和 `orca plugin dev unload .`。请不要同时运行开发版与已安装版，二者共用浏览器配置。只在访客环境中调用状态和截图命令，避免将账号内容写入终端历史或图片。

## 交付前检查

1. 在窄栏和宽栏打开主页。点选公开账号，粘贴旧 Twitter 帖子链接，检查前进、后退、滚动和星标。站外链接需明确选择才打开。
2. 验证 Esc、Ctrl+Alt+X、专注模式及显示设置。检查窗口缩放、切换面板与恢复时的画面和点击位置。停止浏览后，日常浏览器应不受影响。
3. 账号相关测试由账号持有人在可信环境中进行。关注登录、二次验证、专用窗口退出后恢复、重开插件保留登录、时间线和 X 书签。不要在带账号的环境中生成宣传截图。
4. 对齐 `orca-plugin.json`、`package.json` 和 `package-lock.json` 的版本。运行 `npm run check`，再运行 `npm run package`（需 PowerShell 7）。脚本只打包源码、文档、测试、开发工具、清单和指定素材，生成 `dist/Orca-X-版本.zip` 与对应 SHA-256 文件。它会重新解压，逐文件比对并让 Orca 校验，输出的 `DIR` 可直接用于 `orca plugin install`。
5. 安装后用 `orca plugin list` 确认插件不再标为开发版，打开侧栏检查实际效果。ZIP 供本机解压安装或本地交付，不包含账号数据、依赖目录或实际浏览截图。

## 发布到 Orca 社区目录

- 按 [Orca 插件开发指南](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md) 和 [收录规则](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-listing-policy.md) 复核说明、授权、权限、素材和发布者身份。清单省略 `publisher`，仓库来源由 Orca 识别所有者。`local.x-sidebar` 只用于本地目录安装。
- 发布前检查提交文件列表，排除 `.orca`、`dist`、`node_modules`、专用浏览器目录和任何登录资料。保留 MIT 许可证和来源声明。更新版本时同步修改清单、依赖锁文件和 README 中的安装命令。
- 确定要发布的源码已提交到 Git 后，在该提交执行 `orca plugin release-entry .`，检查所生成的提交标识与摘要。它只读取已提交的 HEAD，ZIP 的 SHA-256 不能代替目录摘要。
- 根据 [Orca 发布说明](https://orca.dev/plugins/add)，在公开仓库设置 `orca-plugin` 主题，推送与清单版本相符的 `vX.Y.Z` 标签。新版本使用新标签，保留已有版本指向的提交。测试、演示和打包脚本不会自动推送。
- 在 [Orca 目录状态页](https://orca.dev/plugins/innerfind/Orca-X) 核对 `innerfind.x-sidebar` 的版本和检查结果。社区插件由目录自动发现，无需向官方维护的插件仓库发送 PR，见[贡献说明](https://github.com/stablyai/orca-plugins/blob/main/CONTRIBUTING.md)。
