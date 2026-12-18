import type { RequirementMatch } from './evidence';

// Keep canonical keys stable in the API and use readable names only in prose.
const display: Record<string, string> = {
  nodejs: 'Node.js',
  nestjs: 'NestJS',
  nextjs: 'Next.js',
  nuxtjs: 'Nuxt',
  mongodb: 'MongoDB',
  postgresql: 'PostgreSQL',
  restful: 'REST API',
  api: 'API',
  mysql: 'MySQL',
  sql: 'SQL',
  'sql server': 'SQL Server',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  'c++': 'C++',
  'c#': 'C#',
  '.net': '.NET',
  php: 'PHP',
  'spring boot': 'Spring Boot',
  'power bi': 'Power BI',
  'ci/cd': 'CI/CD',
  'ui/ux': 'UI/UX',
  aws: 'AWS',
  'machine learning': 'học máy',
  accounting: 'kế toán',
  'financial reporting': 'báo cáo tài chính',
  'data analysis': 'phân tích dữ liệu',
  'software development': 'phát triển phần mềm',
  'project management': 'quản lý dự án',
  english: 'tiếng Anh',
};
function name(key: string) {
  return display[key] ?? key[0].toUpperCase() + key.slice(1);
}
export function skillNames(row: RequirementMatch) {
  return row.alternatives.map(name).join(' hoặc ');
}

export function explainRequirement(r: RequirementMatch) {
  const skill = skillNames(r);
  const selected = r.alternatives.length > 1 ? ` (${name(r.skill)})` : '';
  switch (r.status) {
    case 'related':
      return `CV có ${name(r.related!)}, một kỹ năng liên quan. Chưa thấy bằng chứng trực tiếp về ${skill}.`;
    case 'missing':
      return `Chưa tìm thấy ${skill} trong CV.`;
    case 'short':
    case 'met': {
      const duration =
        r.source === 'declared'
          ? `CV ghi ${r.months} tháng sử dụng ${skill}${selected}`
          : `Các công việc có nhắc đến ${skill}${selected} kéo dài tổng cộng ${r.months} tháng`;
      return `${duration}, ${r.status === 'met' ? 'đạt' : 'dưới'} mức ${r.minimumMonths} tháng.`;
    }
    case 'unknown':
      return `CV có ${skill}${selected} nhưng chưa đủ thông tin xác nhận ${r.minimumMonths} tháng.`;
    case 'direct':
      return `Tìm thấy ${skill}${selected} trong ${r.source === 'work' ? 'mục kinh nghiệm' : r.source === 'project' ? 'mục dự án' : 'CV'}.`;
  }
}
