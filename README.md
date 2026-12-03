# Paseo iOS 15.0.2 (Safari 15.0 / TrollStore) 兼容版

本工具为 **iOS 15.0 ~ 16.3（特别是 iOS 15.0.2 巨魔设备）** 提供 Paseo Web UI 兼容运行方案：

- **`ios15-polyfill.js`**：补齐 Safari 15.0 缺失的现代 JS API（`.at()`、`Object.hasOwn`、`structuredClone`、`crypto.randomUUID`、`findLast`/`findLastIndex`、`toReversed`/`toSorted`/`toSpliced`/`with`、`URL.canParse`、`Set` 集合方法、`checkVisibility`、`BroadcastChannel` 等），并提供动态 `new RegExp` lookbehind 安全降级与无侵入报错浮层。
- **`patcher.mjs`**：自动将 Paseo 主 JS 包里会导致 iOS 15.0.2 解析期直接 `SyntaxError` 白屏的 3 处裸写正则后行断言字面量（`/(?<!\\).../g`），无损替换为语义 100% 等价的 `[Symbol.matchAll]` / `[Symbol.replace]` 实现。
- **`server.mjs`**：零外部依赖 Node.js 兼容服务器：
  - **默认 `local` 模式**：自动读取本机 Paseo Desktop 内置的 `app-dist` Web UI，实时打补丁并 gzip 压缩提供访问，同时将 `/api/*`、`/mcp/*` 与 WebSocket (`/ws`) 透明转发至本机 `127.0.0.1:6767`（无需改动本机 Paseo Daemon 配置）。
  - **`relay` 模式**：直接代理 `https://app.paseo.sh` 并打补丁，配合官方端到端加密 Relay 配对链接使用。
- **`ios-shell/`**：巨魔（TrollStore）专属极简 iOS 15.0 原生 `WKWebView` 壳子工程，附带 `.github/workflows/build-trollstore-ipa.yml`，可在 GitHub Actions 免费云端一键编出未签名 `Paseo-iOS15-TrollStore.ipa`。

## 快速使用

### 1. 启动兼容服务器（电脑端）

```bash
# 默认模式：自动读取本机 Paseo Web UI + 透明代理到本机 Daemon (127.0.0.1:6767)
npm start

# 或纯 Relay 代理模式（代理 https://app.paseo.sh）
npm run start:relay
```

### 2. iOS 15.0.2 手机访问

1. 确保手机与电脑在同一局域网（如 Windows 防火墙弹窗请允许 Node.js 放行 6789 端口）。
2. 在 iPhone Safari 打开终端打印的 `LAN URL`（如 `http://192.168.0.103:6789/`）。
3. 打开后点击 Safari 底部「分享 → 添加到主屏幕」即可像原生 App 一样使用；如页面异常，右下角会自动弹出红色报错详情便于排查。

### 3. （可选）制作巨魔 TrollStore 独立 `.ipa`

1. 将本目录推送到任意 GitHub 仓库（公开或私有均可）。
2. 打开仓库的 **Actions → Build Paseo iOS 15 TrollStore IPA → Run workflow**。
3. 构建完成后下载 Artifact 中的 `Paseo-iOS15-TrollStore.ipa`，隔空投送或浏览器下载到 iPhone，直接用 **TrollStore** 安装。
4. 首次打开填入兼容服务器地址（如 `http://192.168.0.103:6789`）；进入后**双指长按屏幕 0.8 秒**可随时切换地址、刷新或清缓存。

## 自检测试

```bash
npm test
```
