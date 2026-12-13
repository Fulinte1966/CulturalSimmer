# 电子书上传工作流

**适用对象：** 电子书制作者与仓库维护者。

本文档记录当前 PDF Draft、候选预览、人工批准、正式发布和网页部署流程。撤回与下架见[发布生命周期](publication-lifecycle.md)。

## 核心原则

- 从 main 发起正式操作。审批期间主分支发生变化时，重新生成候选并复核；不得变基或强推绕过检查。
- 入库、撤回、初始化和日志同步共享并发组。逐项提交任务，检查前一项结果后再发起下一项，避免替换等待中的任务。
- 撤回完成以私有台账中相同清单摘要、操作和书号的 completed 记录为准。确认超时不代表删除失败；先核查下游任务和已删除资源，不要重复执行删除。
- 台账凭据与运维通知凭据独立。每日工作流只检查通知工作流是否可读且启用，不验证写权限或实际送达；部署摘要出现上报失败时需另行核验。

- PDF 不进入 Git 历史，只托管在 GitHub Releases。
- PDF XMP 是书目元数据来源；不根据文件名、Release 标题或正文内容猜测书目信息。
- 不手写 `downloadUrl`、`releaseTag`、`pdfFilename`、`classification`、`volume` 等派生字段。
- 正式发布键为 `{bookId}_v{edition}`，例如 `F-1-1_v1`；正式 Release 的 tag 和标题均使用该唯一发行号。
- `prism:bookEdition` 必须由 PDF 声明；脚本只校验，不替 PDF 决定版次。
- `notifyUpdates` 是仓库维护策略，不属于 PDF XMP；已有书目显式设置后，后续入库会原样保留。
- `config/publication-policy.yml` 是最终入库边界；列入 `blockedBooks` 的书目只允许本地编译和校对。

## 本地上传入口

推荐使用本地命令创建 Draft ingest Release：

```bash
npm run ebook:upload path/to/book.pdf
```

常用检查：

```bash
npm run ebook:upload path/to/book.pdf -- --dry-run
npm run ebook:upload path/to/book.pdf -- --allow-edition-skip
```

首次克隆后应通过 `mise` 使用仓库声明的运行时：

```bash
mise install
mise run setup
mise exec -- npm run ebook:upload path/to/book.pdf -- --dry-run
```

`--dry-run` 只做 preflight，不创建 Release。非 dry-run 上传始终创建 Draft，命令不提供绕过候选审批的正式发布开关。输出会包含：

- 书名、索书号、PDF 声明版次；
- 内容提要摘要；
- `xmp:CreateDate`、`editionDate`；
- 正式 tag、正式 PDF 文件名、临时 ingest tag；
- 版次校验结果；
- 本地和远程重复检查结果。

`--allow-edition-skip` 默认不要使用。确需跳版时，本地脚本会把 `Allow-Edition-Skip: true` 写入临时 Release notes，ingest workflow 再据此放行；没有该标记时 CI 仍按不跳版规则失败。

本地上传命令与 GitHub 候选入库验证都会读取发行策略，并在创建正式 Release
或网站内容前拒绝“不上架”书目。不要仅依靠操作约定维护本地专用书目。

## 必填 PDF XMP 字段

| 含义 | XMP 字段 | 规则 |
|---|---|---|
| 索书号 | `dc:identifier` | 必须符合索书号正则，且分类号存在 |
| 主标题 | `dc:title` | 非空 |
| 版次 | `prism:bookEdition` | 正整数，且必须符合仓库预期版次 |
| 内容提要 | `dc:description` | 非空，不得为明显占位文本 |
| PDF 创建日期 | `xmp:CreateDate` | 用于生成 `editionDate = YYYY-MM` |

`dc:creator` 不再必填；缺失时前端隐藏作者栏。
`dc:language` 不再必填；缺失时系统默认 `zh-CN`，前端默认不展示语言。

## 可选 PDF XMP 字段

| 含义 | XMP 字段或 PDF Info 键 |
|---|---|
| 作者、编者、整理者 | `dc:creator` |
| 语言 | `dc:language` |
| 副标题 | `prism:subtitle` |
| 标签 | `dc:subject` |
| 丛书 | `prism:publicationName` |
| PDF 内部卷号 | `prism:volume` |
| 出版者 | `dc:publisher` |
| 来源 | `dc:source` |
| 权利说明 | `dc:rights` |
| 权利说明 URL | `xmpRights:WebStatement` |
| Z-Library 页面 URL | `prism:url`（LaTeX helper 中为 `zlibrary-url`，最终写入 `pdfurl`） |
| 总册数 | `/EbookTotalVolumes` |

LaTeX 源码可以使用项目自己的宏名，但最终写入 PDF XMP 时必须映射到标准字段，例如 `dc:identifier`、`dc:title`、`prism:bookEdition`、`dc:description`。

副标题在完成 Unicode NFC 规范化和首尾空白清理后原样进入生成数据及网页。
导入流程和前端不得自动添加、删除或替换括号等标点；需要括号时，应直接在
PDF 的 `prism:subtitle` 中填写完整括号。

项目提供了一个可直接放入 LaTeX 工程的元数据模块：

```txt
docs/latex/culturalsimmer-ebook-metadata.sty
```

使用时把该文件复制到 LaTeX 工程目录，正文前调用：

```tex
\usepackage{culturalsimmer-ebook-metadata}

\EbookMetadata{
  id = F-1-1,
  title = 政治经济学基础知识,
  subtitle = 资本主义部分,
  author = 《政治经济学基础知识》编写组,
  edition = 1,
  volume = 1,
  total-volumes = 1,
  description = 系统介绍资本主义政治经济学的基础知识。,
  keywords = {政治经济学,资本主义},
  language = zh-CN,
  series = 青年自学丛书,
  zlibrary-url = https://z-library.sk/book/...
}
```

## 版次校验规则

导入前会同时读取 `src/content/books/{bookId}.md` 中的 `editions[]` 和私有删除台账。

- 新书没有历史记录时，预期版次为 `1`。
- 已有或已删除的历史记录存在时，预期版次为历史最大 `edition + 1`。
- PDF 声明的 `prism:bookEdition` 等于预期版次才通过。
- 重复版次永远失败。
- 默认不允许跳版。
- 本地上传可传 `--allow-edition-skip` 允许跳版，但仍会显示警告。

示例输出：

```txt
PDF 声明版次：2
公开记录及私有台账中的历史最高版次：1
脚本预期版次：2
版次校验：通过
```

失败示例：

```txt
PDF 声明版次：2
公开记录及私有台账中的历史最高版次：2
脚本预期版次：3
版次校验：失败，该版次已存在，应为第 3 版
```

## 候选与正式导入流程

```text
本地脚本创建 Draft ingest-* Release
  -> Ebook Candidate preview 下载并锁定唯一 PDF
  -> 读取并校验 PDF XMP 元数据
  -> 校验 PDF 版次是否等于仓库预期版次
  -> 查找同一书目中小于当前版次的最大历史版次
  -> 下载旧版快照或 PDF，生成当前快照和结构化 changelog
  -> 生成 Markdown、manifest、封面、书脊、目录和阅读数据
  -> 按候选书目数据重建网站更新归档
  -> 合并该书各版更新日志并生成单书总更新日志
  -> 运行检查、测试和生产构建并部署 Access 保护候选站
  -> 人工核对候选站并在 ebook-production Environment 批准
  -> 重新校验 PDF、Draft Release、源提交和候选锁
  -> 创建正式 Release 并上传 PDF、快照、changelog
  -> 读取 GitHub Release asset digest 写入 manifest
  -> 上传最终 manifest
  -> 提交生成文件到 main
  -> 生产站部署成功后删除 Draft Release 和候选预览
  -> main push 触发 Cloudflare Pages 主站和 GitHub Pages 备份部署
```

`Ebook Candidate` workflow 使用全局并发锁，避免多个候选或晋级同时处理。正常发布后不会即时广播；QQ 与 ntfy 每日定时读取公开 feed。

候选生成若修正了标题、副标题或其他会进入历史更新文字的书目字段，预览与晋级
都会在完整验证前重建网站更新归档。归档检查仍保持只读门禁；不得通过跳过
`updates:archive:check` 发布过期归档。

入库前的统一验证入口为 `npm run verify`。该命令在测试和数据校验通过后执行
“构建、字体子集化、再次构建”，确保构建期数据中的实际用字进入 WOFF2。
Pull Request、正式入库与部署均执行同一入口。

更新日志只比较最终 PDF 的规范化可见内容，不比较 Git、LaTeX 源码或 PDF 二进制。完整规则、JSON schema、Release Markdown 和本地重建命令见 [电子书版本更新日志规范](release-changelog-conventions.md)。差异生成失败时 workflow 会中止，不会发布看似正常的空日志。

生产构建会生成 `src/data/changelogs/{bookId}.md`。书末检查更新二维码应指向 `https://fulinte.pages.dev/CulturalSimmer/check/?bookId={bookId}&edition={edition}`；页面用仓库中的书目数据判断是否存在新版，并链接到最新版详情页和该书总更新日志。

书籍勘误二维码应指向 `https://fulinte.pages.dev/CulturalSimmer/errata/?bookId={bookId}&edition={edition}`，不得直接链接外部表单。网站仅对最新版打开详情页中的 Tally 表单，旧版统一转到检查更新页面。详情页用一次性 `errata=1` 查询参数打开表单，并在渲染时立即从地址栏删除；因此整页刷新不会重复打开表单。

## Markdown 书目记录

Markdown 是书目级索引。版次统一记录在 `editions[]` 中：

```yaml
---
id: F-1-1
title: 政治经济学基础知识
subtitle: 资本主义部分
description: 系统介绍……
author: 《政治经济学基础知识》编写组
language: zh-CN
zlibraryUrl: https://z-library.sk/book/...
editions:
  - edition: 1
    editionDate: "2026-06"
    releaseTag: F-1-1_v1
    manifest: src/data/manifests/F-1-1_v1.json
  - edition: 2
    editionDate: "2026-07"
    releaseTag: F-1-1_v2
    manifest: src/data/manifests/F-1-1_v2.json
---
```

当前版不单独存冗余字段；系统自动取 `editions[].edition` 最大值作为默认展示和下载版本。

## manifest

每个版本都有独立 manifest：

```txt
src/data/manifests/F-1-1_v1.json
src/data/manifests/F-1-1_v2.json
```

manifest 是版本文件事实记录，包含 `bookId`、`title`、`edition`、`editionDate`、`pdfCreateDate`、`description`、`creator`、`language`、`releaseTag`、`pdfFilename`、`downloadUrl`、`githubAssetDigest`、`bytes`、`pageCount`、`wordCount`、`contentSnapshotFilename`、`changelogFilename` 和 `changelogSummary` 等字段。

GitHub Release asset digest 由 GitHub 提供，系统读取并记录；不要求人工计算 SHA，也不在前台展示。

## 前端展示

详情页只展示读者关心的信息：

- 卷册：`上册`、`中册`、`下册` 或 `第 n 册`；
- 页数、字数、文件大小；
- `YYYY 年 M 月第 n 版`；
- 内部书号，如 `F-1-1`；
- 内容提要。

详情页不展示 digest、releaseTag、downloadUrl、pdfFilename、manifest path、Git tag、GitHub asset id 等系统字段。
