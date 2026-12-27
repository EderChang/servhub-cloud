import { BadRequestException } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';

/** 等保二级：上传文件类型白名单（按扩展名）+ 常见文件魔数校验 */
const ALLOWED_EXTENSIONS = new Set([
  // 图片
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp',
  // 文档
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv',
  // 压缩包
  'zip', 'rar', '7z',
  // 音视频
  'mp4', 'webm', 'mov', 'avi', 'mkv', 'mpg', 'mpeg', 'mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac',
]);

/** 明确禁止的可执行/脚本/富交互类型，任何业务都不允许上传 */
const FORBIDDEN_EXTENSIONS = new Set([
  'exe', 'dll', 'com', 'bat', 'cmd', 'scr', 'msi', 'jar', 'sh', 'bash', 'zsh',
  'ps1', 'vbs', 'vbe', 'js', 'mjs', 'cjs', 'jsp', 'php', 'asp', 'aspx', 'py', 'pl', 'rb',
  'hta', 'reg', 'lnk', 'apk', 'ipa', 'dmg', 'svg', 'svgz', 'swf',
]);

/** HTML 课件只允许挂载到培训课时实体（TrainingLesson），由专用沙箱端点输出 */
const ALLOWED_HTML_EXTENSIONS = new Set(['html', 'htm']);
const HTML_ENTITY_TYPES = new Set(['TrainingLesson']);

function magicMatches(buffer: Buffer, ext: string): boolean {
  const starts = (bytes: number[]) => bytes.every((byte, index) => buffer[index] === byte);
  const ascii = (offset: number, text: string) =>
    buffer.length >= offset + text.length &&
    buffer.subarray(offset, offset + text.length).toString('latin1') === text;
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return starts([0xff, 0xd8, 0xff]);
    case 'png':
      return starts([0x89, 0x50, 0x4e, 0x47]);
    case 'gif':
      return ascii(0, 'GIF8');
    case 'bmp':
      return ascii(0, 'BM');
    case 'webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case 'pdf':
      return ascii(0, '%PDF');
    case 'zip':
    case 'docx':
    case 'xlsx':
    case 'pptx':
      return starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]);
    case 'doc':
    case 'xls':
    case 'ppt':
      return starts([0xd0, 0xcf, 0x11, 0xe0]);
    case 'rar':
      return ascii(0, 'Rar!');
    case '7z':
      return starts([0x37, 0x7a, 0xbc, 0xaf]);
    case 'mp4':
    case 'mov':
    case 'm4a':
      return ascii(4, 'ftyp');
    case 'webm':
    case 'mkv':
      return starts([0x1a, 0x45, 0xdf, 0xa3]);
    case 'avi':
      return ascii(0, 'RIFF') && ascii(8, 'AVI');
    case 'wav':
      return ascii(0, 'RIFF') && ascii(8, 'WAVE');
    case 'mp3':
      return ascii(0, 'ID3') || starts([0xff, 0xfb]) || starts([0xff, 0xf3]) || starts([0xff, 0xf2]);
    case 'ogg':
    case 'ogv':
      return ascii(0, 'OggS');
    case 'flac':
      return ascii(0, 'fLaC');
    default:
      // 纯文本类（txt/md/csv）与 html 课件按文本处理，只检查非二进制可执行特征
      return true;
  }
}

/**
 * 上传文件合法性校验：
 * 1) 扩展名白名单 + 禁止脚本/可执行文件（SVG/HTML 等富交互类型默认拒绝）；
 * 2) 读取文件头校验魔数，防止改扩展名绕过；
 * 3) HTML 仅允许培训课时课件（TrainingLesson），由沙箱响应头隔离。
 */
export async function assertUploadAllowed(
  file: Express.Multer.File,
  relatedEntityType: string,
): Promise<void> {
  const original = String(file.originalname || '');
  const ext = path.extname(original).replace(/^\./, '').toLowerCase();
  if (!ext) {
    throw new BadRequestException('上传文件必须包含扩展名');
  }
  if (FORBIDDEN_EXTENSIONS.has(ext)) {
    throw new BadRequestException(`出于安全考虑，不允许上传 .${ext} 类型文件`);
  }
  if (ALLOWED_HTML_EXTENSIONS.has(ext)) {
    if (!HTML_ENTITY_TYPES.has(relatedEntityType)) {
      throw new BadRequestException('HTML 文件仅允许作为培训课时课件上传');
    }
  } else if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new BadRequestException(
      `不支持的文件类型 .${ext}，请上传图片、文档、压缩包或音视频文件`,
    );
  }

  const handle = await fs.open(file.path, 'r');
  try {
    const buffer = Buffer.alloc(32);
    const { bytesRead } = await handle.read(buffer, 0, 32, 0);
    const head = buffer.subarray(0, bytesRead);
    if (!magicMatches(head, ext)) {
      throw new BadRequestException('文件内容与扩展名不匹配，请确认文件未被篡改或损坏');
    }
    // 纯文本类文件禁止包含空字节（伪装二进制）
    if (['txt', 'md', 'csv', 'html', 'htm'].includes(ext) && head.includes(0)) {
      throw new BadRequestException('文本文件包含非法二进制内容');
    }
  } finally {
    await handle.close();
  }
}
