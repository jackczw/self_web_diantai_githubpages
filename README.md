# 电台清单 · Radio Atlas

独立的 GitHub Pages 静态网站：生成 Radio Browser 筛选链接，并下载本站随附的完整或筛选后电台清单。访客不触发在线全目录同步、不写入数据库、不修改仓库。

## 本地运行

需要 Node.js 22+、Python 3.9+，无第三方运行依赖。

```sh
npm test
npm run build
npm run dev
```

打开 http://127.0.0.1:4173 。右上角可切换中文 / English，默认跟随浏览器语言，并保存用户选择。构建会生成经典脚本及内置选项，不依赖 ES modules 或 fetch 读取选项；构建后也可直接打开 public/index.html 或 dist/index.html。所有资源使用相对路径，兼容 `https://<owner>.github.io/<repo>/` 子路径。

## 发布到 GitHub Pages

1. 推送到仓库的 `main` 分支。
2. 在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
3. 在 **Actions → Publish website and update catalog** 查看构建和发布。初次发布可以不更新目录，使用已经校验的内置文件。
4. 仓库需允许 Actions 写入内容；若分支保护阻止自动提交，需要为该仓库配置合适的自动更新权限，或由管理员本地同步后提交。

默认地址： https://jackczw.github.io/self_web_diantai_githubpages/ 。不需要部署 API、服务器或数据库，也不需要把任何 GitHub 凭据放进网页。

## 目录更新

### 管理员手动更新

**Actions → Publish website and update catalog → Run workflow**，勾选 `update_catalog`（默认勾选）。这会立即抓取完整目录、校验、提交数据文件并发布。仅重新发布页面时取消勾选。

也可以在本地运行：

```sh
python3 scripts/sync_catalog.py --force
npm test
npm run build
```

本地命令不会自行提交或推送。成功后提交 `public/data` 并推送 `main` 即可。

若本机代理失效、请求持续出现网关错误，而直连可用，可显式执行 `python3 scripts/sync_catalog.py --force --direct`。此选项只在该次运行中绕过 HTTP 代理，不修改系统代理配置；GitHub Actions 默认保留其正常网络环境。

### 60 天自动更新

工作流每天 UTC 04:17 做一次轻量日期检查；只有距离最后一次成功同步满 **60 × 24 小时** 才请求上游。手动成功更新也重置此计时。未到期不请求上游，不改文件；失败不更新时间，下一次日检会再尝试。

不能使用 `*/60` 的 cron 日期表达式表示每 60 天。GitHub 的定时任务可能延迟，公开仓库连续 60 天无活动还可能自动停用定时工作流。请开启 Actions 失败通知，并在停用时手动恢复；这里不承诺精确到秒或永久无人值守。初始历史快照没有在线同步时间，首次自动到期按真实快照日期计算。

### 下载失败保护

- 使用 Radio Browser DNS/服务器发现和内置镜像作为候选；一个镜像失败后换下一个。
- 请求明确 User-Agent，接受 gzip，单次传输超时 180 秒，每个请求最多 3 次，退避重试；尊重有界 `Retry-After`。
- 验证 HTTP/JSON、传输长度、压缩完整性和响应大小；拒绝 HTML 错误页和不完整 JSON。
- 下载前后读取同一镜像的统计信息，要求完整记录数量达到上游统计的 98%，有效唯一条目达到 95%；拒绝较现有目录骤减超过 10% 的结果。
- 不用多页 offset 拼接“完整快照”，避免上游变更引起漏项；也不靠增量接口推断所有删除。
- 先在临时目录生成和逐文件校验 SHA-256、JSON 分包内容、M3U 内容，再整体替换；任一步失败都不发布、不覆盖已有目录。
- GitHub 构建、数据提交和部署成功之前，线上站点保持原有版本。

## 文件和导入

`public/data/manifest.json` 记录快照时间、来源、数量、每个文件的 SHA-256 和字节大小。`catalog.json` 是网站筛选用的紧凑数据；请把页面提供的 `stations*.json` / `stations.m3u` 导入播放器。

JSON 包含名称、播放地址、国家、语言、标签、编码、码率、坐标和上游可用状态。所有 JSON 下载分包小于 **14 MiB**，适配 App 的 16 MiB 上限。网页筛选后导出也按 UTF-8 实际字节分包。M3U 主要保留名称和地址。完整下载不受页面筛选影响，并保留上游检查失败的记录；筛选默认只包含检查通过的记录。

接口链接每次读取都会查询 Radio Browser；内置文件是标注日期的快照。两种方式均不表示导入后自动订阅更新。查询结果排序、标签、检测状态以对应上游镜像当时的数据为准，可能与本站旧快照不同。接口读取失败时可切换镜像，或下载本站文件。

## 数据来源

初始目录恢复自本机 iOS 项目 Git 历史中的 `Tingyu/Resources/public-catalog.json.lzfse`，原始快照时间为 **2026-11-04T02:29:24Z**，63,057 条原始记录、63,055 条名称及 HTTP(S) 地址有效的电台。后续成功同步会如实替换快照日期和来源，不把旧快照标为新抓取。

- Radio Browser：https://www.radio-browser.info/
- API：https://docs.radio-browser.info/
- Pages：https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages

目录元数据与广播内容的权利不同。公开 API、可访问的流地址、换用独立域名均不构成广播内容使用许可。网站不托管、录制或转发广播音频；使用者应核对电台条款和地区限制。该独立项目不会自动修改 App 或原官网，也不对 Apple 审核结果作保证。

## 本次验证

2026-12-03 实测：恢复历史 63,055 条目录后，使用直连模式完整同步成功，取得 **69,543 条原始记录、69,541 条有效记录**。新快照时间 `2026-12-03T02:43:38Z`（北京时间 10:43:38），实际镜像 `de1.api.radio-browser.info`。完整 JSON 拆为两份，每份不超过 14 MiB；M3U 约 5.6 MiB。

已通过 7 项 JavaScript 测试、13 项 Python 测试和完整构建；覆盖 URL 参数编码、组合筛选、UTF-8 分包、镜像切换、限流退避、不完整响应和失败更新保留旧文件。浏览器实测了桌面/手机布局、复制链接、基于内置目录筛选及下载 JSON。网络失败测试与实际失败尝试均保留旧目录；成功在线同步后，未满 60 天的检查正确跳过。

本机当前没有目标远端仓库的可用 Git HTTPS 身份凭据，连接器读取该仓库返回 404，故本次未推送或实际部署；GitHub Actions 云端运行尚未验证。完成仓库登录、推送文件并在 Pages 设置选择 GitHub Actions 后，可运行首次发布。

## 中英文与筛选选项修复（2026-12-03）

已增加完整的中英文界面切换，包括筛选标签、按钮、下载卡片、状态消息、占位符及无障碍说明。切换语言保留原有筛选值，查询链接继续使用 Radio Browser 的原始参数值，不会把“爵士”当作 API 标签发送。

四类选择项随内置快照提供，无需访客访问上游即可展开：234 个国家/地区、627 个原始语言标签、11,956 个流派及其他标签、11 种原始 codec 值。流派使用可搜索的原生下拉框，支持用“爵士”或 jazz 查找常用类型；其他来源标签按原文保留。Radio Browser 的 tag 也包含地区、主题等元数据，因此页面标为“流派 / 标签”。原先前 600 个标签的限制已移除，后续同步也会生成完整标签选项。

根据官方文档核对的参数：countrycode、language、languageExact、tag、codec、bitrateMin、bitrateMax、hidebroken、has_geo_info、is_https、order、reverse、limit。新增最高码率，不允许生成上下限矛盾的链接。

- 参数说明：https://docs.radio-browser.info/#advanced-station-search
- 选项接口：/json/countrycodes、/json/languages、/json/tags、/json/codecs。网站使用当前快照实际包含的值，保证首次打开不依赖上游网络。

app.bundle.js 内嵌选项清单，catalog-data.js 按需加载完整目录；二者为生成文件，部署构建时自动生成，不直接提交。已通过 12 项 JavaScript 测试、13 项 Python 测试和构建检查；浏览器实测选项、中文标签搜索、中英文切换及记忆、筛选值保留、链接生成、完整目录读取和中英文手机布局，控制台没有错误。

浏览器自动化工具禁止打开 file:// URL，因此该协议下没有浏览器实测。已确认构建产物使用经典脚本且不调用 fetch，修复了原先本地文件加载模块与选项的结构性问题。推荐使用 npm run dev 预览。
