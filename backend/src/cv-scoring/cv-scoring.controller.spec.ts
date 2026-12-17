import { Test } from '@nestjs/testing';
import { JobsService } from '../jobs/jobs.service';
import { CvScoringController } from './cv-scoring.controller';
import { CvScoringService } from './cv-scoring.service';

describe('CvScoringController', () => {
  let controller: CvScoringController;
  const scoring = {
    getAiSettings: jest.fn(),
    scoreCandidateCV: jest.fn(),
  };
  const file = {
    originalname: 'resume.pdf',
    size: 10,
    buffer: Buffer.from('%PDF-1.7'),
  } as Express.Multer.File;
  const req = { user: { _id: 'candidate', role: 'candidate' } };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      controllers: [CvScoringController],
      providers: [
        { provide: CvScoringService, useValue: scoring },
        { provide: JobsService, useValue: {} },
      ],
    }).compile();
    controller = module.get(CvScoringController);
    scoring.getAiSettings.mockResolvedValue({
      cvScoreEnabled: true,
      maxFileSizeMB: 1,
      supportedFormats: ['pdf'],
    });
  });

  it('passes original name, bytes and candidate to the scoring service', async () => {
    await controller.scoreCandidateCv(file, req, 'QA');
    expect(scoring.scoreCandidateCV).toHaveBeenCalledWith(
      file.buffer,
      'resume.pdf',
      'QA',
      undefined,
      'candidate',
    );
  });

  it.each([{ originalname: 'file.txt' }, { size: 1048577 }])(
    'rejects invalid uploads before scoring',
    async (change) => {
      await expect(
        controller.scoreCandidateCv({ ...file, ...change }, req),
      ).rejects.toThrow();
      expect(scoring.scoreCandidateCV).not.toHaveBeenCalled();
    },
  );

  it('rejects a malformed job ID and non-candidate requests', async () => {
    await expect(
      controller.scoreCandidateCv(file, req, 'QA', 'bad-id'),
    ).rejects.toThrow('không hợp lệ');
    await expect(
      controller.scoreCandidateCv(file, {
        user: { _id: 'other', role: 'employer' },
      }),
    ).rejects.toThrow();
    expect(scoring.scoreCandidateCV).not.toHaveBeenCalled();
  });
});
