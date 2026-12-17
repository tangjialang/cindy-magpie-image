# Contributing

## 开发

1. 从 `main` 创建独立分支。
2. 修改 `plugin/` 中的源码。
3. 运行 `node scripts/check_release.cjs`。
4. 使用 Cindy Forge 进行预检、打包和本地开发副本安装。
5. 在 Cindy Desktop 的窄屏、浅色和深色主题下验收模型选择器。
6. 确认模型选择不会产生对话消息，并核对工具栏、状态栏和 `resolve_image_model`。

## 提交内容

不要提交 `.cindy` 包、生成图片、账号信息、访问令牌、本机路径、对话原文或中转平台凭据。

## 发布

发布前记录以下内容。

- `ghost.json` 中的插件版本
- Git commit SHA
- `.cindy` 包 SHA-256
- 最低 Cindy 版本
- Forge 预检结果
- 本地安装验收结果
- 变更说明

稳定版本在验收完成后创建不可移动的 `vX.Y.Z` 标签。市场提审和 GitHub Release 分开记录。