import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT_DIR, UPLOADS_DIR, getProject, saveProject, ensureDataDirs } from './storage.mjs';
import { fileToDataUrl, mediaUrlForPath, probeMedia, resolveSafeMediaPath, toPortableMediaPath } from './media.mjs';
import { callLlm } from './llm.mjs';

const execFileAsync = promisify(execFile);

export const RULES_ROOT = process.env.TELA_RULES_DIR
  ? path.resolve(process.env.TELA_RULES_DIR)
  : path.join(ROOT_DIR, 'rules');

const RULEPACK_PATH = path.join(RULES_ROOT, 'rulepack.json');

const DEFAULT_META_WORKFLOW_PHRASES = [
  '首张确定人物',
  '后续图片沿用该参考图',
  '按原运镜阶段保持透视一致',
  '同一连续同步镜头的其他关键帧采用'
];

const RAW_COORD_RE = /(?:X[+-]\d|Y[+-]\d|x≈|y≈|z≈|离地\s*\d|f\/\d(?:\.\d)?|后退约\s*\d+cm|偏西\s*\d+°|朝西北\s*\d+°)/;
const INLINE_NEGATIVE_RE = /避免[^。]{8,}/;
const PLACEHOLDER_RE = /\b(?:TODO|TBD|FIXME)\b|待填写|待确认|待补充|\{\{[^}]+\}\}/i;

let cachedRulePack = undefined;
let cachedManifest = null;
let cachedRulePrompt = null;

function loadRulePackSync() {
  if (cachedRulePack !== undefined) return cachedRulePack;
  try {
    if (!fs.existsSync(RULEPACK_PATH)) {
      cachedRulePack = null;
      return null;
    }
    const raw = JSON.parse(fs.readFileSync(RULEPACK_PATH, 'utf8'));
    const resolveSub = (rel) => (rel ? path.resolve(RULES_ROOT, rel) : '');
    cachedRulePack = {
      name: raw.name || 'Local Rule Pack',
      intro: raw.intro || '',
      visualRefsRoot: resolveSub(raw.visualRefsDir || 'visual_references'),
      scriptsDir: resolveSub(raw.scriptsDir || 'scripts'),
      toolsDir: resolveSub(raw.toolsDir || 'tools'),
      manifestPath: resolveSub(raw.manifestPath || path.join(raw.visualRefsDir || 'visual_references', 'manifest.json')),
      contextDocs: Array.isArray(raw.contextDocs) ? raw.contextDocs : [],
      reviewDocs: Array.isArray(raw.reviewDocs) ? raw.reviewDocs : [],
      reviewIntro: raw.reviewIntro || '',
      validatorScript: raw.validatorScript || '',
      videoQcScript: raw.videoQcScript || 'video_qc.py',
      metaWorkflowPhrases: Array.isArray(raw.metaWorkflowPhrases)
        ? [...DEFAULT_META_WORKFLOW_PHRASES, ...raw.metaWorkflowPhrases]
        : DEFAULT_META_WORKFLOW_PHRASES,
      requiredStructureGroups: Array.isArray(raw.requiredStructureGroups) ? raw.requiredStructureGroups : [],
      requiredStructureError: raw.requiredStructureError || '',
      actingDisallowedTerms: Array.isArray(raw.actingDisallowedTerms) ? raw.actingDisallowedTerms : [],
      actingBlockedFilePattern: raw.actingBlockedFilePattern ? new RegExp(raw.actingBlockedFilePattern, 'i') : null,
      masterDefaultRefIds: raw.masterDefaultRefIds || {}
    };
    return cachedRulePack;
  } catch {
    cachedRulePack = null;
    return null;
  }
}

export function rulesAvailable() {
  const pack = loadRulePackSync();
  return Boolean(pack && pack.scriptsDir && fs.existsSync(pack.scriptsDir));
}

export async function loadManifest() {
  if (cachedManifest) return cachedManifest;
  const pack = loadRulePackSync();
  if (!pack?.manifestPath) return null;
  try {
    const raw = await fsp.readFile(pack.manifestPath, 'utf8');
    cachedManifest = JSON.parse(raw);
    return cachedManifest;
  } catch {
    return null;
  }
}

async function readRuleDoc(relPath, maxChars = 4000) {
  if (!relPath) return '';
  try {
    const full = path.resolve(RULES_ROOT, relPath);
    if (!full.startsWith(path.resolve(RULES_ROOT) + path.sep)) return '';
    const text = await fsp.readFile(full, 'utf8');
    return text.trim().slice(0, maxChars);
  } catch {
    return '';
  }
}

export async function getRulesSystemContext() {
  if (cachedRulePrompt !== null) return cachedRulePrompt;
  const pack = loadRulePackSync();
  if (!pack) {
    cachedRulePrompt = '';
    return '';
  }
  const sections = [];
  for (const doc of pack.contextDocs) {
    const content = await readRuleDoc(doc.path, doc.maxChars || 3200);
    if (content) sections.push(`### ${doc.title || path.basename(doc.path)}\n${content}`);
  }
  cachedRulePrompt = sections.length
    ? [
        `【本地制作规范（${pack.name}）】`,
        pack.intro || '策划、分镜、提示词、改图、视频规划与审核请严格遵守以下本地规范：',
        ...sections
      ].join('\n\n')
    : '';
  return cachedRulePrompt;
}

export async function listRuleLibrary() {
  const pack = loadRulePackSync();
  if (!pack || !rulesAvailable()) {
    return { available: false, scripts: [], manifestSummary: null };
  }
  const files = await fsp.readdir(pack.scriptsDir).catch(() => []);
  const scripts = [];
  for (const f of files.sort()) {
    if (!f.endsWith('.md') || f.startsWith('._')) continue;
    const full = path.join(pack.scriptsDir, f);
    const text = await fsp.readFile(full, 'utf8').catch(() => '');
    const spec = extractShotSpecJson(text);
    const h1 = text.match(/^#\s+(.+)$/m)?.[1] || f.replace(/\.md$/i, '');
    scripts.push({
      fileName: f,
      episodeId: spec?.episode_id || f.match(/^(\d+)/)?.[1] || '',
      title: spec?.title || h1.split(/[｜|]/)[0].trim(),
      duration: spec?.duration_s || 0,
      ratio: spec?.aspect_ratio || '9:16',
      shotCount: spec?.shots?.length || 0,
      hasShotSpec: Boolean(spec)
    });
  }
  const manifest = await loadManifest();
  return {
    available: true,
    scripts,
    manifestSummary: manifest
      ? {
          appVersion: manifest.app_version,
          phoneModel: manifest.phone?.model,
          forbiddenRawCount: Object.keys(manifest.forbidden_raw_uploads || {}).length,
          cleanRefCount: (manifest.assets || []).filter((a) => a.upload_allowed).length,
          blockedRefCount: (manifest.assets || []).filter((a) => !a.upload_allowed).length
        }
      : null
  };
}

export function extractShotSpecJson(text) {
  const m = text.match(/<!--\s*SHOT_SPEC_BEGIN\s*-->([\s\S]*?)<!--\s*SHOT_SPEC_END\s*-->/);
  if (!m) return null;
  const code = m[1].match(/```json\s*(\{[\s\S]*?\})\s*```/i);
  if (!code) return null;
  try {
    return JSON.parse(code[1]);
  } catch {
    return null;
  }
}

function extractSections(text, beginMarker, endMarker) {
  const re = new RegExp(
    beginMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([\\s\\S]*?)' + endMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    'g'
  );
  return [...text.matchAll(re)].map((m) => m[1]);
}

export function parseStructuredPrompts(text) {
  const keyframePrompts = new Map();
  const keyframeNegatives = new Map();
  const videoPrompts = new Map();

  // Keyframe prompts: **S01 · ...**\n\n> prompt
  const kfBlocks = extractSections(text, '<!-- KEYFRAME_PROMPTS_BEGIN -->', '<!-- KEYFRAME_PROMPTS_END -->');
  for (const block of kfBlocks) {
    const negMatch = block.match(/负向排除词[^：:\n]*[：:]\s*`?([^\n`]+)`?/);
    const blockNeg = negMatch ? negMatch[1].trim() : '';
    const matches = [...block.matchAll(/\*\*(S\d+[A-Z]?)\s*[·|｜\-]\s*([^*]+)\*\*\s*\n+(?:>\s*([^\n]+(?:\n>\s*[^\n]+)*))/g)];
    for (const m of matches) {
      const sid = m[1].toUpperCase();
      const prompt = m[3]
        .split('\n')
        .map((l) => l.replace(/^>\s*/, '').trim())
        .filter(Boolean)
        .join('\n');
      if (prompt) keyframePrompts.set(sid, prompt);
      if (blockNeg) keyframeNegatives.set(sid, blockNeg);
    }
  }

  // Video prompts: either bullet `- **S03A ...**：`...`` OR heading `#### S01 ...` followed by `> ...`
  const vidBlocks = extractSections(text, '<!-- VIDEO_PROMPTS_BEGIN -->', '<!-- VIDEO_PROMPTS_END -->');
  for (const block of vidBlocks) {
    const lines = block.split('\n');
    let matchedBullet = false;
    for (const raw of lines) {
      const s = raw.trim();
      const bm = s.match(/^-\s+\*\*(S\d+[A-Z]?)(?![A-Z0-9_])[^*]*\*\*\s*[：:]\s*(.+)$/);
      if (bm) {
        matchedBullet = true;
        const sid = bm[1].toUpperCase();
        const body = bm[2].trim();
        const cm = body.match(/`([^`]+)`/);
        videoPrompts.set(sid, (cm ? cm[1] : body).trim());
      }
    }
    if (matchedBullet) continue;
    let currentSid = null;
    let quoteLines = [];
    for (const raw of lines) {
      const s = raw.trim();
      const hm = s.match(/^#{3,4}\s+(S\d+[A-Z]?)(?![A-Z0-9_])/);
      if (hm) {
        if (currentSid && quoteLines.length) videoPrompts.set(currentSid, quoteLines.join(' ').trim());
        currentSid = hm[1].toUpperCase();
        quoteLines = [];
      } else if (currentSid && s.startsWith('>')) {
        quoteLines.push(s.replace(/^>\s*/, '').trim());
      }
    }
    if (currentSid && quoteLines.length) videoPrompts.set(currentSid, quoteLines.join(' ').trim());
  }

  // Master frames (4 templates: Cast, Product, Environment, Style)
  const masterFrames = [];
  const masterRoomPromptMatch = text.match(/>\s*\*\*MASTER_ROOM_TV[^*\n]*\*\*\s*\n((?:>\s*[^\n]+\n?)+)/);
  const masterCastDescMatch = text.match(/\*\*`MASTER_CAST`[^*\n]*\*\*[：:]\s*([^\n]+)/);
  const masterRoomDescMatch = text.match(/\*\*`MASTER_ROOM_TV`[^*\n]*\*\*[：:]\s*([^\n]+)/);
  const castRowMatch = text.match(/\|\s*人物锁定\s*\|\s*([^|\n]+)\|/);
  const productRowMatch = text.match(/\|\s*产品硬件真值\s*\|\s*([^|\n]+)\|/);
  const spaceRowMatch = text.match(/\|\s*空间锁定\s*\|\s*([^|\n]+)\|/);
  const colorRowMatch = text.match(/\|\s*色彩与曝光\s*\|\s*([^|\n]+)\|/);

  masterFrames.push({
    id: 'MASTER_CAST',
    category: 'cast',
    title: '角色母版 (MASTER_CAST)',
    injectMode: 'auto',
    prompt: (
      masterCastDescMatch?.[1] ||
      (castRowMatch ? `9:16 竖屏写实美式商业电影人物定妆母图，正面/半侧面清晰展示主角面貌、发型、穿搭与手持道具，统一锁定后续所有分镜的演员身份：${castRowMatch[1]}` : '') ||
      '9:16 竖屏写实美式商业电影双人定妆母图，统一锁定主角五官、年龄、发型、服饰配色与手持道具，自然写实肤质与柔光。'
    ).replace(/[`*]/g, '').trim(),
    refIds: [],
    refs: [],
    lockedNodeId: ''
  });

  const pack = loadRulePackSync();
  const defaultRefs = pack?.masterDefaultRefIds || {};

  masterFrames.push({
    id: 'MASTER_PRODUCT',
    category: 'product',
    title: '产品母版 (MASTER_PRODUCT)',
    injectMode: 'auto',
    prompt: (
      productRowMatch
        ? `9:16 竖屏写实商业产品细节与正面结构母图，严格锁定产品外观真值：${productRowMatch[1]}。清晰展示产品比例、材质、标志性结构与光线质感，无多余文字水印。`
        : '9:16 竖屏写实商业产品标准外观母图，清晰锁定产品比例、材质、细节结构与标志性部件，作为全片产品外观基准。'
    ).replace(/[`*]/g, '').trim(),
    refIds: Array.isArray(defaultRefs.MASTER_PRODUCT) ? defaultRefs.MASTER_PRODUCT : [],
    refs: [],
    lockedNodeId: ''
  });

  const rawRoomPrompt = masterRoomPromptMatch
    ? masterRoomPromptMatch[1]
        .split('\n')
        .map((l) => l.replace(/^>\s*/, '').trim())
        .filter(Boolean)
        .join('\n')
    : masterRoomDescMatch?.[1]?.replace(/[`*]/g, '').trim() ||
      (spaceRowMatch
        ? `9:16 竖屏写实电影固定机位环境全景母图，统一锁定空间布局、墙面材质、家具位置与恒定基础灯光：${spaceRowMatch[1]}`
        : '');

  masterFrames.push({
    id: 'MASTER_ROOM_TV',
    category: 'environment',
    title: '环境母版 (MASTER_ROOM_TV)',
    injectMode: 'auto',
    prompt: rawRoomPrompt || '9:16 竖屏写实电影固定机位场景空间全景母图，锁定房间墙面材质、家具布局、机位透视与恒定基础环境光。',
    refIds: Array.isArray(defaultRefs.MASTER_ROOM_TV) ? defaultRefs.MASTER_ROOM_TV : [],
    refs: [],
    lockedNodeId: ''
  });

  masterFrames.push({
    id: 'MASTER_STYLE',
    category: 'style',
    title: '风格母版 (MASTER_STYLE)',
    injectMode: 'auto',
    prompt: (
      colorRowMatch
        ? `9:16 竖屏写实商业电影视觉风格与影调基准帧，锁定全片色彩科学、对比度、镜头电影质感与光线氛围：${colorRowMatch[1]}。写实商业广告摄影质感，35mm 电影镜头自然景深，高光柔和不溢出，暗部保留细节层次。`
        : '9:16 竖屏高端商业广告电影视觉风格基准帧，锁定全片统一色调、光影对比度、胶片级微颗粒、自然景深与高端写实摄影质感。'
    ).replace(/[`*]/g, '').trim(),
    refIds: Array.isArray(defaultRefs.MASTER_STYLE) ? defaultRefs.MASTER_STYLE : [],
    refs: [],
    lockedNodeId: ''
  });

  return { keyframePrompts, keyframeNegatives, videoPrompts, masterFrames };
}

async function ingestLocalRuleImage(absFilePath, displayName) {
  await ensureDataDirs();
  const safeResolved = path.resolve(absFilePath);
  if (!safeResolved.startsWith(path.resolve(RULES_ROOT) + path.sep)) {
    throw new Error('参考图路径超出 rules 目录范围');
  }
  const buf = await fsp.readFile(safeResolved);
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
  const baseName = path.basename(displayName || safeResolved);
  const ext = path.extname(baseName) || '.png';
  const stem = path.basename(baseName, ext).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 60);
  const storedName = `rule-${hash}-${stem}${ext}`;
  const destPath = path.join(UPLOADS_DIR, storedName);
  if (!fs.existsSync(destPath)) {
    await fsp.writeFile(destPath, buf);
  }
  const meta = await probeMedia(destPath);
  const portablePath = toPortableMediaPath(destPath);
  return {
    fileName: baseName,
    filePath: portablePath,
    url: mediaUrlForPath(portablePath),
    kind: meta.kind === 'unknown' ? 'image' : meta.kind,
    width: meta.width,
    height: meta.height,
    duration: meta.duration
  };
}

export async function runShortdramaValidator(scriptPath) {
  const pack = loadRulePackSync();
  if (!pack?.toolsDir || !pack?.validatorScript) return null;
  const tool = path.join(pack.toolsDir, pack.validatorScript);
  if (!fs.existsSync(tool) || !fs.existsSync(scriptPath)) return null;
  try {
    const { stdout, stderr } = await execFileAsync('python3', [tool, scriptPath], { timeout: 15000 });
    return { ok: true, output: (stdout || stderr || '').trim() };
  } catch (e) {
    return {
      ok: false,
      output: [e.stdout, e.stderr, e.message].filter(Boolean).join('\n').trim()
    };
  }
}

export async function checkUploadFilesWithManifest(filePaths = [], shotPipelineMode = '') {
  const pack = loadRulePackSync();
  const manifest = await loadManifest();
  const errors = [];
  const warnings = [];
  const replacements = [];

  if (filePaths.length > 4) {
    errors.push(`单镜参考图数量超限（${filePaths.length} > 4 张，规范要求单镜最多 4 张）`);
  }

  const forbiddenRaw = manifest?.forbidden_raw_uploads || {};
  const assets = manifest?.assets || [];
  const byName = new Map(assets.map((a) => [path.basename(a.path).toLowerCase(), a]));
  const blockedHashes = new Map(assets.filter((a) => !a.upload_allowed && a.sha256).map((a) => [a.sha256, a]));

  for (const fp of filePaths) {
    if (!fp) continue;
    const base = path.basename(fp);
    // Strip our upload timestamp/hash prefixes (e.g. my841lil-907823-ref.png -> ref.png)
    const cleanName = base.replace(/^(?:rule-[0-9a-f]{12}-|[a-z0-9]{6,10}-[0-9a-f]{6}-)/i, '');

    if (forbiddenRaw[cleanName] || forbiddenRaw[base]) {
      const replacementRel = forbiddenRaw[cleanName] || forbiddenRaw[base];
      errors.push(`禁止直接上传未裁切污染原图「${cleanName}」，请改用干净裁切版 ${replacementRel}`);
      replacements.push({
        filePath: fp,
        originalName: cleanName,
        cleanRelPath: replacementRel,
        cleanAbsPath: pack?.visualRefsRoot ? path.join(pack.visualRefsRoot, replacementRel) : ''
      });
      continue;
    }

    const byNameEntry = byName.get(cleanName.toLowerCase()) || byName.get(base.toLowerCase());
    if (byNameEntry && !byNameEntry.upload_allowed) {
      errors.push(`禁止上传「${cleanName}」给生成模型（${byNameEntry.asset_role}：${byNameEntry.usage_note}）`);
      continue;
    }

    // Content hash check (catches renamed forbidden images!)
    const resolvedFp = resolveSafeMediaPath(fp) || fp;
    if (fs.existsSync(resolvedFp)) {
      try {
        const buf = await fsp.readFile(resolvedFp);
        const sha = crypto.createHash('sha256').update(buf).digest('hex');
        const blocked = blockedHashes.get(sha);
        if (blocked) {
          errors.push(`「${cleanName}」内容与规则库禁用素材 ${blocked.path} 一致（${blocked.usage_note}）`);
          continue;
        }
      } catch {
        // ignore read error
      }
    }

    // Pipeline-specific boundary check (configured via rulepack.json)
    if (shotPipelineMode === 'AI_ACTING' && pack?.actingBlockedFilePattern?.test(cleanName)) {
      errors.push(`AI_ACTING 表演镜头严禁绑定受限参考图「${cleanName}」`);
    }
  }

  return { ok: errors.length === 0, errors, warnings, replacements };
}

export async function replaceNodeWithCleanRuleRef(projectId, nodeId, cleanRelPath) {
  const pack = loadRulePackSync();
  if (!pack?.visualRefsRoot) throw new Error('未加载本地规则包，无法替换干净素材');
  const project = await getProject(projectId);
  if (!project) throw new Error('项目不存在');
  const node = project.data.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('未找到目标参考图节点');

  const abs = path.resolve(pack.visualRefsRoot, cleanRelPath);
  if (!abs.startsWith(path.resolve(pack.visualRefsRoot) + path.sep) || !fs.existsSync(abs)) {
    throw new Error(`未找到干净裁切参考图: ${cleanRelPath}`);
  }
  const uploaded = await ingestLocalRuleImage(abs, path.basename(abs));
  const updated = {
    ...node,
    title: uploaded.fileName,
    fileName: uploaded.fileName,
    filePath: uploaded.filePath,
    mediaUrl: uploaded.url,
    mediaKind: uploaded.kind,
    mediaWidth: uploaded.width,
    mediaHeight: uploaded.height,
    mediaDuration: uploaded.duration
  };
  project.data.nodes = project.data.nodes.map((n) => (n.id === nodeId ? updated : n));
  await saveProject(project.id, project);
  return { node: updated };
}

export async function checkAdPromptsAndRefs(projectId) {
  const pack = loadRulePackSync();
  const project = await getProject(projectId);
  if (!project?.data?.ad) throw new Error('未找到广告策划方案');
  const ad = project.data.ad;
  const nodeMap = new Map(project.data.nodes.map((n) => [n.id, n]));
  const shotReports = [];
  const metaPhrases = pack?.metaWorkflowPhrases || DEFAULT_META_WORKFLOW_PHRASES;

  for (const shot of ad.shots || []) {
    const errors = [];
    const warnings = [];
    const imgPrompt = (shot.imagePrompt || '').trim();
    const vidPrompt = (shot.videoPrompt || '').trim();
    const mode = shot.pipelineMode || '';

    if (!imgPrompt) errors.push('缺少生图提示词');
    if (!vidPrompt) warnings.push('缺少视频提示词');
    if (PLACEHOLDER_RE.test(imgPrompt) || PLACEHOLDER_RE.test(vidPrompt)) {
      errors.push('提示词包含未填写的占位符（TODO / 待填写 / {{...}}）');
    }

    for (const phrase of metaPhrases) {
      if (imgPrompt.includes(phrase) || vidPrompt.includes(phrase)) {
        errors.push(`提示词混入了工作流元话术「${phrase}」，请改为具体可见画面描述`);
      }
    }
    if (RAW_COORD_RE.test(imgPrompt) || RAW_COORD_RE.test(vidPrompt)) {
      warnings.push('提示词包含 3D 坐标/镜头光圈参数，AI 模型可能误读，建议改为自然视觉描述');
    }
    if (INLINE_NEGATIVE_RE.test(imgPrompt)) {
      warnings.push('生图提示词含长句「避免…」，建议把排除项放到「通用负向排除词」栏');
    }
    if (imgPrompt.length > 420) {
      warnings.push(`生图提示词偏长（${imgPrompt.length} 字），建议精简到 360 字以内聚焦单帧视觉`);
    }

    // Rule-pack product structure check when product/hardware is visible
    if (shot.cameraVisible === true && imgPrompt && pack?.requiredStructureGroups?.length) {
      const missingGroups = pack.requiredStructureGroups.filter((group) => !group.some((kw) => imgPrompt.includes(kw)));
      if (missingGroups.length > 0) {
        errors.push(pack.requiredStructureError || '本镜关键产品结构可见，但提示词缺少必要结构要素描述');
      }
    }
    if (mode === 'AI_ACTING' && shot.cameraVisible === false && pack?.actingDisallowedTerms?.length) {
      const leaked = pack.actingDisallowedTerms.filter((t) => imgPrompt.includes(t));
      if (leaked.length > 0) {
        warnings.push(`AI_ACTING 表演镜头提示词混入了非当前镜头硬件套话：${leaked.join('、')}`);
      }
    }
    if (shot.duration && shot.duration > 5) {
      warnings.push(`单镜时长 ${shot.duration}s 超过建议上限 5s（规范建议单段 AI 视频 ≤ 5 秒）`);
    }

    // Reference check
    const mergedRefs = [...(ad.refs || []), ...(shot.refs || [])].filter((r) => r.kind === 'image');
    const uniqueNodeIds = [...new Set(mergedRefs.map((r) => r.nodeId))];
    const refPaths = uniqueNodeIds.map((id) => nodeMap.get(id)?.filePath).filter(Boolean);
    const refCheck = await checkUploadFilesWithManifest(refPaths, mode);
    errors.push(...refCheck.errors);
    warnings.push(...refCheck.warnings);

    const status = errors.length > 0 ? 'BLOCKED' : warnings.length > 0 ? 'WARNING' : 'PASS';
    shotReports.push({
      shotId: shot.id,
      title: shot.title,
      pipelineMode: mode,
      status,
      errors,
      warnings,
      replacements: refCheck.replacements.map((r) => ({
        ...r,
        nodeId: uniqueNodeIds.find((id) => nodeMap.get(id)?.filePath === r.filePath) || ''
      }))
    });
  }

  const blocked = shotReports.filter((r) => r.status === 'BLOCKED').length;
  const warned = shotReports.filter((r) => r.status === 'WARNING').length;
  return {
    ok: blocked === 0,
    summary: { total: shotReports.length, passed: shotReports.length - blocked - warned, warned, blocked },
    shots: shotReports
  };
}

export async function reviewGeneratedImage({ projectId, nodeId, shotId }) {
  const pack = loadRulePackSync();
  const project = await getProject(projectId);
  if (!project) throw new Error('项目不存在');
  const node = project.data.nodes.find((n) => n.id === nodeId);
  if (!node?.filePath) throw new Error('未找到已生成的图片文件');
  const ad = project.data.ad;
  const shot = ad?.shots?.find((s) => s.id === shotId || s.id === node.adShotId);
  const imgData = await fileToDataUrl(node.filePath);

  const reviewSections = [];
  for (const doc of pack?.reviewDocs || []) {
    const content = await readRuleDoc(doc.path, doc.maxChars || 2500);
    if (content) reviewSections.push(`\n### ${doc.title || path.basename(doc.path)}\n${content}`);
  }

  const prompt = [
    pack?.reviewIntro || '你是严格只读的「独立视觉审核官」。请对照商业广告生图规范、策划约束与分镜要求，审核这张实际生成的图片。',
    '输出严格 JSON（不要加多余解释），结构如下：',
    '{"status":"PASS|REVISE|BLOCKED","summary":"一句话总评","items":[{"check":"检查项名","verdict":"通过|返修|不适用","evidence":"画面中实际看到的证据"}],"minimalFix":"若需返修，给出最小修改建议；通过则为空字符串"}',
    '',
    `目标画幅：${ad?.ratio || node.ratio || '9:16'}（实测像素：${node.mediaWidth || '?'}×${node.mediaHeight || '?'}）`,
    shot ? `镜头：${shot.title}（管线：${shot.pipelineMode || '未指定'}）` : '',
    shot?.visual ? `分镜画面要求：${shot.visual}` : '',
    shot?.lightZones ? `预期光效分区：${shot.lightZones}` : '',
    node.usedPrompt ? `实际提交提示词：${node.usedPrompt.slice(0, 800)}` : '',
    ...reviewSections
  ]
    .filter(Boolean)
    .join('\n');

  const { text, modelName } = await callLlm({
    messages: [
      { role: 'system', text: '你是严格只读的视觉审核官，只基于图片真实可见证据输出合法 JSON，不脑补不存在的细节。' },
      { role: 'user', text: prompt, images: [imgData] }
    ]
  });

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const s = candidate.indexOf('{');
  const e = candidate.lastIndexOf('}');
  const parsed = JSON.parse(s >= 0 && e > s ? candidate.slice(s, e + 1) : candidate);
  return {
    status: ['PASS', 'REVISE', 'BLOCKED'].includes(parsed.status) ? parsed.status : 'REVISE',
    summary: String(parsed.summary || ''),
    items: Array.isArray(parsed.items) ? parsed.items : [],
    minimalFix: String(parsed.minimalFix || ''),
    modelName,
    reviewedAt: Date.now()
  };
}

export async function runVideoQc(videoPath, opts = {}) {
  const pack = loadRulePackSync();
  if (!pack?.toolsDir || !pack?.videoQcScript) return null;
  const tool = path.join(pack.toolsDir, pack.videoQcScript);
  const resolvedVideo = resolveSafeMediaPath(videoPath) || videoPath;
  if (!fs.existsSync(tool) || !resolvedVideo || !fs.existsSync(resolvedVideo)) return null;
  const args = [tool, resolvedVideo, '--json'];
  if (opts.allowBlackFrames) args.push('--allow-black-frames');
  if (opts.requireAudio) args.push('--require-audio');
  try {
    const { stdout } = await execFileAsync('python3', args, { timeout: 30000 });
    return JSON.parse(stdout);
  } catch (e) {
    if (e.stdout) {
      try {
        return JSON.parse(e.stdout);
      } catch {
        // fallback below
      }
    }
    return { ok: false, file: videoPath, errors: [e.stderr || e.message || '视频质检脚本执行失败'] };
  }
}

export async function importRuleLibraryScript({ fileName, projectId, parseScriptTextFn }) {
  const pack = loadRulePackSync();
  if (!pack || !rulesAvailable()) throw new Error('未找到本地规则包目录（请检查 rules/rulepack.json）');
  const safeName = path.basename(fileName || '');
  const fullPath = path.join(pack.scriptsDir, safeName);
  if (!fullPath.startsWith(pack.scriptsDir + path.sep) || !fs.existsSync(fullPath)) {
    throw new Error(`未找到策划案文件: ${safeName}`);
  }

  const project = await getProject(projectId);
  if (!project) throw new Error('项目不存在');

  const text = await fsp.readFile(fullPath, 'utf8');
  const baseParsed = parseScriptTextFn(text, safeName);
  const spec = extractShotSpecJson(text);
  const { keyframePrompts, keyframeNegatives, videoPrompts, masterFrames } = parseStructuredPrompts(text);

  // Auto-ingest master_refs from local rules/ onto canvas nodes (deduplicated)
  const refIdToNodeId = new Map();
  const refIdToRole = new Map();
  const addedNodes = [];
  let spawnIdx = 0;

  if (spec?.master_refs) {
    for (const [refId, meta] of Object.entries(spec.master_refs)) {
      const rel = meta?.path;
      if (!rel) continue;
      const abs = path.resolve(pack.scriptsDir, rel);
      if (!abs.startsWith(path.resolve(RULES_ROOT) + path.sep) || !fs.existsSync(abs)) continue;

      const uploaded = await ingestLocalRuleImage(abs, path.basename(abs));
      // Reuse existing canvas node with same filePath if already present
      let node = project.data.nodes.find((n) => n.filePath === uploaded.filePath);
      if (!node) {
        node = {
          id: `load_image-rule-${Date.now().toString(36)}-${spawnIdx}-${crypto.randomBytes(2).toString('hex')}`,
          type: 'load_image',
          x: 80 + (spawnIdx % 4) * 320,
          y: -360 - Math.floor(spawnIdx / 4) * 300,
          width: 280,
          height: 240,
          title: `${refId} · ${uploaded.fileName}`,
          model: 'Load Image',
          fileName: uploaded.fileName,
          filePath: uploaded.filePath,
          mediaUrl: uploaded.url,
          mediaKind: uploaded.kind,
          mediaWidth: uploaded.width,
          mediaHeight: uploaded.height,
          mediaDuration: uploaded.duration
        };
        project.data.nodes.push(node);
        addedNodes.push(node);
        spawnIdx++;
      }
      refIdToNodeId.set(refId, node.id);
      refIdToRole.set(refId, (meta.usage_restriction || meta.role || refId).slice(0, 120));
    }
  }

  // Merge SHOT_SPEC + KEYFRAME_PROMPTS + VIDEO_PROMPTS into shots
  const specShots = Array.isArray(spec?.shots) ? spec.shots : [];
  const tableShotsById = new Map(
    (baseParsed.shots || []).map((s) => [s.title.replace(/`/g, '').trim().toUpperCase(), s])
  );

  const enrichedShots = (specShots.length ? specShots : baseParsed.shots).map((raw, idx) => {
    const isSpec = Boolean(specShots.length);
    const sid = isSpec ? String(raw.id || `S${idx + 1}`).toUpperCase() : raw.title.replace(/`/g, '').trim().toUpperCase();
    const tableRow = tableShotsById.get(sid);
    const start = isSpec ? raw.start_s ?? null : raw.start ?? null;
    const duration = isSpec && raw.end_s != null && raw.start_s != null
      ? Number((raw.end_s - raw.start_s).toFixed(3))
      : (raw.duration ?? null);

    const shotRefs = [];
    if (isSpec && Array.isArray(raw.ref_ids)) {
      for (const rid of raw.ref_ids) {
        const nid = refIdToNodeId.get(rid);
        if (nid) shotRefs.push({ nodeId: nid, kind: 'image', role: refIdToRole.get(rid) || rid });
      }
    }

    const imgPrompt = keyframePrompts.get(sid) || tableRow?.imagePrompt || '';
    const vidPrompt = videoPrompts.get(sid) || tableRow?.videoPrompt || '';
    const shotNeg = keyframeNegatives.get(sid) || '';

    return {
      id: crypto.randomUUID(),
      title: sid,
      start,
      duration,
      visual: tableRow?.visual || raw.light_zones || sid,
      motion: tableRow?.motion || '',
      audio: tableRow?.audio || '',
      dialogue: tableRow?.dialogue || '',
      original: tableRow?.original || `${sid} | ${raw.pipeline_mode || ''} | ${raw.light_zones || ''}`,
      imagePrompt: imgPrompt,
      videoPrompt: vidPrompt,
      negativePrompt: shotNeg,
      pipelineMode: isSpec ? raw.pipeline_mode : undefined,
      cameraVisible: isSpec ? Boolean(raw.camera_unit_visible) : undefined,
      lightZones: isSpec ? raw.light_zones || '' : undefined,
      confirmed: Boolean(imgPrompt && vidPrompt),
      refs: shotRefs
    };
  });

  // Wire refs into Step 0 masterFrames
  const wiredMasterFrames = masterFrames.map((mf) => ({
    ...mf,
    refs: (mf.refIds || [])
      .map((rid) => {
        const nid = refIdToNodeId.get(rid);
        return nid ? { nodeId: nid, kind: 'image', role: refIdToRole.get(rid) || rid } : null;
      })
      .filter(Boolean)
  }));

  if (addedNodes.length > 0) {
    await saveProject(project.id, project);
  }

  const checkReport = await runShortdramaValidator(fullPath);

  return {
    source: baseParsed.source,
    warnings: baseParsed.warnings || [],
    method: 'table',
    plan: {
      ...(baseParsed.plan || {}),
      ...(spec?.title ? { title: `${spec.episode_id ? spec.episode_id + ' ' : ''}${spec.title}` } : {}),
      ...(spec?.aspect_ratio ? { ratio: spec.aspect_ratio } : {}),
      ...(spec?.duration_s ? { duration: spec.duration_s } : {}),
      masterFrames: wiredMasterFrames,
      ruleSource: safeName
    },
    shots: enrichedShots,
    addedNodes,
    checkReport
  };
}
