export const defaultCvPolicy = {
  maxFileSizeMB: 10,
  supportedFormats: ['pdf', 'doc', 'docx'],
  cvScoreEnabled: true,
}

export function cvFileError(file, policy) {
  if (!file) return ''
  const formats = policy.supportedFormats
  if (!formats.length) return 'Hệ thống đang tạm ngưng nhận file CV.'
  if (!formats.some((ext) => file.name.toLowerCase().endsWith('.' + ext))) {
    return 'Định dạng hỗ trợ gồm ' + formats.join(', ').toUpperCase() + '.'
  }
  if (file.size > policy.maxFileSizeMB * 1024 * 1024) {
    return `Dung lượng file vượt quá giới hạn ${policy.maxFileSizeMB} MB.`
  }
  return ''
}
