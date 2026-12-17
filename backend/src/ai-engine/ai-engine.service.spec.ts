import { Test } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AiEngineModule } from './ai-engine.module';
import { AiEngineService } from './ai-engine.service';
import {
  HuggingFaceService,
  parseAnalysis,
} from './algorithms/huggingface.service';
import { TfIdfService } from './algorithms/tfidf.service';
import { KnnService } from './algorithms/knn.service';
import { Bm25Service } from './algorithms/bm25.service';
import { ExpertSystemService } from './algorithms/expert-system.service';

describe('AI engine', () => {
  const cvText = readFileSync(
    join(__dirname, '../../test/fixtures/resume.txt'),
    'utf8',
  );
  let engine: AiEngineService;
  let expert: ExpertSystemService;
  const analyze = jest.fn<
    ReturnType<HuggingFaceService['analyze']>,
    Parameters<HuggingFaceService['analyze']>
  >();
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AiEngineModule] })
      .overrideProvider(HuggingFaceService)
      .useValue({ analyze })
      .compile();
    engine = module.get(AiEngineService);
    expert = module.get(ExpertSystemService);
  });
  beforeEach(() => {
    process.env.SCORING_VERSION = 'v2';
    analyze.mockReset().mockResolvedValue(null);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.SCORING_VERSION;
  });
  it('does not use a long title as a job description', async () => {
    const result = await engine.analyzeCV({
      cvText,
      jobTitle: 'Senior Backend Developer',
    });
    expect(result.categories.map((c) => c.key)).not.toContain('keywords');
    expect(result.scoringMetadata).toMatchObject({
      hasJd: false,
      role: 'backend',
      fallbackUsed: true,
      weights: { base: 1 },
    });
    expect(result.scoringMetadata?.categoryWeights?.keywords).toBe(0);
    expect(analyze.mock.calls[0][1]).toBeUndefined();
  });
  it('uses the final score for expert feedback and respects a short JD', async () => {
    const feedback = jest.spyOn(expert, 'analyze');
    analyze.mockResolvedValue(
      parseAnalysis({
        embedding_available: true,
        ner_available: true,
        semantic_status: 'success',
        ner_status: 'success',
        semantic_score_100: 80,
        skill_match_score: 90,
      }),
    );
    const result = await engine.analyzeCV({
      cvText,
      jobTitle: 'Full Stack Developer',
      jobTags: ['Docker'],
    });
    expect(result.scoringMetadata).toMatchObject({
      hasJd: true,
      role: 'fullstack',
      knnScore: null,
      fallbackUsed: false,
    });
    expect(result.categories).toHaveLength(5);
    expect(feedback.mock.calls[0][0].overallScore).toBe(result.overall);
    expect(analyze.mock.calls[0][3]).toContain('docker');
  });
  it.each([
    ['unavailable', 'success', 0.85, 0, 0.15],
    ['success', 'error', 0.8, 0.2, 0],
  ] as const)(
    'keeps valid signals when model statuses are %s and %s',
    async (semantic, ner, baseWeight, semanticWeight, skillWeight) => {
      analyze.mockResolvedValue(
        parseAnalysis({
          semantic_status: semantic,
          ner_status: ner,
          embedding_available: true,
          ner_available: true,
          semantic_score_100: 90,
          skill_match_score: 60,
          processing: {
            cv_chunks: 1,
            jd_chunks: 1,
            ner_chunks: 1,
            duration_ms: 10,
            truncated: true,
          },
        }),
      );
      const result = await engine.analyzeCV({
        cvText,
        jobTitle: 'Backend',
        jobDescription: 'Docker',
      });
      expect(result.scoringMetadata).toMatchObject({
        fallbackUsed: true,
        truncated: true,
        semanticScore: semanticWeight ? 90 : null,
        skillMatchScore: skillWeight ? 60 : null,
        weights: {
          base: baseWeight,
          semantic: semanticWeight,
          skillMatch: skillWeight,
        },
      });
    },
  );
  it('does not reward JavaScript for Java or PostgreSQL for SQL', () => {
    const bm = new Bm25Service();
    expect(
      bm.computeKeywordCoverage('JavaScript and PostgreSQL', ['Java', 'SQL'])
        .matchedKeywords,
    ).toEqual([]);
    expect(
      bm.computeKeywordCoverage('Nest.js and Node.js', ['NestJS', 'NodeJS'])
        .matchedKeywords,
    ).toEqual(['NestJS', 'NodeJS']);
    const tf = new TfIdfService();
    expect(
      tf.classifySkills(
        'Projects\nJavaScript and PostgreSQL.\nSkills\nSQL and Java',
        ['Java', 'SQL', 'JavaScript'],
      ),
    ).toEqual({
      used_in_projects: ['JavaScript'],
      listed_only: ['Java', 'SQL'],
    });
  });

  it('rejects non-CV content before inference', async () => {
    const result = await engine.analyzeCV({
      cvText: 'Invoice payment due, total amount. '.repeat(10),
    });
    expect(result.isValidCv).toBe(false);
    expect(analyze).not.toHaveBeenCalled();
  });
  it('retains the previous formula as an explicit switch', async () => {
    process.env.SCORING_VERSION = 'v1';
    expect((await engine.analyzeCV({ cvText })).scoringVersion).toBe('v1');
  });
  it('detects roles by title and does not infer an unrelated role from email', () => {
    const knn = new KnnService();
    expect(
      knn.detectPrimaryRole(cvText, 'Security Analyst', 'Develop UI'),
    ).toBe('security');
    expect(knn.detectPrimaryRole('Email abc@example.invalid')).toBe('unknown');
    expect(
      knn.detectPrimaryRole(cvText, 'Data Scientist', 'Build backend services'),
    ).toBe('data');
  });
  it('measures coverage relative to the requirements, regardless of extra CV text', () => {
    const tf = new TfIdfService();
    expect(
      tf.computeCvJdScore(
        'react javascript typescript vue angular',
        'react vue',
      ).coverage,
    ).toBe(1);
    expect(tf.computeCvJdScore('react', 'react vue').coverage).toBe(0.5);
    expect(tf.computeCvJdScore('constructor', 'constructor').score).toBe(100);
    expect(
      tf.classifySkills(
        'Projects\n' + 'a'.repeat(4000) + ' Docker\nEducation',
        ['Docker'],
      ).used_in_projects,
    ).toEqual(['Docker']);
    const bm = new Bm25Service();
    expect(
      bm.computeKeywordCoverage('react '.repeat(50), ['react', 'docker'])
        .matchedKeywords,
    ).toEqual(['react']);
  });
});
