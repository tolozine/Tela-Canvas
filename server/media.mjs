import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DATA_DIR, UPLOADS_DIR, OUTPUTS_DIR, ensureDataDirs } from './storage.mjs';

const execFileAsync = promisify(execFile);

const MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac'
};

export function detectKindByExt(fileName) {
  const ext = path.extname(fileName || '').toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'].includes(ext)) return 'image';
  if (['.mp4', '.mov', '.webm', '.mkv', '.avi'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.aac'].includes(ext)) return 'audio';
  return 'unknown';
}

export function mimeForFile(filePath) {
  return MIME_TYPES[path.extname(filePath || '').toLowerCase()] || 'application/octet-stream';
}

export function toPortableMediaPath(filePath) {
  if (!filePath) return '';
  const norm = String(filePath).trim().replace(/\\/g, '/');
  // Match .../data/uploads/<file>, .../uploads/<file>, uploads/<file>, or outputs/<file>
  const m = /(?:^|\/)(?:data\/)?(uploads|outputs)\/([^/?#]+)$/i.exec(norm);
  if (m && m[2] && m[2] !== '.' && m[2] !== '..' && !m[2].includes('..')) {
    return `${m[1].toLowerCase()}/${m[2]}`;
  }
  return norm;
}

export function mediaUrlForPath(filePath) {
  return `/media/file?path=${encodeURIComponent(toPortableMediaPath(filePath))}`;
}

export function resolveSafeMediaPath(requestedPath) {
  if (!requestedPath) return null;
  const raw = String(requestedPath).trim();
  const norm = raw.replace(/\\/g, '/');
  const allowedRoots = [path.resolve(UPLOADS_DIR), path.resolve(OUTPUTS_DIR)];

  // 1. Direct match inside current machine's uploads/ or outputs/ (relative or absolute)
  const direct = path.isAbsolute(raw)
    ? path.resolve(raw)
    : path.resolve(DATA_DIR, norm);
  if (allowedRoots.some((root) => direct === root || direct.startsWith(root + path.sep))) {
    return direct;
  }

  // 2. Cross-machine / cross-OS portable remap: extract (uploads|outputs)/<filename>
  const m = /(?:^|\/)(?:data\/)?(uploads|outputs)\/([^/?#]+)$/i.exec(norm);
  if (m && m[2] && m[2] !== '.' && m[2] !== '..' && !m[2].includes('..')) {
    const bucket = m[1].toLowerCase() === 'uploads' ? UPLOADS_DIR : OUTPUTS_DIR;
    const remapped = path.resolve(bucket, m[2]);
    if (allowedRoots.some((root) => remapped === root || remapped.startsWith(root + path.sep))) {
      return remapped;
    }
  }

  return null;
}

export async function probeMedia(filePath) {
  const actualPath = resolveSafeMediaPath(filePath) || filePath;
  const kind = detectKindByExt(actualPath);
  const meta = { kind, width: 0, height: 0, duration: 0 };
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      actualPath
    ], { timeout: 8000 });
    const parsed = JSON.parse(stdout);
    const vStream = (parsed.streams || []).find((s) => s.codec_type === 'video');
    const aStream = (parsed.streams || []).find((s) => s.codec_type === 'audio');
    if (vStream) {
      meta.width = Number(vStream.width) || 0;
      meta.height = Number(vStream.height) || 0;
    }
    const dur = Number(parsed.format?.duration || vStream?.duration || aStream?.duration || 0);
    if (Number.isFinite(dur) && dur > 0) meta.duration = Number(dur.toFixed(2));
    if (meta.kind === 'unknown') {
      if (vStream && meta.duration > 0.2) meta.kind = 'video';
      else if (vStream) meta.kind = 'image';
      else if (aStream) meta.kind = 'audio';
    }
  } catch {
    // ffprobe optional fallback
  }
  return meta;
}

function sanitizeFileName(rawName, fallbackExt = '.bin') {
  const base = path.basename(rawName || 'file');
  const clean = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  if (!clean) return `file_${Date.now()}${fallbackExt}`;
  return clean.slice(0, 140);
}

export async function saveUploadedBuffer(buffer, rawName) {
  await ensureDataDirs();
  const originalName = sanitizeFileName(rawName);
  const ext = path.extname(originalName) || '.bin';
  const stem = path.basename(originalName, ext).slice(0, 60);
  const storedName = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}-${stem}${ext}`;
  const fullPath = path.join(UPLOADS_DIR, storedName);
  await fsp.writeFile(fullPath, buffer);
  const meta = await probeMedia(fullPath);
  const portablePath = toPortableMediaPath(fullPath);
  return {
    fileName: originalName,
    filePath: portablePath,
    url: mediaUrlForPath(portablePath),
    kind: meta.kind,
    width: meta.width,
    height: meta.height,
    duration: meta.duration
  };
}

export async function saveOutputBuffer(buffer, prefix = 'gen', ext = '.png') {
  await ensureDataDirs();
  const safeExt = ext.startsWith('.') ? ext : `.${ext}`;
  const fileName = `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}${safeExt}`;
  const fullPath = path.join(OUTPUTS_DIR, fileName);
  await fsp.writeFile(fullPath, buffer);
  const stat = await fsp.stat(fullPath);
  const meta = await probeMedia(fullPath);
  const portablePath = toPortableMediaPath(fullPath);
  return {
    fileName,
    filePath: portablePath,
    url: mediaUrlForPath(portablePath),
    kind: meta.kind === 'unknown' ? (['.mp4', '.webm', '.mov'].includes(safeExt) ? 'video' : 'image') : meta.kind,
    width: meta.width,
    height: meta.height,
    duration: meta.duration,
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs
  };
}

export async function fileToDataUrl(filePath) {
  const safe = resolveSafeMediaPath(filePath);
  if (!safe) throw new Error('媒体文件路径不在允许范围内');
  const buf = await fsp.readFile(safe);
  const mime = mimeForFile(safe);
  return {
    mime,
    base64: buf.toString('base64'),
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    buffer: buf,
    fileName: path.basename(safe)
  };
}

export async function serveMediaFile(req, res, requestedPath) {
  const fullPath = resolveSafeMediaPath(requestedPath);
  if (!fullPath) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '禁止访问该文件路径' }));
    return;
  }
  let stat;
  try {
    stat = await fsp.stat(fullPath);
    if (!stat.isFile()) throw new Error('not file');
  } catch {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '媒体文件不存在' }));
    return;
  }

  const mime = mimeForFile(fullPath);
  const total = stat.size;
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const start = match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2] || 0));
    const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
    if (start > end || start >= total || start < 0) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': mime,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Cache-Control': 'private, max-age=3600'
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    'Cache-Control': 'private, max-age=3600'
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(fullPath).pipe(res);
}
