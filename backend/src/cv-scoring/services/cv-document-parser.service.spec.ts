import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CvDocumentParser, documentMime } from './cv-document-parser.service';

const fixture = (ext: string) =>
  readFileSync(join(__dirname, '../../../test/fixtures/resume.' + ext));
const parser = new CvDocumentParser();

describe('document parser', () => {
  it.each(['docx', 'doc'])('reads a Vietnamese %s document', async (ext) => {
    const { text, mimeType } = await parser.parse(
      fixture(ext),
      'CV.' + ext.toUpperCase(),
    );
    expect(text).toMatch(/Nguyễn Minh An\n+Backend Developer/);
    expect(text).toContain('Kỹ năng');
    expect(text).toContain('Docker');
    expect(mimeType).toContain('word');
  });
  it('explains how to proceed when the optional DOC reader is missing', async () => {
    const path = process.env.PATH;
    try {
      process.env.PATH = '';
      await expect(parser.parse(fixture('doc'), 'CV.doc')).rejects.toThrow(
        'Antiword',
      );
    } finally {
      process.env.PATH = path;
    }
  });

  it('recognises PDF bytes even for legacy records without a name', () => {
    expect(documentMime(fixture('pdf'))).toBe('application/pdf');
  });
  it('rejects empty, damaged and renamed documents', async () => {
    await expect(parser.parse(Buffer.alloc(0))).rejects.toThrow(
      'không có nội dung',
    );
    await expect(parser.parse(fixture('txt'), 'bad.doc')).rejects.toThrow(
      'Không thể đọc',
    );
    await expect(parser.parse(fixture('docx'), 'wrong.pdf')).rejects.toThrow(
      'không khớp',
    );
    await expect(parser.parse(fixture('doc').subarray(0, 20))).rejects.toThrow(
      'Không thể đọc',
    );
  });
});
