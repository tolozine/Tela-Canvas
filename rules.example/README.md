# 自定义业务规则包（可选插件）

本开源框架默认**不内置任何私有品牌规则或参考资产**。如需接入你自己的产品规范、分镜脚本库、原图防污染清单或 Python 质检脚本，可按如下方式挂载：

1. 将本目录复制为项目根目录下的 `rules/`（该目录已被 `.gitignore` 忽略，不会被提交到 Git）；或通过环境变量 `TELA_RULES_DIR=/path/to/your/rules` 指定外部路径。
2. 按需编辑 `rules/rulepack.json`：
   - `scriptsDir`：Markdown 分镜/策划案脚本目录（广告工作台会自动出现「规则库」一键导入菜单）。
   - `visualRefsDir` & `manifestPath`：参考图目录及资产防污染清单（支持按文件名与 SHA-256 拦截禁止直传的原图，并提供一键替换为干净裁切版）。
   - `contextDocs` / `reviewDocs`：自动注入给 AI 修改助手与独立视觉审核官的规范文档。
   - `validatorScript` / `videoQcScript`：可选的 Python 校验脚本与视频质检脚本。
3. 未放置 `rules/rulepack.json` 时，框架完全独立运行，不会报错。
