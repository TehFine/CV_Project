import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { AiEngineModule } from '../ai-engine.module';
import { AiEngineService } from '../ai-engine.service';
import { FIT_LABELS } from '../scoring/scoring.types';
import { HuggingFaceService } from './huggingface.service';
import { TfIdfService } from './tfidf.service';
import { classifyLocalFit } from './local-fit';
import {
  compareDocuments,
  fitTokens,
  fitVocabulary,
  vectorize,
  type FitCorpus,
} from './local-fit-features';

describe('offline job fit', () => {
  const tf = new TfIdfService();
  const cvText = readFileSync(
    join(__dirname, '../../../test/fixtures/resume.txt'),
    'utf8',
  );
  let engine: AiEngineService;
  const hf = { analyze: jest.fn(), classifyFit: jest.fn() };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AiEngineModule] })
      .overrideProvider(HuggingFaceService)
      .useValue(hf)
      .compile();
    engine = module.get(AiEngineService);
  });
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      SCORING_VERSION: 'v3',
      AI_SIDECAR_ENABLED: 'true',
      AI_FIT_ENABLED: 'true',
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    expect(hf.analyze).not.toHaveBeenCalled();
    expect(hf.classifyFit).not.toHaveBeenCalled();
  });

  it('applies cosine, normalized BM25 and skill aliases to plain text', () => {
    const corpus: FitCorpus = {
      documents: 5,
      averageCvLength: 2,
      terms: [['nodejs', 2]],
    };
    const docs = (s: string) =>
      vectorize(fitTokens(s, tf), corpus, fitVocabulary(corpus));
    const same = compareDocuments(
      docs('Node.js Docker'),
      docs('NodeJS Docker'),
    );
    expect(same.values.tfidf).toBeCloseTo(1);
    expect(same.values.bm25).toBeCloseTo(1 / (1 + 1.5));
    expect(same.values.skillCoverage).toBe(1);
    expect(same.overlap).toEqual([[0, 1]]);
    const different = compareDocuments(
      docs('JavaScript PostgreSQL'),
      docs('Java SQL'),
    );
    expect(different.matched).toEqual([]);
    expect(different.values.bm25).toBe(0);
    expect(different.values.tfidf).toBe(0);
    expect(different.values.skillCoverage).toBe(0);
  });

  it('does not treat unrecognized skills as zero coverage or accept an empty query', () => {
    const r = classifyLocalFit(cvText, 'unlistedword unknownkeyword', tf);
    expect(r?.skillCoverage).toBeNull();
    expect(r?.matchedSkills).toEqual([]);
    expect(classifyLocalFit(cvText, 'the và ...', tf)).toBeUndefined();
    expect(classifyLocalFit('', 'Node.js', tf)).toBeUndefined();
  });

  it('keeps quality fixed while changing the job and reports the selected fit separately', async () => {
    const general = await engine.analyzeCV({ cvText });
    const tech = await engine.analyzeCV({
      cvText,
      jobTitle: 'Backend Developer',
      jobDescription: 'Nodejs TypeScript Docker PostgreSQL Nest.js',
    });
    const other = await engine.analyzeCV({
      cvText,
      jobTitle: 'Data Scientist',
      jobTags: ['Python', 'Pandas', 'Machine Learning', 'Power BI'],
    });
    for (const r of [general, tech, other]) {
      expect(r.isValidCv).toBe(true);
      expect(r.scoringVersion).toEqual('v3');
      expect(r.scoringMetadata).toMatchObject({
        fallbackUsed: false,
        semanticStatus: 'skipped',
        nerStatus: 'skipped',
        weights: { base: 1, semantic: 0, skillMatch: 0 },
        categoryWeights: { keywords: 0 },
      });
      expect(r.scoringMetadata?.fit).toBeUndefined();
      expect(r.confidence.huggingFace).toBeNull();
      expect(r.overall).toBe(general.overall);
      expect(r.categories).toEqual(general.categories);
    }
    expect(general.scoringMetadata?.localFit).toBeUndefined();
    expect(general.employer_insight.hire_recommendation).toBe(
      'Chưa có mô tả công việc',
    );
    const fit = tech.scoringMetadata!.localFit!;
    expect(fit.method).toBe('XGBoost');
    expect(fit.labelVi).toBe(FIT_LABELS[fit.label]);
    expect(fit.skillCoverage).toBe(1);
    expect(other.scoringMetadata?.localFit?.skillCoverage).toBe(0);
    expect(fit.score).toBeGreaterThan(other.scoringMetadata!.localFit!.score);
    expect(tech.review).toContain(fit.score + '/100');
    expect(tech.employer_insight.hire_recommendation).toEqual(
      { A: 'Không phù hợp', B: 'Cân nhắc', C: 'Nên mời phỏng vấn' }[fit.label],
    );
  });

  it.each(['v4', 'v4.1'])(
    'explains %s requirements without assuming a duration from seniority or calling an external service',
    async (version) => {
      const baseline = await engine.analyzeCV({ cvText });
      process.env.SCORING_VERSION = version;
      const general = await engine.analyzeCV({
        cvText,
        jobTitle: 'Lead Developer',
      });
      expect(general.scoringMetadata?.localFit).toBeUndefined();
      expect(general.overall).toBe(baseline.overall);
      const scored = await engine.analyzeCV({
        cvText,
        jobTitle: 'Backend Developer',
        jobDescription: 'Phát triển API với NestJS.',
        jobRequirements: [
          'Node.js ít nhất 2 năm',
          'Biết MongoDB',
          'Ưu tiên Nest.js',
        ],
        jobTags: ['node', 'mongo', 'NestJS'],
      });
      expect(scored.scoringVersion).toBe(version);
      expect(scored.overall).toBe(baseline.overall);
      expect(scored.categories).toEqual(baseline.categories);
      expect(scored.scoringMetadata).toMatchObject({
        semanticStatus: 'skipped',
        nerStatus: 'skipped',
        fallbackUsed: false,
        weights: { base: 1, semantic: 0, skillMatch: 0 },
      });
      const fit = scored.scoringMetadata!.localFit!;
      expect(
        fit.requirements?.map((r) => [r.skill, r.priority, r.status]),
      ).toEqual([
        ['nodejs', 'required', 'unknown'],
        ['mongodb', 'required', 'missing'],
        ['nestjs', 'preferred', 'direct'],
        ['api', 'mentioned', 'missing'],
      ]);
      expect(fit.skillCoverage).toBe(0.5);
      const { A, B, C } = fit.classWeights!;
      expect(A + B + C).toBeCloseTo(1);
      expect(fit.classWeights![fit.label]).toBe(Math.max(A, B, C));
      expect(fit.score).toBe(Math.round(50 * B + 100 * C));
      expect(fit.score).toBeGreaterThanOrEqual(0);
      expect(fit.score).toBeLessThanOrEqual(100);
      expect(fit.labelVi).toBe(FIT_LABELS[fit.label]);
      expect(scored.review).toContain('chưa đủ thông tin xác nhận 24 tháng');
      expect(scored.review).toContain('Chưa tìm thấy MongoDB');
      expect(scored.employer_insight.interview_focus[0]).toContain('24 tháng');
      expect(scored.employer_insight.onboarding_risk).toContain(
        '2 yêu cầu bắt buộc',
      );
      expect(scored.confidence.huggingFace).toBeNull();
      expect(scored.scoringMetadata?.fit).toBeUndefined();
      const other = await engine.analyzeCV({
        cvText,
        jobDescription: 'unlistedword unknownkeyword',
      });
      expect(other.scoringMetadata?.localFit?.skillCoverage).toBeNull();
      expect(other.scoringMetadata?.localFit?.requirements).toEqual([]);
      if (version === 'v4.1') {
        expect(fit.method).toBe('Logistic Regression + XGBoost');
        expect(other.scoringMetadata?.localFit?.contextWeight).toBe(0);
      } else {
        expect(fit.contextWeight).toBeUndefined();
      }
    },
  );

  it('defaults to v3, skips title-only scoring and rejects non-CV documents', async () => {
    delete process.env.SCORING_VERSION;
    const r = await engine.analyzeCV({
      cvText,
      jobTitle: 'Senior Security Engineer',
    });
    expect(r.scoringVersion).toBe('v3');
    expect(r.scoringMetadata?.hasJd).toBe(false);
    expect(r.scoringMetadata?.localFit).toBeUndefined();
    expect(
      (
        await engine.analyzeCV({
          cvText: 'invoice due',
          jobDescription: 'Docker',
        })
      ).isValidCv,
    ).toBe(false);
  });
});
