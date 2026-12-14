# Weftcanvas 纬线

把提示词、参考、分镜和成片铺在一张无限画布上。Weftcanvas 是本地优先的开源 AI 工作台：你可以不登录就整理项目、连接节点和探索示例，再按需接入自己的模型服务。

[![CI](https://github.com/study666-creme/weftcanvas/actions/workflows/ci.yml/badge.svg)](https://github.com/study666-creme/weftcanvas/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

[快速开始](#快速开始) · [工作室导览](docs/STUDIO-TOUR.md) · [连接中转站](docs/CONNECTING-RELAYS.md) · [Docker 自托管](docs/DEPLOYING.md) · [托管体验](https://canvas.prompt-hubs.com)

[![Weftcanvas 星轨预设：观测日志、参考图和分镜连在《追光档案》的同一张画布上](docs/screenshots/canvas-orbit-v8.webp)](docs/STUDIO-TOUR.md#同一张画布不同的质感)

_星轨预设与《追光档案》，开源版实拍。示例可以在本地打开和编辑，不是概念图。托管版的账号集成、钱包、社区和专属登录片不随本仓库分发。_

## 从一份工程开始

在本地首页的「发现灵感 → 推荐」打开任一个示例，或下载 ZIP，在项目库选择「导入」。完整备份包含画布结构和原始图片，作为新项目恢复；不会运行模型，不需要 Key。

| [《海上末班车》工程 ZIP](apps/web/public/examples/coast.weftcanvas-backup.zip) | [《追光档案》工程 ZIP](apps/web/public/examples/orbit.weftcanvas-backup.zip) |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| ![橙色沿海列车，海上末班车封面](apps/web/public/examples/coast.webp)           | ![日食边缘的冷金色光带，追光档案封面](apps/web/public/examples/orbit.webp)   |
| 用叙事、色彩参考、分镜和声画指示串起一个短片。                                 | 从信号形态、日食、极光到蓝色行星，串成一份视觉研究。                         |

## 一间工作室，两种创作路径

| [直出工作台](docs/STUDIO-TOUR.md#工作台与画布)                   | [无限画布](docs/STUDIO-TOUR.md#同一张画布不同的质感)                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| ![石墨夜间的直出工作台](docs/screenshots/workbench-dark-v8.webp) | ![石墨日间的沿海短片分镜画布](docs/screenshots/canvas-light-v8.webp) |
| 快速写一段提示词，在图片、视频、音频之间切换。                   | 用节点和连线保留来路，生成、分组、回看，把素材交给下一步。           |

## 登录与工作室主页

| [工作室主页](docs/STUDIO-TOUR.md#入口与灵感)                     | [新版电影式登录](docs/STUDIO-TOUR.md#入口与灵感)                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| ![工作室主页与两份离线示例](docs/screenshots/home-light-v8.webp) | ![夜间登录页，表单与日冕镜头融在同一画面](docs/screenshots/login-dark-v8.webp) |
| 写提示词、打开示例或进入最近的项目不用先登录。                   | 账号表单融入画面；可以暂停、换片、看全片，再返回原来的表单。                   |

- **外观可以成套切，也可以逐项换。** 石墨是克制明暗，鸢尾是低饱和紫，另有月岩、墨黑、素陶和糖彩。星轨不只是换色：斜角节点、舷窗界面、随镜头缩放的星图、航迹连线、彗尾、星标和星蚀生成反馈独立成套。[看配色与样式对比](docs/STUDIO-TOUR.md#同一张画布不同的质感)。
- **先整理，再生成。** 文本、图像、视频、音频与 3D 导演台节点可以在同一项目编排；资产和提示词可以拖入画布。选择已有模型和参考后再执行，编辑不会自动触发生成。
- **不用依赖云端才能打开作品。** 本地项目结构保存在 localStorage，素材保存在 IndexedDB。完整备份 ZIP 可以带走素材；单独的项目 JSON 只带结构与引用。[备份与恢复](docs/LOCAL-PROJECTS.md)。
- **高密度也保持可编辑。** 平移、缩放时按视口管理连线与媒体预览，指针和交互反馈尽量避免整张画布重绘。支持系统减少动态效果；实测随设备、刷新率、项目规模而变，不保证固定帧率。

## 快速开始

### 本地体验（不需要数据库）

需要 Node.js 22 LTS 与仓库 `packageManager` 指定的 pnpm 版本。

```bash
git clone https://github.com/study666-creme/weftcanvas.git
cd weftcanvas
corepack enable
pnpm install --frozen-lockfile
pnpm dev:web
```

打开 [http://127.0.0.1:4173](http://127.0.0.1:4173) 后，先打开示例或新建画布。单机创作不要求登录。开源版登录页使用随应用提供的三支原创无声星轨短片；偏好减少动态效果或连接较慢时，默认显示静帧。

### 连接自己的模型服务

1. 在画布的「设置 → API 配置」新增地址和 Key，选择 OpenAI 兼容或 Gemini 原生协议，拉取模型。
2. 在节点生成面板选模型。未识别的模型可手动标注模态；认证、端点、参数、取回路径和轮询差异可用高级协议配置。
3. BYOK 请求由浏览器发送到你配置的上游。上游必须允许 CORS，列出模型不等于模型可执行。先按 [连接指南](docs/CONNECTING-RELAYS.md) 验证，再发真实生成请求。

Key 存在当前浏览器的 localStorage，不随项目导出，不会发送给 Weftcanvas API；只在调用时发给用户配置的服务。请不要在公用浏览器保存 Key。解析自检处理粘贴的 JSON；测试请求会向上游真实发请求，可能计费。

### Docker 自托管

```bash
{ echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)"; \
  echo "IDENTITY_SESSION_SECRET=$(openssl rand -hex 32)"; } > .env
docker compose up --build -d
```

打开 [http://127.0.0.1:8080](http://127.0.0.1:8080)。本地 PostgreSQL 支持自托管账号、云项目和持久化任务。服务端生成还要配置 **模型目录与 worker**；不会自动接入托管实例。反向代理、数据卷、更新和生产注意事项见 [部署指南](docs/DEPLOYING.md)。

## 开源范围

| 随本仓库提供                                                                                                   | 不随本仓库提供                                                           |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 画布与直出工作台、本地项目与素材、完整备份、BYOK 配置、3D 导演台。                                             | 托管实例的会员、兑换码、共享钱包、图片与卡片社区、私有模型映射。         |
| 可选的 API / PostgreSQL、已配置的持久化生成 worker、自托管成片与创作流程发布。                                 | 托管站运营流水线、私有 Agent 提示词或知识库、第三方模型账号与额度。      |
| 自托管运营控制台，以及 [Agent 连接器](docs/AGENT-CONNECTORS.md) 和 [插件 SDK](packages/plugin-sdk/README.md)。 | 不承诺所有上游、模型或第三方插件开箱即用。连接器需单独安装、配置和验收。 |

自托管的 [运营控制台](docs/STUDIO-TOUR.md#自托管控制台) 覆盖概览、用户、任务、模型覆盖及公告。可选的 [上游目录契约](docs/UPSTREAM-CONTRACT.md) 声明参数、价格和可用性，不等同于实跑验证。自托管作品只在对应站点发布；详见 [成片与流程](docs/VIDEO-SHOWCASE.md)。

## 开发与贡献

```bash
pnpm dev          # Web :4173 · API :8787
pnpm dev:agent    # 可选本地 Agent :8790
pnpm typecheck
pnpm test
pnpm test:e2e
```

[文档索引](docs/README.md) · [变更记录](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md)

MIT 许可允许修改、再分发及闭源商用，须保留版权与许可声明。项目独立实现；素材来源和第三方许可见 [PROVENANCE.md](PROVENANCE.md) 与 [NOTICE.md](NOTICE.md)。

交流：QQ 群 **743378399**。安全问题私下发至 **2705367723@qq.com**（[安全政策](SECURITY.md)）。
