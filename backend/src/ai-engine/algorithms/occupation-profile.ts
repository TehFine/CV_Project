import { prepareLines } from './fit-v4/requirements';

// These signals describe fields of work. They cannot certify an individual
// skill or its duration. Broad terms receive less weight than specific titles.
const occupations: [string, number, RegExp][] = [
  [
    'accounting',
    1,
    /\b(?:accountants?|accountancy|accounting|bookkeep(?:er|ing)|general ledger|ke toan|so cai)\b/g,
  ],
  [
    'payroll',
    0.75,
    /\b(?:accounts? (?:payable|receivable|clerk)|payroll|billing|collections?|cong no|tinh luong)\b/g,
  ],
  [
    'audit',
    0.8,
    /\b(?:audit(?:ing|ors?)?|internal controls|compliance|tax(?:ation)?|gaap|cpa|kiem toan|kiem soat noi bo)\b/g,
  ],
  [
    'finance',
    1,
    /\b(?:finance|financial (?:analyst|analysis|accounting|reporting|services)|budget(?:ing)?|bank(?:ing|er)?|investment|loan|credit|mortgage|risk management|tai chinh|tin dung|ngan hang)\b/g,
  ],
  [
    'businessAnalysis',
    2,
    /\b(?:business (?:systems? )?(?:analysts?|analysis)|business process(?:es)?|gathering (?:business )?requirements|requirements gathering|process improvement|product owner|phan tich nghiep vu|phan tich kinh doanh)\b/g,
  ],
  [
    'management',
    1,
    /\b(?:(?:project|program|product) manage(?:rs?|ment)|scrum master|solutions? architect|project lead|technical lead|lead engineer|engineering manager|director|vice president|quan ly du an|quan ly san pham|truong nhom)\b/g,
  ],
  [
    'administration',
    2,
    /\b(?:data entry|data processing|data clerk|office (?:assistant|administrator)|administrative (?:assistant|support)|secretary|records? clerk|office management|nhap lieu|hanh chinh|thu ky)\b/g,
  ],
  [
    'analytics',
    1.3,
    /\b(?:data (?:analysts?|analysis|analytics|visualization|collection)|analytics?|statistics|analysts?|power bi|tableau|dashboards?|business intelligence|ssrs|reports? developer|reporting analyst|bi developer|phan tich du lieu|thong ke)\b/g,
  ],
  [
    'dataEngineering',
    1.5,
    /\b(?:data (?:engineers?|engineering|architect|warehous(?:ing|e)|modeling|lake|pipelines?)|database (?:developer|administrator)|big data|etl|hadoop|kafka|hive|spark|ssis|informatica|ky su du lieu|kho du lieu)\b/g,
  ],
  [
    'dataScience',
    1.25,
    /\b(?:data scien(?:tist|ce)|machine learning|deep learning|artificial intelligence|nlp|neural|predictive|models?|algorithm|research assistant|hoc may|khoa hoc du lieu|tri tue nhan tao)\b/g,
  ],
  [
    'software',
    1,
    /\b(?:software (?:engineers?|engineering|development|developers?)|developers?|programmers?|programming|web development|full stack|front ?end|back ?end|applications? engineer|solutions? engineer|computer (?:science|engineers?|engineering)|ky su phan mem|lap trinh(?: vien)?|phat trien phan mem)\b/g,
  ],
  [
    'web',
    0.5,
    /\b(?:java|python|cpp|dot net|javascript|jquery|node|html|react|css|angular|spring|rest|api|php)\b|\.net\b|\bc(?:\+\+|#)(?!\w)/g,
  ],
  [
    'testing',
    1.5,
    /\b(?:(?:software |automation |quality |manual )?test(?:ing)? (?:analysts?|automation|engineers?|leads?|cases?)|quality (?:assurance|analysts?|engineers?)|qa|testers?|software testing|manual testing|automation test(?:ing)?|selenium|uat|defects?|sdet|test plans?|kiem thu|dam bao chat luong)\b/g,
  ],
  [
    'infrastructure',
    1,
    /\b(?:network(?:ing)?|hardware|systems? administrator|security|help desk|desktop support|it support|technical support|cisco|troubleshooting|infrastructure|technical specialist|support engineer|system engineer|technician|quan tri mang|an toan thong tin|bao mat|ha tang)\b/g,
  ],
  [
    'cloud',
    0.7,
    /\b(?:devops|kubernetes|docker|ci cd|aws|cloud|linux|azure|site reliability engineer|dien toan dam may)\b/g,
  ],
  [
    'electronics',
    1.3,
    /\b(?:electri(?:cal|cian)|electronics?|circuits?|pcb|fpga|analog|semiconductor|microcontroller|vlsi|oscilloscope|verilog|rf|power distribution|dien tu|ky thuat dien|thiet ke mach)\b/g,
  ],
  [
    'embedded',
    1.3,
    /\b(?:embedded|firmware|automotive|controls? engineer|control systems?|can bus|simulink|matlab|robotics|plc|he thong nhung|dieu khien tu dong)\b/g,
  ],
  [
    'engineering',
    0.9,
    /\b(?:mechanical|civil engineer(?:ing)?|construction|industrial|process engineer|manufacturing|autocad|production|installation|mechanic|maintenance|repair|systems engineer|co khi|san xuat|xay dung cong trinh|bao tri)\b/g,
  ],
  [
    'sales',
    0.5,
    /\b(?:sales|marketing|retail|customer service|customer support|customer relations|business development|account executive|account manager|cashier|ban hang|kinh doanh|cham soc khach hang|tiep thi)\b/g,
  ],
  [
    'support',
    0.3,
    /\b(?:pharmacy|medical|patient|healthcare|recruit(?:er|ing)|human resources|manager|supervisor|coordinator|professor|teacher|intern(?:ship)?|assistant|tro ly|dieu phoi|nhan su|tuyen dung)\b/g,
  ],
];

export const occupationNames = occupations.map(([name]) => name);

const historyMarkers =
  /\b(?:(?:19[89]|20[0-3])\d|work history|employment history|professional experience|work experience|till date|current|(?<!of )experience(?! in| with)|kinh nghiem(?: lam viec)?|qua trinh cong tac|hien tai)\b/g;

export function occupationProfile(input: string, kind: 'cv' | 'job') {
  const text = prepareLines(input).join(' ').replace(/-/g, ' ');
  const cv = kind === 'cv';
  const dates = cv
    ? Array.from(text.matchAll(historyMarkers), (m) => m.index)
    : [];
  const profile = occupations.map(([, scale, pattern]) => {
    let count = 0;
    let next = 0;
    for (const { index: at } of text.matchAll(pattern)) {
      // Advance once across the sorted markers for each occupation.
      while (next < dates.length && dates[next] < at) next++;
      const distance = dates.length
        ? Math.min(
            (dates[next] ?? Infinity) - at,
            at - (dates[next - 1] ?? -Infinity),
          )
        : 200;
      const proximity = cv ? Math.exp(-distance / 40) : Math.exp(-at / 350);
      const near = cv ? distance < 65 : at < 600;
      const opening = cv
        ? Math.exp(-at / 2000) * (0.2 + proximity)
        : 1.2 * Math.exp(-at / 300);
      count += 0.25 + 4 * proximity + Number(near) + opening;
    }
    return scale * Math.log1p(count);
  });
  const norm = Math.hypot(...profile) || 1;
  return profile.map((x) => x / norm);
}
