import { uploadPolicy } from './cv-upload-policy';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { extractRawText } from 'mammoth';

const formats = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
};

function detectFormat(bytes: Buffer): keyof typeof formats {
  if (!bytes.length)
    throw new BadRequestException('File CV không có nội dung.');
  if (bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return 'pdf';
  if (bytes.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1') return 'doc';
  if (
    bytes.subarray(0, 4).toString('hex') === '504b0304' &&
    bytes.includes('word/document.xml') &&
    bytes.includes('[Content_Types].xml')
  )
    return 'docx';
  throw new BadRequestException(
    'Không thể đọc file CV. Hãy kiểm tra lại định dạng tài liệu.',
  );
}

export function documentMime(bytes: Buffer, fileName?: string) {
  const format = detectFormat(bytes);
  if (fileName && extname(fileName).toLowerCase() !== '.' + format) {
    throw new BadRequestException(
      'Định dạng file không khớp với phần mở rộng.',
    );
  }
  return formats[format];
}

export function validateUpload(
  file: Express.Multer.File,
  settings: {
    maxFileSizeMB: number;
    supportedFormats: string[];
  },
) {
  const { maxFileSizeMB, supportedFormats } = uploadPolicy(settings);
  if (file.size > maxFileSizeMB * 1024 * 1024) {
    throw new BadRequestException(
      'Dung lượng file vượt quá giới hạn ' + maxFileSizeMB + 'MB.',
    );
  }
  const bytes = Buffer.from(file.originalname, 'latin1');
  const name = bytes.toString('utf8');
  if (
    !name.includes('\uFFFD') &&
    bytes.toString('latin1') === file.originalname
  )
    file.originalname = name;
  if (
    !supportedFormats.includes(
      extname(file.originalname).slice(1).toLowerCase(),
    )
  ) {
    throw new BadRequestException(
      'Định dạng file không được hỗ trợ. Hãy dùng ' +
        supportedFormats.join(', ') +
        '.',
    );
  }
  return documentMime(file.buffer, file.originalname);
}

function extractDoc(bytes: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'antiword',
      ['-m', 'UTF-8.txt', '-'],
      {
        timeout: 15000,
        maxBuffer: 4 * 1024 * 1024,
        // The converter only needs its executable and character mapping paths.
        env: {
          PATH: process.env.PATH,
          ANTIWORDHOME: process.env.ANTIWORDHOME,
          LANG: 'C.UTF-8',
        },
      },
      (error, stdout) => {
        if (error?.code === 'ENOENT') {
          reject(
            new ServiceUnavailableException(
              'Máy chủ thiếu Antiword. Vui lòng dùng PDF hoặc DOCX.',
            ),
          );
        } else if (error)
          reject(new Error('Antiword failed', { cause: error }));
        else resolve(stdout);
      },
    );
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      // Early exit (invalid document or missing binary) is handled in the callback.
      if (error.code !== 'EPIPE') reject(error);
    });
    child.stdin?.end(bytes);
  });
}

async function extractPdf(bytes: Buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const { items } = await page.getTextContent();
      const text = items
        .filter((item) => 'str' in item)
        .sort((a, b) => {
          const delta = Number(b.transform[5]) - Number(a.transform[5]);
          return Math.abs(delta) > 5
            ? delta
            : Number(a.transform[4]) - Number(b.transform[4]);
        });
      const lines: string[] = [];
      let y: number | undefined;
      for (const item of text) {
        if (!item.str.trim()) continue;
        const nextY = Number(item.transform[5]);
        if (y === undefined || Math.abs(y - nextY) > 5) lines.push(item.str);
        else lines[lines.length - 1] += ' ' + item.str;
        y = nextY;
      }
      pages.push(lines.join('\n'));
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {
    await task.destroy();
  }
}

@Injectable()
export class CvDocumentParser {
  async parse(buffer: Buffer, fileName?: string) {
    const mimeType = documentMime(buffer, fileName);
    try {
      const raw =
        mimeType === formats.pdf
          ? await extractPdf(buffer)
          : mimeType === formats.docx
            ? (await extractRawText({ buffer })).value
            : await extractDoc(buffer);
      const text = raw
        .normalize('NFC')
        .replace(/\r\n?/g, '\n')
        .replace(/[\uFFFD\u200B\uFEFF]/g, '')
        .split('\n')
        .map((line) =>
          line
            .trim()
            .replace(/(?:\b[A-Z] ){3,}[A-Z]\b/g, (s) => s.replaceAll(' ', ''))
            .replace(/[^\S\n]+/g, ' '),
        )
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!text)
        throw new BadRequestException(
          mimeType === formats.pdf
            ? 'Không tìm thấy văn bản trong PDF. Vui lòng tải CV có thể chọn và sao chép văn bản.'
            : 'File CV không có nội dung.',
        );
      return { text, mimeType };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ServiceUnavailableException
      )
        throw error;
      throw new BadRequestException('Không thể đọc file CV.');
    }
  }
}
