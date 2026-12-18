# 天气 / Weather

NextTodo 天气插件：无需 API 密钥，显示当前天气与未来 7 天预报，并可将每日天气同步到日历。

A weather plugin for NextTodo. No API key needed — shows current conditions and a 7-day forecast, with optional calendar sync.

## 功能 / Features

- 当前天气与 7 天预报（温度、天气图标、最高/最低温），数据来源 Open-Meteo
- 点击"使用当前位置"自动定位并反查城市名
- 可自定义天气 API 地址（支持 `{lat}` / `{lon}` 占位符）
- 后台每 30 分钟自动刷新，打开应用即更新
- 每日天气同步为日历日程，自动保持 7 天、清理过期
- 「接下来」顶部单行天气卡片（由宿主的面板开关控制显隐）
- 跟随宿主四种主题（default / plain / paper / glass）与深色模式
- 设置修改自动保存

## 安装 / Install

在 NextTodo 插件列表中添加仓库地址并安装，或从 Releases 下载 `plugin.zip`。

Add this repository in NextTodo's plugin list, or download `plugin.zip` from Releases.

## 权限说明 / Permissions

- `network`：访问 Open-Meteo（默认）、BigDataCloud（当前位置反查），或你填写的自定义 API 域名
- `location`：获取设备当前位置（仅在你点击"使用当前位置"时）
- `read` / `write`：创建与维护天气日历日程

Network reasons are documented in `plugin.json` (`network_reason`).
