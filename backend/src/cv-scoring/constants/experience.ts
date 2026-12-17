const workHeading =
  /^(?:(?:professional |work |employment )?experience|employment(?: history)?|work history|kinh nghiem(?: lam viec| chuyen mon| cong tac)?|qua trinh (?:cong tac|lam viec))(?=$|\s*[:|-]|\s+\d)/;
const educationHeading =
  /^(?:education(?:al background)?|academic background|(?:trinh do )?hoc van|dao tao|qua trinh hoc tap)\b/;
const otherHeading =
  /^(?:projects?|personal projects|du an(?: ca nhan)?|chung chi|certifications?|(?:technical )?skills|ky nang|awards|giai thuong|languages|ngoai ngu)(?=$|\s*:)/;
const academicEntry =
  /\b(?:university|college|bachelor|degree|dai hoc|cao dang|hoc vien|cu nhan)\b/;

function workHistory(text: string) {
  const lines = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[–—]/g, '-')
    .split(/[\r\n]+/)
    .map((line) =>
      line
        .trim()
        .replace(/^[•▪●-]\s*/, '')
        .replace(/\s+/g, ' '),
    );
  // A plain date list can be useful when the PDF lost its headings.
  const hasWorkHeading = lines.some((line) => workHeading.test(line));
  let inWork = !hasWorkHeading;
  return lines
    .filter((line) => {
      if (workHeading.test(line)) inWork = true;
      else if (educationHeading.test(line)) inWork = false;
      else if (otherHeading.test(line)) inWork = !hasWorkHeading;
      return inWork && (hasWorkHeading || !academicEntry.test(line));
    })
    .join(' ');
}

const monthNames = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
const monthName =
  /(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)/;
const monthNumber =
  /(?:thang\s*)?\d{1,2}\s*[./-]\s*|thang\s*\d{1,2}\s+(?:nam\s+)?/;
const date =
  '(?:' +
  monthNumber.source +
  '|' +
  monthName.source +
  '\\.?\\s+)?(?:19|20)\\d{2}';
const periods = new RegExp(
  '\\b(' +
    date +
    ')\\s*(?:-|to|den|toi)\\s*(' +
    date +
    '|present|current|now|nay|hien tai)\\b',
  'g',
);

function monthIndex(value: string) {
  const year = Number(value.slice(-4));
  if (year < 1990) return null;
  const prefix = value.slice(0, -4);
  if (!prefix) return year * 12;
  const number = prefix.match(/\d+/);
  const month = number
    ? Number(number[0]) - 1
    : monthNames.indexOf(prefix.slice(0, 3));
  return month >= 0 && month < 12 ? year * 12 + month : null;
}

/** Count completed years across the union of employment periods. */
export function extractYearsOfExperience(
  text: string,
  asOf = new Date(),
): number {
  const now = asOf.getFullYear() * 12 + asOf.getMonth();
  const ranges: { start: number; end: number }[] = [];
  for (const [, from, to] of workHistory(text).matchAll(periods)) {
    const start = monthIndex(from);
    const end = /\d$/.test(to) ? monthIndex(to) : now;
    if (
      start === null ||
      end === null ||
      end <= start ||
      start > now ||
      end > now + 12
    )
      continue;
    ranges.push({ start, end: Math.min(end, now) });
  }
  ranges.sort((a, b) => a.start - b.start);
  let months = 0;
  let countedThrough = 0;
  for (const { start, end } of ranges) {
    months += Math.max(0, end - Math.max(start, countedThrough));
    countedThrough = Math.max(countedThrough, end);
  }
  return Math.floor(months / 12);
}
