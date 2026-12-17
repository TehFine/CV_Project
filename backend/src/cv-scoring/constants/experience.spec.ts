import { extractYearsOfExperience } from './experience';
import { analyzeCVLocal } from './knowledge-base';

describe('work experience', () => {
  const now = new Date(2026, 5, 1);
  it.each([
    ['2019 - 2023', 4],
    ['01/2019 – 12/2023', 4],
    ['11/2021 - 02/2022', 0],
    ['January 2019 to Dec. 2023', 4],
    ['Tháng 3 năm 2020 đến tháng 8 năm 2023', 3],
    ['Tháng 1/2020 tới hiện tại', 6],
    ['Sep 2019 - Present', 6],
    ['2020 đến nay', 6],
    ['2018 - 2021, 2020 - 2023, 2019 - 2020', 5],
    ['01/2020 - 07/2020\n07/2021 - 01/2022', 1],
    ['2019 - 2039, 2023 - 2021, 13/2020 - 12/2022', 0],
    ['Học vấn\n2017 - 2022\nĐại học Công nghệ', 0],
    ['• Kinh nghiệm\n02/2020 - 04/2022\n▪ Học vấn\n2014 - 2018', 2],
    ['University of Technology 2017 - 2022', 0],
    [
      'Học vấn\n2016 - 2020\nKinh nghiệm làm việc\n2021 - 2023\nDự án\n2017 - 2024',
      2,
    ],
    ['Work experience: 2021 - 2024\nEducation: 2015 - 2019', 3],
  ] as const)('reads %s', (text, expected) => {
    expect(extractYearsOfExperience(text, now)).toBe(expected);
  });

  it('retains section boundaries through local scoring', () => {
    const cv = [
      'Backend Developer',
      'Email cv@example.invalid',
      'Kinh nghiệm làm việc',
      '01/2021 - 01/2023 Software Engineer',
      'Phát triển dịch vụ với Node.js và Docker.',
      'Học vấn',
      '2016 - 2020 Đại học Công nghệ',
      'Kỹ năng',
      'JavaScript, Git, PostgreSQL',
    ].join('\n');
    expect(
      analyzeCVLocal(cv, 'backend').breakdown.experience.details,
    ).toContain('Kinh nghiệm từ mốc thời gian: 2 năm');
  });
});
