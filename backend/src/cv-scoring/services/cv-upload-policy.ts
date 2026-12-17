import { BadRequestException } from '@nestjs/common';

// A CV is stored inline in a MongoDB document. Reserve space for the rest of
// the record (scores, feedback, etc.) below the 16 MiB BSON limit.
export const MAX_CV_SIZE_MB = 15;
export const cvUploadOptions = {
  // Busboy emits the limit event at the exact threshold.
  limits: { fileSize: MAX_CV_SIZE_MB * 1024 * 1024 + 1, files: 1 },
};

type UploadSettings = {
  maxFileSizeMB?: number;
  supportedFormats?: string[];
};

export function uploadPolicy(settings?: UploadSettings) {
  const max = settings?.maxFileSizeMB;
  const allowed = settings?.supportedFormats;
  const formats = ['pdf', 'doc', 'docx'];
  return {
    maxFileSizeMB:
      typeof max === 'number' && Number.isInteger(max) && max >= 1
        ? Math.min(max, MAX_CV_SIZE_MB)
        : 10,
    supportedFormats: Array.isArray(allowed)
      ? formats.filter((ext) => allowed.includes(ext))
      : formats,
  };
}

export function validateMaxSize(settings: UploadSettings) {
  const max = settings?.maxFileSizeMB;
  if (
    max !== undefined &&
    (!Number.isInteger(max) || max < 1 || max > MAX_CV_SIZE_MB)
  ) {
    throw new BadRequestException(
      'Dung lượng CV tối đa phải từ 1 đến ' + MAX_CV_SIZE_MB + ' MB.',
    );
  }
}
