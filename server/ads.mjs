import crypto from 'node:crypto';
import path from 'node:path';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { getProject, saveProject } from './storage.mjs';
import { broadcastEvent } from './sse.mjs';
import { callLlm } from './llm.mjs';
import { enqueueJob } from './jobs.mjs';
import { getAdFilmModelInfo } from './providers.mjs';
import { checkUploadFilesWithManifest, getRulesSystemContext } from './rules.mjs';

function parseTimeSec(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const mmss = s.match(/^(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  const num = s.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|秒)?/i);
  if (num) return Number(num[1]);
  return null;
}

function parseTimeRange(raw) {
  const s = String(raw || '').trim();
  const range = s.match(/(\d{1,2}:\d{1,2}(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:-|–|—|~|至|到)\s*(\d{1,2}:\d{1,2}(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:s|sec|秒)?/i);
  if (range) {
    const start = parseTimeSec(range[1]);
    const end = parseTimeSec(range[2]);
    if (start !== null && end !== null && end > start) {
      return { start: Number(start.toFixed(3)), duration: Number((end - start).toFixed(3)) };
    }
  }
  const dur = s.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|秒)/i);
  if (dur) return { start: null, duration: Number(Number(dur[1]).toFixed(3)) };
  return { start: null, duration: null };
}

function makeShotObj(partial, index) {
  return {
    id: partial.id || crypto.randomUUID(),
    title: (partial.title || `镜头 ${index + 1}`).trim().slice(0, 90),
    start: partial.start ?? null,
    duration: partial.duration ?? null,
    visual: (partial.visual || '').trim(),
    motion: (partial.motion || '').trim(),
    audio: (partial.audio || '').trim(),
    dialogue: (partial.dialogue || '').trim(),
    original: (partial.original || '').trim(),
    imagePrompt: (partial.imagePrompt || '').trim(),
    videoPrompt: (partial.videoPrompt || '').trim()
  };
}

function parseRowsToShots(rows) {
  const cleanRows = rows
    .map((r) => r.map((c) => String(c ?? '').trim()))
    .filter((r) => r.some((c) => c.length > 0));
  if (cleanRows.length < 2) return [];

  // Locate header row
  let headerIdx = 0;
  const headerKeys = {
    title: /镜号|镜头|场次|分镜|序号|编号|标题|shot|scene|title/i,
    time: /时间区间|时间码|时间|time/i,
    duration: /时长|秒|duration/i,
    visual: /画面|视觉|景别|内容|场景|任务|描述|visual|image|picture/i,
    motion: /运镜|动作|镜头运动|机位|变光|灯效|motion|camera|action/i,
    dialogue: /台词|对白|文案|字幕|口播|旁白|dialogue|subtitle|vo|copy/i,
    audio: /声音|音效|配乐|音乐|音频|audio|sfx|bgm|sound/i
  };

  let bestHits = 0;
  for (let i = 0; i < Math.min(5, cleanRows.length); i++) {
    const hits = cleanRows[i].filter((c) => Object.values(headerKeys).some((re) => re.test(c))).length;
    if (hits > bestHits) {
      bestHits = hits;
      headerIdx = i;
    }
  }
  if (bestHits < 2) return [];

  const header = cleanRows[headerIdx];
  const col = {};
  header.forEach((h, idx) => {
    for (const [k, re] of Object.entries(headerKeys)) {
      if (col[k] === undefined && re.test(h)) col[k] = idx;
    }
  });

  const shots = [];
  for (let i = headerIdx + 1; i < cleanRows.length; i++) {
    const r = cleanRows[i];
    if (r.every((c) => /^[-:| ]+$/.test(c))) continue;
    const rawTime = col.time !== undefined ? r[col.time] : '';
    const rawDur = col.duration !== undefined ? r[col.duration] : '';
    const timeParsed = parseTimeRange(rawTime);
    const durParsed = rawDur ? parseTimeSec(rawDur) : null;
    const start = timeParsed.start;
    const duration = durParsed || timeParsed.duration;
    const visual = col.visual !== undefined ? r[col.visual] : (r[1] || r[0] || '');
    const title = col.title !== undefined ? r[col.title].replace(/`/g, '') : `镜头 ${shots.length + 1}`;
    const motion = col.motion !== undefined ? r[col.motion] : '';
    const dialogue = col.dialogue !== undefined ? r[col.dialogue] : '';
    const audio = col.audio !== undefined ? r[col.audio] : '';
    if (!visual && !motion && !dialogue) continue;
    shots.push(
      makeShotObj(
        {
          title: title || `镜头 ${shots.length + 1}`,
          start,
          duration,
          visual,
          motion,
          dialogue,
          audio,
          original: r.filter(Boolean).join(' | ')
        },
        shots.length
      )
    );
  }
  return shots;
}

function extractMarkdownTables(normalized) {
  const lines = normalized.split('\n');
  const tables = [];
  let current = [];
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('|') && t.endsWith('|')) {
      current.push(t.slice(1, -1).split('|').map((c) => c.trim()));
    } else {
      if (current.length >= 3) tables.push(current);
      current = [];
    }
  }
  if (current.length >= 3) tables.push(current);
  return tables;
}

function stripMdFormatting(str) {
  return String(str || '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .trim();
}

function extractAssetLink(cell) {
  const s = String(cell || '').trim();
  const mdLink = s.match(/\[([^\]]+)\]\(([^)]+)\)/);
  if (mdLink) {
    const rawPath = mdLink[2].trim();
    const fileName = path.basename(rawPath.split('?')[0]);
    return { label: stripMdFormatting(mdLink[1]), rawPath, fileName };
  }
  const fileMatch = s.match(/([^\s`"'()（）]+\.(?:png|jpe?g|webp|bmp|gif|mp4|mov|webm|mp3|wav|m4a))/i);
  if (fileMatch) {
    const rawPath = fileMatch[1];
    return { label: path.basename(rawPath), rawPath, fileName: path.basename(rawPath) };
  }
  return { label: stripMdFormatting(s), rawPath: '', fileName: '' };
}

function extractProposalBrief(normalized, mdTables, sourceName = '') {
  const briefParts = [];
  const constraintParts = [];
  let title = '';
  let sellingPoint = '';
  let audience = '';
  let ratio = '';
  let duration = 0;
  let negativePrompt = '';
  const assets = [];

  // 1. Heading & subtitle (title, duration, ratio)
  const h1 = normalized.match(/^#\s+(.+)$/m);
  if (h1) {
    title = stripMdFormatting(h1[1]).split(/[｜|]/)[0].trim().slice(0, 90);
  } else if (sourceName) {
    title = path.basename(sourceName, path.extname(sourceName)).slice(0, 90);
  }

  const headChunk = normalized.slice(0, 1200);
  const ratioMatch = headChunk.match(/\b(9:16|16:9|1:1|3:4|4:3)\b/);
  if (ratioMatch) ratio = ratioMatch[1];
  const durMatch = headChunk.match(/(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i);
  if (durMatch) {
    const d = Number(durMatch[1]);
    if (d >= 1 && d <= 60) duration = d;
  }

  // 2. Inspect tables for (a) key-value creative brief table, (b) reference assets table
  for (const rows of mdTables) {
    const clean = rows.filter((r) => !r.every((c) => /^[-:| ]+$/.test(c)));
    if (clean.length < 2) continue;
    const header = clean[0];

    // (a) Reference asset table
    const assetIdCol = header.findIndex((h) => /资产|素材|参考.*id|ref/i.test(h));
    const pathCol = header.findIndex((h) => /路径|文件|链接|图片|资产/i.test(h) && !/id/i.test(h));
    const usageCol = header.findIndex((h) => /用途|作用|说明|绑定/i.test(h));
    const boundaryCol = header.findIndex((h) => /限制|边界|规则|防污染|禁忌|注意/i.test(h));
    const scopeCol = header.findIndex((h) => /允许|进入|镜头|适用/i.test(h));

    if ((assetIdCol >= 0 || pathCol >= 0) && (usageCol >= 0 || boundaryCol >= 0) && header.length >= 3) {
      for (const r of clean.slice(1)) {
        const linkInfo = extractAssetLink(r[pathCol >= 0 ? pathCol : 1] || r.join(' '));
        const id = stripMdFormatting(r[assetIdCol >= 0 ? assetIdCol : 0] || linkInfo.fileName || `REF_${assets.length + 1}`);
        const usage = usageCol >= 0 ? stripMdFormatting(r[usageCol]) : '';
        const boundary = boundaryCol >= 0 ? stripMdFormatting(r[boundaryCol]) : '';
        const allowedShots = scopeCol >= 0 ? stripMdFormatting(r[scopeCol]) : '';
        const combinedRule = `${usage} ${boundary} ${allowedShots}`;
        const prohibited = /不上传正向生图|仅审核对照|严禁用于生图|禁传正向/.test(combinedRule);
        if (!linkInfo.fileName && !id) continue;
        assets.push({
          id,
          label: linkInfo.label || id,
          fileName: linkInfo.fileName,
          rawPath: linkInfo.rawPath,
          usage,
          boundary,
          allowedShots,
          prohibited
        });
      }
      continue;
    }

    // (b) 2-column Key-Value metadata table (e.g. | 项目 | 设计 |)
    if (header.length === 2 && /项目|字段|维度|模块|类别|项|key/i.test(header[0])) {
      for (const r of clean.slice(1)) {
        const k = stripMdFormatting(r[0]);
        const v = stripMdFormatting(r[1]);
        if (!k || !v) continue;
        if (!ratio) {
          const rm = v.match(/\b(9:16|16:9|1:1)\b/);
          if (rm) ratio = rm[1];
        }
        if (!duration && /规格|时长/.test(k)) {
          const dm = v.match(/(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i);
          if (dm && Number(dm[1]) >= 1 && Number(dm[1]) <= 60) duration = Number(dm[1]);
        }
        if (/受众|人群|目标用户/.test(k)) {
          audience = [audience, v].filter(Boolean).join('；');
        } else if (/卖点|核心利益|核心价值/.test(k)) {
          sellingPoint = [sellingPoint, v].filter(Boolean).join('；');
        } else if (/戏剧|机制|创意|故事|主题|策划来源|需求|交付规格/.test(k)) {
          briefParts.push(`${k}：${v}`);
        } else if (/人物|空间|场景|道具|连续|硬件|产品|色彩|曝光|灯光|音乐|声音|限制|边界|规则|禁忌|锁定/.test(k)) {
          constraintParts.push(`${k}：${v}`);
          if (/硬件|产品/.test(k) && !sellingPoint) {
            sellingPoint = v.slice(0, 180);
          }
        } else {
          briefParts.push(`${k}：${v}`);
        }
      }
    }
  }

  // 3. Extract negative prompt / exclusion rules from bullet/text lines
  const negMatch = normalized.match(/(?:通用负向排除词|负向排除词|负向提示词|Negative(?:\s*Prompt)?)[^：:\n]*[：:]\s*`?([^\n`]+)`?/i);
  if (negMatch) {
    negativePrompt = stripMdFormatting(negMatch[1]);
  }

  // Extract boundary / restriction callout blocks (e.g. > **受限参考与原图防污染规则...** or > **v2 修订说明...**)
  const quoteBlocks = [...normalized.matchAll(/(?:^>\s*.*\n?)+/gm)].map((m) =>
    m[0]
      .split('\n')
      .map((l) => l.replace(/^>\s*/, '').trim())
      .filter(Boolean)
      .join('\n')
  );
  for (const qb of quoteBlocks) {
    if (/限制|边界|严禁|防污染|禁用|受限|禁传|锁定/.test(qb)) {
      constraintParts.push(stripMdFormatting(qb));
    }
  }

  // 4. Also pick up standalone "字段：内容" lines if tables didn't populate brief/sellingPoint/audience
  const labeledLines = normalized.split('\n');
  for (const rawLine of labeledLines) {
    const m = rawLine.trim().match(/^(?:[-*]\s*)?(?:\*\*)?(广告名称|项目名称|产品卖点|核心卖点|目标受众|受众人群|创作需求|核心创意|限制与边界|禁止事项|全片设定)(?:\*\*)?[：:]\s*(.+)$/);
    if (!m) continue;
    const key = m[1];
    const val = stripMdFormatting(m[2]);
    if (!val) continue;
    if (/名称/.test(key) && !title) title = val.slice(0, 90);
    else if (/卖点/.test(key) && !sellingPoint) sellingPoint = val;
    else if (/受众/.test(key) && !audience) audience = val;
    else if (/需求|创意/.test(key) && !briefParts.length) briefParts.push(val);
    else if (/限制|边界|禁止|设定/.test(key)) constraintParts.push(`${key}：${val}`);
  }

  // Fallback sellingPoint from audience/brief if still empty
  if (!sellingPoint && audience && audience.includes('，')) {
    const idx = audience.indexOf('，');
    sellingPoint = audience.slice(idx + 1).trim().slice(0, 180);
  }

  const brief = briefParts.join('\n').slice(0, 4800);
  const constraints = constraintParts.join('\n').slice(0, 3900);

  return {
    ...(title ? { title } : {}),
    ...(brief ? { brief } : {}),
    ...(sellingPoint ? { sellingPoint: sellingPoint.slice(0, 780) } : {}),
    ...(audience ? { audience: audience.slice(0, 380) } : {}),
    ...(constraints ? { constraints } : {}),
    ...(negativePrompt ? { negativePrompt } : {}),
    ...(duration ? { duration } : {}),
    ...(ratio ? { ratio } : {}),
    ...(assets.length ? { assets } : {})
  };
}

export function parseScriptText(text, sourceName = '粘贴脚本.txt') {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  const warnings = [];
  if (!normalized) {
    return { source: { name: sourceName, text: '' }, warnings: ['脚本文本为空'], method: 'draft', shots: [] };
  }

  // 1. Try Markdown tables separately: extract proposal brief + pick the best storyboard table
  const mdTables = extractMarkdownTables(normalized);
  const plan = extractProposalBrief(normalized, mdTables, sourceName);

  if (mdTables.length > 0) {
    let bestShots = [];
    let bestScore = -1;
    for (const rows of mdTables) {
      const shots = parseRowsToShots(rows);
      if (!shots.length) continue;
      const hasTime = shots.filter((s) => s.duration !== null || s.start !== null).length;
      const score = hasTime * 10 + shots.length;
      if (score > bestScore) {
        bestScore = score;
        bestShots = shots;
      }
    }
    if (bestShots.length > 0) {
      return { source: { name: sourceName, text: normalized }, warnings, method: 'table', shots: bestShots, plan };
    }
  }

  // 2. Try marked shot blocks (镜头 01 / Shot 1 / 分镜1 / 00:00-00:03)
  const blockSplit = normalized.split(/(?=^(?:#{1,4}\s*)?(?:镜头|分镜|场次|Shot|Scene)\s*[\d一二三四五六七八九十]+|\n(?=\d{1,2}:\d{2}\s*[-–~]\s*\d{1,2}:\d{2}))/im);
  const blocks = blockSplit.map((b) => b.trim()).filter(Boolean);
  if (blocks.length >= 1 && /(?:镜头|分镜|Shot|画面[：:]|\d{1,2}:\d{2})/i.test(normalized)) {
    const shots = [];
    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const firstLine = lines[0].replace(/^#+\s*/, '');
      const range = parseTimeRange(block);
      let visual = '';
      let motion = '';
      let dialogue = '';
      let audio = '';
      let duration = range.duration;
      for (const line of lines.slice(1)) {
        const m = line.match(/^(画面|场景|视觉|内容|运镜|动作|机位|对白|台词|字幕|文案|旁白|声音|音效|配乐|音频|时长|时间)[：:]\s*(.*)$/i);
        if (m) {
          const key = m[1];
          const val = m[2].trim();
          if (/画面|场景|视觉|内容/.test(key)) visual = [visual, val].filter(Boolean).join('\n');
          else if (/运镜|动作|机位/.test(key)) motion = [motion, val].filter(Boolean).join('\n');
          else if (/对白|台词|字幕|文案|旁白/.test(key)) dialogue = [dialogue, val].filter(Boolean).join('\n');
          else if (/声音|音效|配乐|音频/.test(key)) audio = [audio, val].filter(Boolean).join('\n');
          else if (/时长|时间/.test(key)) {
            const parsed = parseTimeRange(val);
            if (parsed.duration) duration = parsed.duration;
          }
        } else {
          visual = [visual, line].filter(Boolean).join('\n');
        }
      }
      if (!visual && lines.length === 1) visual = firstLine;
      shots.push(
        makeShotObj(
          {
            title: firstLine.slice(0, 60),
            start: range.start,
            duration,
            visual,
            motion,
            dialogue,
            audio,
            original: block
          },
          shots.length
        )
      );
    }
    if (shots.length > 0) {
      return { source: { name: sourceName, text: normalized }, warnings, method: 'marked', shots, plan };
    }
  }

  // 3. Fallback: split by paragraphs
  const paras = normalized.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const shots = paras.slice(0, 20).map((p, idx) => {
    const range = parseTimeRange(p);
    return makeShotObj(
      { title: `镜头 ${idx + 1}`, start: range.start, duration: range.duration, visual: p, original: p },
      idx
    );
  });
  warnings.push('未检测到标准分镜表格或镜头标题，已按段落初步拆分，建议在分镜页核对或使用助手拆分。');
  return { source: { name: sourceName, text: normalized }, warnings, method: 'draft', shots, plan };
}

export async function importScriptFile(buffer, fileName) {
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext === '.xlsx' || ext === '.xls') {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, raw: false });
    const rawText = rows.map((r) => r.map((c) => String(c ?? '')).join('\t')).join('\n');
    const shots = parseRowsToShots(rows);
    if (shots.length > 0) {
      return { source: { name: fileName, text: rawText }, warnings: [], method: 'table', shots };
    }
    return parseScriptText(rawText, fileName);
  }
  if (ext === '.docx') {
    const { value: rawText } = await mammoth.extractRawText({ buffer });
    const { value: html } = await mammoth.convertToHtml({ buffer });
    // Extract all HTML tables if present
    const tableMatches = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)];
    if (tableMatches.length > 0) {
      const htmlTables = tableMatches.map((tm) => {
        const trs = [...tm[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
        return trs.map((tr) =>
          [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((td) =>
            td[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
          )
        );
      });
      const plan = extractProposalBrief(rawText.trim(), htmlTables, fileName);
      let bestShots = [];
      let bestScore = -1;
      for (const rows of htmlTables) {
        const shots = parseRowsToShots(rows);
        if (!shots.length) continue;
        const hasTime = shots.filter((s) => s.duration !== null || s.start !== null).length;
        const score = hasTime * 10 + shots.length;
        if (score > bestScore) {
          bestScore = score;
          bestShots = shots;
        }
      }
      if (bestShots.length > 0) {
        return { source: { name: fileName, text: rawText.trim() }, warnings: [], method: 'table', shots: bestShots, plan };
      }
    }
    return parseScriptText(rawText, fileName);
  }
  return parseScriptText(buffer.toString('utf8'), fileName);
}

function extractJsonBlock(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.search(/[\[{]/);
  const end = Math.max(candidate.lastIndexOf(']'), candidate.lastIndexOf('}'));
  if (start >= 0 && end > start) {
    return JSON.parse(candidate.slice(start, end + 1));
  }
  return JSON.parse(candidate);
}

export async function handleAdDraft(body) {
  const project = await getProject(body.projectId);
  if (!project?.data?.ad) throw new Error('未找到广告策划方案，请先保存');
  const ad = project.data.ad;

  if (body.action === 'split') {
    const rulesCtx = await getRulesSystemContext();
    const prompt = [
      `你是专业广告分镜导演。请根据以下策划与脚本，输出严格 JSON 数组（不要输出多余解释），每个元素包含字段：title, duration(数字秒), visual, motion, audio, dialogue。`,
      `要求：所有镜头 duration 之和必须精确等于 ${ad.duration || 15} 秒，单段 AI 镜头建议 ≤ 5 秒，画面具体可执行。`,
      `广告名称：${ad.title}`,
      ad.brief ? `创作需求：${ad.brief}` : '',
      ad.sellingPoint ? `产品卖点：${ad.sellingPoint}` : '',
      ad.audience ? `目标受众：${ad.audience}` : '',
      ad.constraints ? `全片共用设定与限制边界：${ad.constraints}` : '',
      ad.source?.text ? `参考脚本文本：\n${ad.source.text.slice(0, 6000)}` : ''
    ].filter(Boolean).join('\n');

    const { text } = await callLlm({
      messages: [
        { role: 'system', text: [rulesCtx, '你只返回合法的 JSON 数组，字段为 title, duration, visual, motion, audio, dialogue。'].filter(Boolean).join('\n\n') },
        { role: 'user', text: prompt }
      ]
    });
    const parsed = extractJsonBlock(text);
    const arr = Array.isArray(parsed) ? parsed : parsed.shots || [];
    const shots = arr.map((s, idx) => ({
      ...makeShotObj(
        {
          title: s.title || `镜头 ${idx + 1}`,
          start: null,
          duration: Number(s.duration) > 0 ? Number(Number(s.duration).toFixed(3)) : Number(((ad.duration || 15) / Math.max(1, arr.length)).toFixed(3)),
          visual: s.visual || '',
          motion: s.motion || '',
          audio: s.audio || '',
          dialogue: s.dialogue || '',
          original: s.original || ''
        },
        idx
      ),
      confirmed: false,
      refs: []
    }));
    return { shots };
  }

  if (body.action === 'prompts') {
    const rulesCtx = await getRulesSystemContext();
    const targetIds = new Set(body.shotIds || ad.shots.map((s) => s.id));
    const subset = ad.shots.filter((s) => targetIds.has(s.id));
    const ratioText = ad.ratio === '9:16' ? '9:16 竖屏构图' : ad.ratio === '1:1' ? '1:1 方形构图' : '16:9 横屏构图';
    const prompt = [
      `你是 AI 商业广告视觉提示词专家。请为以下分镜撰写高质量的 imagePrompt（静态分镜首帧生图提示词，严禁包含 30fps 等视频帧率词，严禁出现工作流元话术）和 videoPrompt（动态运镜、动作与声音视频提示词）。`,
      `硬性画幅要求：每条 imagePrompt 和 videoPrompt 开头都必须明确写出「${ratioText}」，严格遵循广告策划设定的 ${ad.ratio} 画幅。`,
      `广告名称：${ad.title}，画幅：${ad.ratio}，全片共用设定与限制边界：${ad.constraints || '无'}`,
      ad.negativePrompt ? `通用负向排除/禁忌（画面严禁出现）：${ad.negativePrompt}` : '',
      `待写镜头 JSON：\n${JSON.stringify(subset.map((s) => ({ id: s.id, title: s.title, duration: s.duration, pipelineMode: s.pipelineMode, cameraVisible: s.cameraVisible, lightZones: s.lightZones, visual: s.visual, motion: s.motion, audio: s.audio, dialogue: s.dialogue })), null, 2)}`,
      `请返回严格 JSON 数组，每项为 {"id":"原镜头id","imagePrompt":"...","videoPrompt":"..."}。`
    ].join('\n\n');

    const { text } = await callLlm({
      messages: [
        { role: 'system', text: [rulesCtx, '你只返回合法的 JSON 数组，每项包含 id, imagePrompt, videoPrompt。'].filter(Boolean).join('\n\n') },
        { role: 'user', text: prompt }
      ]
    });
    const parsed = extractJsonBlock(text);
    const arr = Array.isArray(parsed) ? parsed : parsed.prompts || [];
    return {
      prompts: arr.map((p) => ({
        id: String(p.id || ''),
        imagePrompt: String(p.imagePrompt || ''),
        videoPrompt: String(p.videoPrompt || '')
      }))
    };
  }

  if (body.action === 'masters') {
    const rulesCtx = await getRulesSystemContext();
    const ratioText = ad.ratio === '9:16' ? '9:16 竖屏构图' : ad.ratio === '1:1' ? '1:1 方形构图' : '16:9 横屏构图';
    const prompt = [
      `你是商业广告视觉总监。为了保证后续批量分镜生图时「演员角色一致、产品外观一致、环境空间一致、影调风格一致」，请为以下项目撰写 4 套母版生成提示词（纯静态参考母图，严禁出现 30fps 等视频词）：`,
      `1. MASTER_CAST（角色母版）：清晰锁定主角们的年龄、脸型五官、发型、穿搭颜色款式、体型比例与标志性手持道具。`,
      `2. MASTER_PRODUCT（产品母版）：严格锁定产品外观真值、材质、比例与关键标志性结构细节。`,
      `3. MASTER_ROOM_TV（环境母版）：锁定固定机位下的完整空间场景、墙面材质、家具摆放与恒定基础环境灯光。`,
      `4. MASTER_STYLE（风格母版）：锁定全片统一的色彩科学、光影对比度、镜头电影质感与商业摄影调色基调。`,
      `硬性要求：每条 prompt 开头必须写出「${ratioText}」，简洁具体可执行（每条 120-260 字）。`,
      `广告名称：${ad.title}`,
      ad.brief ? `创作需求：${ad.brief}` : '',
      ad.sellingPoint ? `产品卖点：${ad.sellingPoint}` : '',
      ad.constraints ? `全片共用设定与限制边界：${ad.constraints}` : '',
      ad.shots?.length ? `分镜概览：${ad.shots.map((s) => `${s.title}:${s.visual}`).join('；').slice(0, 1500)}` : '',
      `请返回严格 JSON 数组，每项为 {"id":"MASTER_CAST|MASTER_PRODUCT|MASTER_ROOM_TV|MASTER_STYLE","prompt":"..."}。`
    ]
      .filter(Boolean)
      .join('\n\n');

    const { text } = await callLlm({
      messages: [
        { role: 'system', text: [rulesCtx, '你只返回合法 JSON 数组，包含 4 项：{id, prompt}。'].filter(Boolean).join('\n\n') },
        { role: 'user', text: prompt }
      ]
    });
    const parsed = extractJsonBlock(text);
    const arr = Array.isArray(parsed) ? parsed : parsed.masters || [];
    return {
      masters: arr.map((m) => ({
        id: String(m.id || ''),
        prompt: String(m.prompt || '')
      }))
    };
  }

  throw new Error(`未知 draft action: ${body.action}`);
}

const STAGE_NAMES = ['广告策划', '分镜', '分镜提示词', '母版锁定', '图片生成', '视频生成'];

export async function handleAdAssist(body) {
  const project = await getProject(body.projectId);
  if (!project?.data?.ad) throw new Error('未找到广告策划方案，请先保存');
  const ad = project.data.ad;
  const stage = Number(body.stage ?? 2);
  const stageName = STAGE_NAMES[stage] || '分镜提示词';
  const selectedShot = ad.shots?.find((s) => s.id === body.selectedShotId) || ad.shots?.[0] || null;
  const userMsg = String(body.message || '').trim();
  if (!userMsg) throw new Error('请输入需要修改的内容');

  const rulesCtx = await getRulesSystemContext();
  const ratioText = ad.ratio === '9:16' ? '9:16 竖屏构图' : ad.ratio === '1:1' ? '1:1 方形构图' : '16:9 横屏构图';

  const snapshot = {
    stage: stageName,
    title: ad.title,
    ratio: ad.ratio,
    duration: ad.duration,
    brief: ad.brief,
    sellingPoint: ad.sellingPoint,
    audience: ad.audience,
    constraints: ad.constraints,
    negativePrompt: ad.negativePrompt || '',
    filmDirection: ad.filmDirection || '',
    selectedShotId: selectedShot?.id || '',
    selectedShotTitle: selectedShot?.title || '',
    masterFrames: (ad.masterFrames || []).map((m) => ({
      id: m.id,
      title: m.title,
      injectMode: m.injectMode || 'auto',
      prompt: m.prompt
    })),
    shots: (ad.shots || []).map((s, i) => ({
      index: i + 1,
      id: s.id,
      title: s.title,
      duration: s.duration,
      pipelineMode: s.pipelineMode || '',
      cameraVisible: s.cameraVisible,
      lightZones: s.lightZones || '',
      visual: s.visual,
      motion: s.motion,
      dialogue: s.dialogue,
      audio: s.audio,
      imagePrompt: s.imagePrompt,
      videoPrompt: s.videoPrompt,
      negativePrompt: s.negativePrompt || ''
    }))
  };

  const checkSummary = body.checkReport
    ? `\n当前规则前检报告：\n${JSON.stringify(body.checkReport).slice(0, 3500)}`
    : '';

  const systemPrompt = [
    '你是 Tela Canvas 广告工作台的「全阶段修改助手」。用户当前正处于「' + stageName + '」阶段。',
    '你的任务：根据用户的修改要求，直接给出精准、可执行的结构化修改方案（patch），不要只给空泛建议。',
    '硬性规范：',
    `1. 所有生图提示词（imagePrompt）和母版提示词必须严格遵循 ${ratioText}，严禁包含 30fps 等视频帧率词，严禁包含工作流元话术和 3D 坐标/光圈参数。`,
    '2. 若镜头可见核心产品主体，imagePrompt 必须完整准确地描述策划案中锁定的产品核心外观结构与材质细节。',
    '3. 若镜头为纯人物表演镜头且产品画外，不要强行混入不相关的产品硬件套话。',
    '4. 负向排除词不要用长句"避免…"写在正向 imagePrompt 里，请放到 negativePrompt 字段。',
    '5. 只修改用户要求修改的字段和镜头，未提及的字段不要放进 patch（保持原值）。',
    '你必须返回严格合法的 JSON 对象（不要在 JSON 外面加额外解释），格式如下：',
    '{"reply":"用简洁中文说明你做了哪些具体修改及原因","patch":{"briefFields":{},"shotUpdates":[{"id":"必须使用原镜头id","imagePrompt":"...","videoPrompt":"...","negativePrompt":"..."}],"masterUpdates":[{"id":"MASTER_CAST|MASTER_PRODUCT|MASTER_ROOM_TV|MASTER_STYLE","prompt":"..."}]}}',
    '其中 briefFields 可包含 title, brief, sellingPoint, audience, constraints, negativePrompt, filmDirection；shotUpdates 每项必须带原镜头 id，可选包含 title, duration, visual, motion, dialogue, audio, imagePrompt, videoPrompt, negativePrompt；如果无需改某类内容，该键省略或为空数组/空对象。',
    rulesCtx ? `\n${rulesCtx.slice(0, 6000)}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  const historyMsgs = Array.isArray(body.history)
    ? body.history
        .slice(-6)
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && h.text)
        .map((h) => ({ role: h.role, text: String(h.text).slice(0, 1200) }))
    : [];

  const userContent = [
    `当前广告工作台状态（阶段：${stageName}${selectedShot ? `，当前选中镜头：${selectedShot.title} (${selectedShot.id})` : ''}）：`,
    JSON.stringify(snapshot, null, 2).slice(0, 14000),
    checkSummary,
    `\n用户本次修改需求：\n${userMsg}`
  ]
    .filter(Boolean)
    .join('\n');

  const { text, modelName } = await callLlm({
    modelId: body.modelId || undefined,
    messages: [
      { role: 'system', text: systemPrompt },
      ...historyMsgs,
      { role: 'user', text: userContent }
    ]
  });

  let parsed;
  try {
    parsed = extractJsonBlock(text);
  } catch {
    return { reply: text.trim(), patch: null, modelName };
  }

  const rawPatch = parsed?.patch || {};
  const validShotIds = new Set((ad.shots || []).map((s) => s.id));
  const validMasterIds = new Set(['MASTER_CAST', 'MASTER_PRODUCT', 'MASTER_ROOM_TV', 'MASTER_STYLE']);

  const briefFields = {};
  const allowedBrief = ['title', 'brief', 'sellingPoint', 'audience', 'constraints', 'negativePrompt', 'filmDirection'];
  if (rawPatch.briefFields && typeof rawPatch.briefFields === 'object') {
    for (const k of allowedBrief) {
      if (typeof rawPatch.briefFields[k] === 'string') briefFields[k] = rawPatch.briefFields[k];
    }
  }

  const allowedShotStr = ['title', 'visual', 'motion', 'dialogue', 'audio', 'imagePrompt', 'videoPrompt', 'negativePrompt'];
  const shotUpdates = Array.isArray(rawPatch.shotUpdates)
    ? rawPatch.shotUpdates
        .filter((u) => u && validShotIds.has(u.id))
        .map((u) => {
          const clean = { id: u.id };
          for (const k of allowedShotStr) {
            if (typeof u[k] === 'string') clean[k] = u[k];
          }
          if (typeof u.duration === 'number' && Number.isFinite(u.duration) && u.duration > 0) {
            clean.duration = Number(u.duration.toFixed(3));
          }
          return clean;
        })
        .filter((u) => Object.keys(u).length > 1)
    : [];

  const masterUpdates = Array.isArray(rawPatch.masterUpdates)
    ? rawPatch.masterUpdates
        .filter((u) => u && validMasterIds.has(u.id) && typeof u.prompt === 'string')
        .map((u) => ({ id: u.id, prompt: u.prompt }))
    : [];

  const hasChanges = Object.keys(briefFields).length > 0 || shotUpdates.length > 0 || masterUpdates.length > 0;
  return {
    reply: String(parsed?.reply || '已生成修改方案，请点击下方按钮应用。'),
    patch: hasChanges ? { briefFields, shotUpdates, masterUpdates } : null,
    modelName
  };
}

function imageResForRatio(ratio) {
  if (ratio === '9:16') return '768x1344';
  if (ratio === '1:1') return '1024x1024';
  return '1344x768';
}

function buildAdGraph(project, ad, defaultFilmModelId = '') {
  const adId = ad.id;
  const existingAdNodes = new Map(project.data.nodes.filter((n) => n.adId === adId).map((n) => [n.id, n]));
  const preserveResults = project.data.nodes.filter(
    (n) => n.adId === adId && (n.adRole === 'image-result' || n.adRole === 'film-result' || n.adRole === 'master-result')
  );
  const existingAllIds = new Set([
    ...project.data.nodes.filter((n) => n.adId !== adId).map((n) => n.id),
    ...preserveResults.map((n) => n.id)
  ]);

  const nodes = [];
  const connections = [];
  const groups = [];

  const baseX = 80;
  const baseY = 80;
  const briefId = `ad-brief-${adId}`;
  nodes.push({
    id: briefId,
    adId,
    adRole: 'brief',
    type: 'text',
    x: baseX,
    y: baseY,
    width: 340,
    height: 240,
    title: `策划 · ${ad.title || '新建广告'}`,
    model: 'Plain Text',
    text: [ad.brief, ad.sellingPoint && `卖点：${ad.sellingPoint}`, ad.constraints && `全片设定：${ad.constraints}`].filter(Boolean).join('\n\n')
  });

  let maxY = baseY + 260;
  const shotColX = baseX + 430;
  const imgGenColX = baseX + 850;
  const imgResColX = baseX + 1280;

  // Locked master nodes for automatic consistency wiring into shot image cards
  const lockedMasterIds = (ad.masterFrames || [])
    .filter((m) => m.lockedNodeId && existingAllIds.has(m.lockedNodeId))
    .map((m) => m.lockedNodeId);
  const globalImgRefIds = (ad.refs || [])
    .filter((r) => r.kind === 'image' && existingAllIds.has(r.nodeId))
    .map((r) => r.nodeId);

  ad.shots.forEach((shot, idx) => {
    const y = baseY + idx * 400;
    maxY = Math.max(maxY, y + 380);
    const shotNodeId = `ad-shot-${shot.id}`;
    const imgGenId = `ad-img-gen-${shot.id}`;
    const oldImgGen = existingAdNodes.get(imgGenId);

    nodes.push({
      id: shotNodeId,
      adId,
      adRole: 'shot',
      adShotId: shot.id,
      type: 'text',
      x: shotColX,
      y,
      width: 340,
      height: 220,
      title: `镜头 ${String(idx + 1).padStart(2, '0')} · ${shot.title}`,
      model: 'Plain Text',
      text: [shot.visual, shot.motion && `运镜：${shot.motion}`, shot.dialogue && `对白：${shot.dialogue}`].filter(Boolean).join('\n')
    });
    connections.push({ id: `adc-${briefId}-${shotNodeId}`, adId, from: briefId, to: shotNodeId });

    const shotImgRefIds = (shot.refs || [])
      .filter((r) => r.kind === 'image' && existingAllIds.has(r.nodeId))
      .map((r) => r.nodeId);
    const wiredRefIds = [...new Set([...lockedMasterIds, ...globalImgRefIds, ...shotImgRefIds])].slice(0, 6);
    const mergedNeg = [ad.negativePrompt, shot.negativePrompt].filter(Boolean).join(', ');

    nodes.push({
      id: imgGenId,
      adId,
      adRole: 'image',
      adShotId: shot.id,
      type: 'image',
      displayMode: 'generator',
      x: oldImgGen?.x ?? imgGenColX,
      y: oldImgGen?.y ?? y,
      width: oldImgGen?.width ?? 350,
      height: oldImgGen?.height ?? 340,
      title: `分镜图 ${String(idx + 1).padStart(2, '0')} · ${shot.title}`,
      model: ad.imageModel || oldImgGen?.model || 'tela:minimax-h3',
      prompt: shot.imagePrompt || shot.visual,
      negative: mergedNeg || oldImgGen?.negative || '',
      ratio: ad.ratio || '16:9',
      resolution: imageResForRatio(ad.ratio),
      referenceOrder: wiredRefIds,
      status: 'idle'
    });
    connections.push({ id: `adc-${shotNodeId}-${imgGenId}`, adId, from: shotNodeId, to: imgGenId });
    for (const refId of wiredRefIds) {
      connections.push({ id: `adc-ref-${refId}-${imgGenId}`, adId, from: refId, to: imgGenId });
    }
  });

  // Preserve generated image/film results and connect them
  for (const resNode of preserveResults) {
    nodes.push(resNode);
    if (resNode.resultParentId) {
      connections.push({ id: `adc-${resNode.resultParentId}-${resNode.id}`, adId, from: resNode.resultParentId, to: resNode.id });
    }
  }

  // Film generator node
  const filmGenId = `ad-film-gen-${adId}`;
  const filmY = baseY + Math.max(0, Math.floor((ad.shots.length - 1) / 2)) * 400;
  const oldFilm = existingAdNodes.get(filmGenId);
  let tCursor = 0;
  const timelinePrompt = ad.shots
    .map((s, i) => {
      const st = s.start ?? tCursor;
      const dur = s.duration || 0;
      const ed = st + dur;
      tCursor = ed;
      return `[${st.toFixed(1)}s-${ed.toFixed(1)}s] 镜头${i + 1} (${s.title}): ${s.videoPrompt || s.motion || s.visual}`;
    })
    .join('\n');
  const fullFilmPrompt = [
    ad.filmDirection?.trim(),
    ad.constraints?.trim() ? `全片设定：${ad.constraints.trim()}` : '',
    timelinePrompt ? `分镜节奏（共 ${ad.duration} 秒，画幅 ${ad.ratio}）：\n${timelinePrompt}` : ''
  ]
    .filter(Boolean)
    .join('\n\n');

  const filmRefIds = [];
  for (const shot of ad.shots) {
    if (shot.selectedImageId && existingAllIds.has(shot.selectedImageId)) {
      filmRefIds.push(shot.selectedImageId);
    }
  }
  const excludedSet = new Set(ad.excludedFilmRefs || []);
  for (const r of [...(ad.refs || []), ...(ad.shots || []).flatMap((s) => s.refs || []), ...(ad.filmRefs || [])]) {
    if (r.kind !== 'image' && !excludedSet.has(r.nodeId) && existingAllIds.has(r.nodeId)) {
      filmRefIds.push(r.nodeId);
    }
  }
  const uniqueFilmRefIds = [...new Set(filmRefIds)];

  nodes.push({
    id: filmGenId,
    adId,
    adRole: 'film',
    type: 'video',
    displayMode: 'generator',
    x: oldFilm?.x ?? (imgResColX + 440),
    y: oldFilm?.y ?? filmY,
    width: oldFilm?.width ?? 360,
    height: oldFilm?.height ?? 400,
    title: `整片生成 · ${ad.title || '新建广告'}`,
    model: (oldFilm?.model && oldFilm.model !== 'tela:minimax-h3' ? oldFilm.model : '') || defaultFilmModelId || 'tela:minimax-h3',
    prompt: fullFilmPrompt || ad.filmDirection || '',
    ratio: ad.ratio || '16:9',
    resolution: ad.filmResolution || '832x480',
    videoDurationSec: ad.duration || 15,
    videoMode: oldFilm?.videoMode || 'reference-to-video',
    audioMode: ad.audioMode || 'generate',
    steps: ad.renderSteps || 20,
    referenceOrder: uniqueFilmRefIds,
    status: 'idle'
  });

  for (const refId of uniqueFilmRefIds) {
    connections.push({ id: `adc-sel-${refId}-${filmGenId}`, adId, from: refId, to: filmGenId });
  }

  groups.push({
    id: `ad-group-${adId}`,
    adId,
    title: `广告工作台 · ${ad.title || '新建广告'}`,
    x: baseX - 36,
    y: baseY - 52,
    width: imgResColX + 860 - baseX,
    height: Math.max(480, maxY - baseY + 120)
  });

  return { nodes, connections, groups, filmGenId, imgResColX, baseY };
}

export async function handleAdRender(body) {
  const project = await getProject(body.projectId);
  if (!project?.data?.ad) throw new Error('未找到广告项目，请先保存');
  const ad = project.data.ad;
  const { model: defaultFilmModel } = await getAdFilmModelInfo();
  const built = buildAdGraph(project, ad, defaultFilmModel?.id || '');
  const jobIds = [];
  const allNodes = [...project.data.nodes.filter((n) => n.adId !== ad.id), ...built.nodes];
  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));

  if (body.action === 'master') {
    const targetIds = Array.isArray(body.masterIds) && body.masterIds.length
      ? body.masterIds
      : body.masterId
        ? [body.masterId]
        : (ad.masterFrames || []).map((m) => m.id);

    for (const masterId of targetIds) {
      const master = (ad.masterFrames || []).find((m) => m.id === masterId);
      if (!master) throw new Error(`未找到母版定义: ${masterId}`);
      const basePrompt = (master.prompt || '').trim();
      if (!basePrompt) throw new Error(`母版「${master.title}」缺少生成提示词`);

      const refItems = (master.refs || []).filter((r) => r.kind === 'image').slice(0, 4);
      const refPaths = [...new Set(refItems.map((r) => nodeMap.get(r.nodeId)?.filePath).filter(Boolean))];
      const uploadCheck = await checkUploadFilesWithManifest(refPaths, master.id === 'MASTER_CAST' ? 'AI_ACTING' : 'PRODUCT_LOCKED');
      if (!uploadCheck.ok) {
        throw new Error(`发图前硬门控拦截（母版 ${master.title}）：\n${uploadCheck.errors.join('\n')}`);
      }

      const categoryHint = {
        MASTER_CAST: '【角色母版标准】人物面部清晰正面/半侧面展示，五官自然稳定、服装与手持物细节清楚，用于锁定全片演员身份。',
        MASTER_PRODUCT: '【产品母版标准】严格还原参考图中的产品真实外观、结构比例、材质与关键硬件细节，无畸变、无多余文字。',
        MASTER_ROOM_TV: '【环境母版标准】清晰呈现固定机位下的完整空间透视、墙面材质、家具位置与基础环境光，作为全片场景底板。',
        MASTER_STYLE: '【风格母版标准】呈现全片目标电影摄影影调、色彩层次、光比与质感，作为全片视觉调色基准。'
      }[master.id] || '';

      const refRules = refItems
        .map((r, rIdx) => (r.role?.trim() ? `参考图${rIdx + 1} 边界：${r.role.trim()}` : ''))
        .filter(Boolean);
      const prompt = [
        basePrompt,
        categoryHint,
        ad.constraints?.trim() ? `【全片一致性与限制边界】\n${ad.constraints.trim().slice(0, 1200)}` : '',
        refRules.length ? `【参考图绑定与防污染边界】\n${refRules.join('\n')}` : '',
        ad.negativePrompt?.trim() ? `【严禁出现/排除项】${ad.negativePrompt.trim()}` : ''
      ]
        .filter(Boolean)
        .join('\n\n');

      const existingCount = built.nodes.filter((n) => n.adRole === 'master-result' && n.adShotId === master.id).length;
      const resultId = `ad-master-res-${master.id}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
      const mIdx = (ad.masterFrames || []).findIndex((m) => m.id === master.id);
      const resNode = {
        id: resultId,
        adId: ad.id,
        adRole: 'master-result',
        adShotId: master.id,
        type: 'image',
        model: 'Viewer',
        displayMode: 'full',
        resultParentId: `ad-brief-${ad.id}`,
        x: 80 + Math.max(0, mIdx) * 390,
        y: built.baseY - 520 - existingCount * 500,
        width: 340,
        height: ad.ratio === '9:16' ? 460 : ad.ratio === '16:9' ? 235 : 340,
        title: `${master.title} #${existingCount + 1}`,
        ratio: ad.ratio || '9:16',
        status: 'queued',
        phase: '排队中…',
        percent: 4,
        usedPrompt: prompt,
        createdAt: Date.now()
      };
      built.nodes.push(resNode);
      const job = await enqueueJob({
        projectId: project.id,
        sourceNodeId: `ad-brief-${ad.id}`,
        targetNodeId: resultId,
        kind: 'image',
        model: ad.imageModel || 'tela:minimax-h3',
        prompt,
        negative: ad.negativePrompt || '',
        ratio: ad.ratio || '9:16',
        resolution: imageResForRatio(ad.ratio),
        references: refPaths
      });
      resNode.jobId = job.id;
      jobIds.push(job.id);
    }
  } else if (body.action === 'image') {
    const shotIds = Array.isArray(body.shotIds) && body.shotIds.length ? body.shotIds : ad.shots.map((s) => s.id);
    const masterList = ad.masterFrames || [];
    const getMaster = (id) => masterList.find((m) => m.id === id);

    for (const shotId of shotIds) {
      const idx = ad.shots.findIndex((s) => s.id === shotId);
      const shot = ad.shots[idx];
      if (!shot) continue;
      const genId = `ad-img-gen-${shot.id}`;
      const existingCount = built.nodes.filter((n) => n.adRole === 'image-result' && n.adShotId === shot.id).length;
      const resultId = `ad-img-res-${shot.id}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
      const basePrompt = (shot.imagePrompt || shot.visual || '').trim();
      if (!basePrompt) throw new Error(`镜头 ${idx + 1} 缺少生图提示词`);

      // Build prioritized 4-Master Consistency Injection references + explicit identity locks
      const autoMasterRefs = [];
      const styleDirectives = [];
      const mCast = getMaster('MASTER_CAST');
      const mProd = getMaster('MASTER_PRODUCT');
      const mRoom = getMaster('MASTER_ROOM_TV');
      const mStyle = getMaster('MASTER_STYLE');

      const wantsProduct = shot.pipelineMode === 'PRODUCT_LOCKED' || shot.pipelineMode === 'SYNC_COMP_OR_3D' || shot.cameraVisible === true || !shot.pipelineMode;
      const wantsRoom = shot.pipelineMode !== 'AI_ACTING' || !shot.pipelineMode;

      if (mCast?.lockedNodeId && mCast.injectMode !== 'off') {
        autoMasterRefs.push({
          nodeId: mCast.lockedNodeId,
          kind: 'image',
          role: '【角色母版·强制锁定】人物五官、年龄、发型、服装与手持物必须与本图完全一致，严禁换人或换装'
        });
      }
      if (mProd?.lockedNodeId && mProd.injectMode !== 'off' && (mProd.injectMode === 'all' || wantsProduct)) {
        autoMasterRefs.push({
          nodeId: mProd.lockedNodeId,
          kind: 'image',
          role: '【产品母版·强制锁定】产品外观、比例、材质与标志性结构细节必须与本图严格一致，严禁变形'
        });
      }
      if (mRoom?.lockedNodeId && mRoom.injectMode !== 'off' && (mRoom.injectMode === 'all' || wantsRoom)) {
        autoMasterRefs.push({
          nodeId: mRoom.lockedNodeId,
          kind: 'image',
          role: '【环境母版·强制锁定】房间墙面材质、家具布局、电视位置与基础灯光曝光必须与本图保持一致'
        });
      }
      if (mStyle && mStyle.injectMode !== 'off') {
        if (mStyle.prompt?.trim()) styleDirectives.push(mStyle.prompt.trim().slice(0, 300));
        if (mStyle.lockedNodeId && (mStyle.injectMode === 'all' || autoMasterRefs.length < 4)) {
          autoMasterRefs.push({
            nodeId: mStyle.lockedNodeId,
            kind: 'image',
            role: '【风格母版·强制锁定】全片影调、色彩科学、对比度与商业电影质感必须与本图高度统一'
          });
        }
      }

      const mergedRefItems = [...autoMasterRefs, ...(shot.refs || []), ...(ad.refs || [])].filter((r) => r.kind === 'image');
      const seenRefNodeIds = new Set();
      const uniqueRefItems = mergedRefItems
        .filter((r) => {
          if (seenRefNodeIds.has(r.nodeId)) return false;
          seenRefNodeIds.add(r.nodeId);
          return true;
        })
        .slice(0, 4);
      const refs = uniqueRefItems.map((r) => nodeMap.get(r.nodeId)?.filePath).filter(Boolean);

      // Hard upload pre-flight gate (manifest + pipeline boundaries)
      const uploadCheck = await checkUploadFilesWithManifest(refs, shot.pipelineMode || '');
      if (!uploadCheck.ok) {
        throw new Error(`发图前硬门控拦截（${shot.title}）：\n${uploadCheck.errors.join('\n')}`);
      }

      const combinedNeg = [ad.negativePrompt, shot.negativePrompt].filter(Boolean).join(', ');
      const refRules = uniqueRefItems
        .map((r, rIdx) => (r.role?.trim() ? `参考图${rIdx + 1}：${r.role.trim()}` : ''))
        .filter(Boolean);
      const prompt = [
        basePrompt,
        refRules.length ? `【母版与参考图严格一致约束（按输入图顺序一一对应）】\n${refRules.join('\n')}` : '',
        styleDirectives.length ? `【风格母版视觉基调】${styleDirectives.join(' ')}` : '',
        ad.constraints?.trim() ? `【全片一致性与限制边界】\n${ad.constraints.trim().slice(0, 1200)}` : '',
        combinedNeg ? `【严禁出现/排除项】${combinedNeg}` : ''
      ]
        .filter(Boolean)
        .join('\n\n');

      const resNode = {
        id: resultId,
        adId: ad.id,
        adRole: 'image-result',
        adShotId: shot.id,
        type: 'image',
        model: 'Viewer',
        displayMode: 'full',
        resultParentId: genId,
        x: built.imgResColX + existingCount * 380,
        y: built.baseY + idx * 480,
        width: 340,
        height: ad.ratio === '9:16' ? 460 : ad.ratio === '16:9' ? 235 : 340,
        title: `候选图 ${String(idx + 1).padStart(2, '0')} · #${existingCount + 1}`,
        ratio: ad.ratio || '16:9',
        status: 'queued',
        phase: '排队中…',
        percent: 4,
        usedPrompt: prompt,
        createdAt: Date.now()
      };
      built.nodes.push(resNode);
      built.connections.push({ id: `adc-${genId}-${resultId}`, adId: ad.id, from: genId, to: resultId });

      const job = await enqueueJob({
        projectId: project.id,
        sourceNodeId: genId,
        targetNodeId: resultId,
        kind: 'image',
        model: ad.imageModel || 'tela:minimax-h3',
        prompt,
        negative: combinedNeg,
        ratio: ad.ratio || '16:9',
        resolution: imageResForRatio(ad.ratio),
        references: [...new Set(refs)]
      });
      resNode.jobId = job.id;
      jobIds.push(job.id);
    }
  } else if (body.action === 'film') {
    const excluded = new Set(ad.excludedFilmRefs || []);
    const selectedImagePaths = [];
    for (const shot of ad.shots) {
      const n = shot.selectedImageId ? nodeMap.get(shot.selectedImageId) : null;
      if (n?.filePath) selectedImagePaths.push(n.filePath);
    }
    const extraRefs = [...(ad.refs || []), ...ad.shots.flatMap((s) => s.refs || []), ...(ad.filmRefs || [])]
      .filter((r) => r.kind !== 'image' && !excluded.has(r.nodeId))
      .map((r) => nodeMap.get(r.nodeId)?.filePath)
      .filter(Boolean);

    let cursor = 0;
    const timelineLines = ad.shots.map((s, i) => {
      const start = s.start ?? cursor;
      const dur = s.duration || 0;
      const end = start + dur;
      cursor = end;
      return `[${start.toFixed(1)}s-${end.toFixed(1)}s] 镜头${i + 1} (${s.title}): ${s.videoPrompt || s.motion || s.visual}`;
    });
    const fullPrompt = [
      ad.filmDirection?.trim(),
      ad.constraints?.trim() ? `全片设定：${ad.constraints.trim()}` : '',
      `分镜节奏（共 ${ad.duration} 秒，画幅 ${ad.ratio}）：\n${timelineLines.join('\n')}`
    ].filter(Boolean).join('\n\n');

    const { model: filmModel } = await getAdFilmModelInfo();
    const existingFilms = built.nodes.filter((n) => n.adRole === 'film-result').length;
    const resultId = `ad-film-res-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const filmGen = built.nodes.find((n) => n.id === built.filmGenId);
    const resNode = {
      id: resultId,
      adId: ad.id,
      adRole: 'film-result',
      type: 'video',
      model: 'Viewer',
      displayMode: 'full',
      resultParentId: built.filmGenId,
      x: (filmGen?.x || 1720) + 440,
      y: (filmGen?.y || 80) + existingFilms * 40,
      width: 360,
      height: ad.ratio === '9:16' ? 480 : 250,
      title: `整片成片 #${existingFilms + 1}`,
      ratio: ad.ratio || '16:9',
      status: 'queued',
      phase: '排队中…',
      percent: 4,
      usedPrompt: fullPrompt,
      createdAt: Date.now()
    };
    built.nodes.push(resNode);
    built.connections.push({ id: `adc-${built.filmGenId}-${resultId}`, adId: ad.id, from: built.filmGenId, to: resultId });

    const job = await enqueueJob({
      projectId: project.id,
      sourceNodeId: built.filmGenId,
      targetNodeId: resultId,
      kind: 'video',
      model: filmModel?.id || 'tela:minimax-h3',
      prompt: fullPrompt,
      ratio: ad.ratio || '16:9',
      resolution: ad.filmResolution || '832x480',
      videoDurationSec: ad.duration || 15,
      audioMode: ad.audioMode || 'generate',
      steps: ad.renderSteps || 20,
      videoMode: 'reference-to-video',
      references: [...new Set([...selectedImagePaths, ...extraRefs])]
    });
    resNode.jobId = job.id;
    jobIds.push(job.id);
  }

  const nextRev = (project.adGraphRevision || 0) + 1;
  project.adGraphRevision = nextRev;
  project.data.nodes = [...project.data.nodes.filter((n) => n.adId !== ad.id), ...built.nodes];
  project.data.connections = [...project.data.connections.filter((c) => c.adId !== ad.id), ...built.connections];
  project.data.groups = [...project.data.groups.filter((g) => g.adId !== ad.id), ...built.groups];
  await saveProject(project.id, project);

  const patch = {
    projectId: project.id,
    revision: nextRev,
    nodes: built.nodes,
    connections: built.connections,
    groups: built.groups
  };
  broadcastEvent('agent-graph', { projectId: project.id, scope: 'ad', adGraphRevision: nextRev });
  return { patch, jobIds };
}

export async function getAdGraph(projectId) {
  const project = await getProject(projectId);
  if (!project) throw new Error('项目不存在');
  return {
    patch: {
      projectId: project.id,
      revision: project.adGraphRevision || 0,
      nodes: project.data.nodes.filter((n) => n.adId),
      connections: project.data.connections.filter((c) => c.adId),
      groups: project.data.groups.filter((g) => g.adId)
    }
  };
}
