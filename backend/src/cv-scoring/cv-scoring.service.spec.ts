import { CvDocumentParser } from './services/cv-document-parser.service';
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotificationsGateway } from '../admin/gateways/notifications.gateway';
import { AiEngineService } from '../ai-engine/ai-engine.service';
import { CvScoringService } from './cv-scoring.service';

describe('CvScoringService', () => {
  let service: CvScoringService;
  const scores = { countDocuments: jest.fn() };
  const settings = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        CvScoringService,
        CvDocumentParser,
        { provide: getModelToken('CvScore'), useValue: scores },
        { provide: getModelToken('Application'), useValue: {} },
        { provide: getModelToken('Settings'), useValue: settings },
        { provide: NotificationsGateway, useValue: {} },
        { provide: AiEngineService, useValue: {} },
      ],
    }).compile();
    service = module.get(CvScoringService);
    settings.findOne.mockReturnValue({ exec: () => Promise.resolve(null) });
  });

  it.each([0, 4, 5, 6])('checks daily limits with %i results', async (used) => {
    scores.countDocuments.mockReturnValue({
      exec: () => Promise.resolve(used),
    });
    expect(await service.checkDailyScoreLimit('candidate')).toEqual({
      allowed: used < 5,
      used,
      limit: 5,
    });
    expect(scores.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'candidate' }),
    );
  });

  it('honours disabled scoring without reading the history', async () => {
    settings.findOne.mockReturnValue({
      exec: () => Promise.resolve({ ai: { cvScoreEnabled: false } }),
    });
    expect((await service.checkDailyScoreLimit('candidate')).allowed).toBe(
      false,
    );
    expect(scores.countDocuments).not.toHaveBeenCalled();
  });
});
