# Cindy Magpie Image

Cindy 插件，用于读取 Magpie Image 当前公开的生图模型，并在当前对话中选择一个 `provider/model`。

## 功能

- 从 Magpie `generate_image` 工具的实时参数目录读取模型
- 按 provider 分组并支持搜索
- 按当前 Cindy 对话保存模型选择
- 通过 Cindy 工具栏和状态栏显示完整的 `provider/model`
- 支持恢复 Magpie 默认模型
- 支持 `/` 和 `@` 补全

点击模型只更新插件状态和宿主状态栏。生图时由 Agent 读取 `resolve_image_model` 的结果，再把精确的 `model` 传给 Magpie Image。

## 源码结构

- `plugin/` Cindy 插件源码
- `scripts/check_release.cjs` 发布前离线检查
- `CHANGELOG.md` 版本记录
- `CONTRIBUTING.md` 开发、验收和发布流程

## 本地检查

```sh
node scripts/check_release.cjs
```

安装和发布需要使用 Cindy Forge。`.cindy` 包、生成图片、账号信息和本机路径不提交到仓库。

## 版本追踪

每个稳定版本绑定插件版本号、Git 提交、`.cindy` 包 SHA-256、Cindy 版本和验收记录。稳定版本使用不可移动的 `vX.Y.Z` 标签。

## License

Apache-2.0