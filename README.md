# Tela Canvas Studio

一个面向 AI 商业广告与短视频制作的**本地无限画布 + 六阶段广告工作台**（支持 macOS / Windows），内置 Node.js 本地服务、多云端模型接入、四母版一致性锁定、全阶段 AI 修改助手与可插拔业务规则引擎。

> 本仓库仅开源通用框架代码，**不包含任何私有业务规则、参考资产、模型接入地址或 API Key**。

## 界面预览

### 无限画布 · 节点式编排与画布助手
支持自由连接文本设定、参考素材、生图卡片与视频生成卡片，单卡独立运行、一键流程整理（`L`）与右侧画布助手协同创作：

![无限画布与节点式工作流](docs/screenshots/01-infinite-canvas.png)

### 六阶段广告工作台全流程

#### 1. 广告策划（策划案导入 / 限制边界 / 助手拆分）
![阶段 1：广告策划](docs/screenshots/02-ad-stage1-brief.png)

#### 2. 分镜（时间轴排时 / 拆分合并）
![阶段 2：分镜](docs/screenshots/03-ad-stage2-storyboard.png)

#### 3. 分镜提示词 & AI 修改助手（支持自由切换对话模型）
![阶段 3：分镜提示词与 AI 修改助手](docs/screenshots/04-ad-stage3-prompts-assistant.png)

#### 4. 母版锁定（角色 / 产品 / 环境 / 风格四母版一致性约束）
![阶段 4：母版锁定](docs/screenshots/05-ad-stage4-masters.png)

#### 5. 图片生成（锁定母版自动继承 / 候选对比 / 独立视觉审核）
![阶段 5：图片生成](docs/screenshots/06-ad-stage5-images.png)

#### 6. 视频生成（多镜头分镜图 + 音视频参考，支持 HappyWan 最长 45 秒）
![阶段 6：视频生成](docs/screenshots/07-ad-stage6-video.png)

## 核心能力

- **无限画布与节点编排**
  - 支持文本设定、参考素材（图/视频/音频）、生图卡片、视频生成卡片自由连线与单独执行。
  - 支持**一键节点整理**（按流程拓扑 / 按分类网格，快捷键 `L`）、全局适配视图（`F`）与撤销重做（`Cmd/Ctrl + Z`）。
  - 独立**项目列表管理页**：自动提取项目封面图，支持搜索、筛选、排序、重命名、复制、导出 JSON 与批量删除。
- **六阶段广告工作台**
  1. **广告策划**：支持导入完整 Word / Excel / Markdown 策划案（自动提取标题、需求、卖点、受众、限制边界、参考图清单与分镜）或交给 AI 助手拆分。
  2. **分镜**：可视化时间轴排时、拆分/合并镜头、连续排时与均分时长。
  3. **分镜提示词**：双栏提示词编辑、参考图边界展示与规则前检。
  4. **母版锁定**：在批量出图前生成并锁定「角色 / 产品 / 环境 / 风格」4 套母版，批量分镜自动注入锁定母版保持一致性。
  5. **图片生成**：按策划画幅（9:16 / 16:9 / 1:1）批量或单镜出图、候选图对比选定、删除与独立视觉审核。
  6. **视频生成**：汇总分镜选定图、参考视频与音频提交整片生成（支持 HappyWan 最长 45 秒多模态参考）。
  - 全程配备右侧 **「AI 修改助手」**：可自由切换对话模型，针对当前阶段输出结构化修改补丁并支持一键应用与撤销。
- **统一模型与多平台接入**
  - 生图 / 视频平台：OpenAI 兼容中转、千问 HappyWan / Wan 3.0（DashScope，支持最长 45 秒与自动临时 OSS 上传）、火山方舟（Seedream / Seedance）、可灵 AI、Google Gemini / Imagen / Veo、MiniMax 海螺、fal.ai、自定义 HTTP、本地 ComfyUI。
  - 对话模型：统一在「模型与接入 → 对话模型 · AI 助手」管理，支持 OpenAI Chat / Responses、Gemini、Anthropic 以及本机 LM Studio / Ollama 自动发现。
- **可插拔规则引擎（可选）**
  - 支持通过 `rules/rulepack.json`（或环境变量 `TELA_RULES_DIR`）挂载团队私有规范、脚本库、原图防污染清单与 Python 质检脚本；参见 [`rules.example/`](rules.example/README.md)。
- **跨设备可移植存储**
  - 所有上传素材与生成结果均使用相对路径保存在 `data/` 目录，换电脑或跨 macOS / Windows 迁移后历史项目可直接打开。

## 快速开始

### 环境要求
- **Node.js v20+**（必需）
- **ffmpeg / ffprobe**（可选，用于视频时长/尺寸探测、多段拼接成片与视频质检）
- **Python 3**（可选，仅在使用自定义规则校验或视频 QC 脚本时需要）

### 安装与启动

```bash
git clone https://github.com/tolozine/Tela-Canvas.git
cd Tela-Canvas
npm ci
npm run build
npm start
```

启动后在浏览器访问：`http://127.0.0.1:5178/`

也可以直接双击根目录启动脚本：
- **macOS**：`启动Tela工作台.command`
- **Windows**：`启动Tela工作台.bat`

### 首次使用配置模型
1. 点击右上角 **「模型与接入」**。
2. 在 **「云端生图 / 视频 API」** 添加你自己的生图和视频平台地址与 API Key。
3. 在 **「对话模型 · AI 助手」** 添加你的大语言模型服务（或启动本机 Ollama / LM Studio）。
4. 所有密钥仅保存在你本地的 `data/` 目录（已在 `.gitignore` 中排除），不会上传。

## 挂载自定义规则包（可选）

参考 [`rules.example/README.md`](rules.example/README.md)，将你的私有规则目录放在 `./rules/`（已被 `.gitignore` 忽略）或设置环境变量：

```bash
TELA_RULES_DIR=/path/to/your-private-rules npm start
```

## 开发调试

```bash
# 终端 1：启动本地后端
npm run server

# 终端 2：启动 Vite 前端热更新
npm run dev
```

## License

[MIT](LICENSE)
