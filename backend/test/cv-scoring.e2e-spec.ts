import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { hash } from 'bcrypt';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Connection } from 'mongoose';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import { CvScoringService } from '../src/cv-scoring/cv-scoring.service';
import type { CvScore } from '../src/cv-scoring/schemas/cv-score.schema';
import type { Job } from '../src/jobs/schemas/job.schema';
import type { User } from '../src/users/schemas/user.schema';
import { CvScoringModule } from '../src/cv-scoring/cv-scoring.module';
import { EmployerModule } from '../src/employer/employer.module';
import {
  HuggingFaceService,
  parseAnalysis,
  parseFit,
} from '../src/ai-engine/algorithms/huggingface.service';

type CandidateScore = Awaited<ReturnType<CvScoringService['scoreCandidateCV']>>;
type Match = Awaited<ReturnType<CvScoringService['scoreCV']>>;
type Applicant = {
  ai_score: { overall_score: number; is_outdated: boolean };
  resume: { title: string; pdf_url: string };
};
const json = <T>(response: request.Response) => response.body as T;
const analysisOf = (response: request.Response) =>
  json<CandidateScore>(response);

jest.setTimeout(90000);
const fixture = (ext: string) =>
  readFileSync(join(__dirname, 'fixtures/resume.' + ext));

describe('CV scoring with an isolated MongoDB', () => {
  let app: INestApplication<App>;
  let mongo: MongoMemoryServer;
  let connection: Connection;
  let candidate: string,
    employer: string,
    admin: string,
    userId: string,
    jobId: string;
  const analyze = jest.fn<
    ReturnType<HuggingFaceService['analyze']>,
    Parameters<HuggingFaceService['analyze']>
  >();
  const classifyFit = jest.fn<
    ReturnType<HuggingFaceService['classifyFit']>,
    Parameters<HuggingFaceService['classifyFit']>
  >();
  const fit = parseFit({ checkpoint: 1850, label: 'B', truncated: true });
  const available = parseAnalysis({
    semantic_score_100: 80,
    skill_match_score: 90,
    embedding_available: true,
    ner_available: true,
    semantic_status: 'success',
    ner_status: 'success',
  });

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }),
        MongooseModule.forRoot(mongo.getUri('scoring_test')),
        CvScoringModule,
        EmployerModule,
      ],
    })
      .overrideProvider(HuggingFaceService)
      .useValue({ analyze, classifyFit })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    connection = app.get(getConnectionToken());
    const password = await hash('testOnly123', 4);
    for (const role of ['candidate', 'employer', 'admin']) {
      const email = role + '@example.invalid';
      const user = await connection
        .model<User>('User')
        .create({ email, role, password, name: role });
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: 'testOnly123' })
        .expect(201);
      const token = 'Bearer ' + json<{ token: string }>(login).token;
      if (role === 'candidate') {
        userId = String(user._id);
        candidate = token;
      } else if (role === 'employer') {
        employer = token;
        const job = await connection.model<Job>('Job').create({
          title: 'Backend Developer',
          description: 'Develop ordering systems with Node.js',
          tags: ['node.js', 'docker'],
          requirements: ['postgresql'],
          location: 'Hà Nội',
          category: 'IT',
          level: 'Senior',
          companyName: 'Demo',
          type: 'Full-time',
          employerId: user._id,
        });
        jobId = String(job._id);
      } else admin = token;
    }
    await connection
      .model('Settings')
      .create({ key: 'global', ai: { dailyScoreLimit: 100 } });
  });

  beforeEach(() => {
    analyze.mockReset().mockResolvedValue(available);
    classifyFit.mockReset().mockResolvedValue(fit);
    process.env.AI_SIDECAR_ENABLED = 'true';
    process.env.AI_FIT_ENABLED = 'true';
    process.env.SCORING_VERSION = 'v2';
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  const score = (bytes: Buffer, name: string, target = 'Backend') =>
    request(app.getHttpServer())
      .post('/cv-scoring/candidate-score')
      .set('Authorization', candidate)
      .field('target_position', target)
      .field('jobId', jobId)
      .attach('cv', bytes, name);

  it('does not reuse old records, changed files, targets, jobs or scoring versions', async () => {
    const old = await connection.model<CvScore>('CvScore').create({
      userId,
      jobId,
      type: 'candidate_self_score',
      cvUrl: 'CV.docx',
      overall: 67,
      analysis: { overall: 67, review: 'original' },
    });
    const bytes = fixture('docx');
    const first = analysisOf(await score(bytes, 'CV.docx').expect(201));
    expect(first.scoringVersion).toBe('v2');
    expect(first.scoringMetadata?.role).toBe('backend');
    expect(first.scoringMetadata?.fit).toEqual(fit);
    expect(first.id).not.toBe(String(old._id));
    const same = analysisOf(await score(bytes, 'renamed.docx').expect(201));
    expect(same).toMatchObject({ id: first.id, reused: true });
    expect(same.scoringMetadata?.fit).toEqual(fit);
    expect(classifyFit).toHaveBeenCalledTimes(1);
    expect(analyze).toHaveBeenCalledTimes(1);
    const changed = Buffer.concat([bytes, Buffer.from('\n')]);
    expect(analysisOf(await score(changed, 'CV.docx').expect(201)).id).not.toBe(
      first.id,
    );
    await score(bytes, 'CV.docx', 'DevOps').expect(201);
    await connection
      .model<Job>('Job')
      .updateOne({ _id: jobId }, { tags: ['docker', 'redis'] });
    await score(bytes, 'CV.docx').expect(201);
    process.env.SCORING_VERSION = 'v1';
    expect(
      analysisOf(await score(bytes, 'CV.docx').expect(201)).scoringVersion,
    ).toBe('v1');
    expect(analyze).toHaveBeenCalledTimes(5);
    expect(
      (await connection.model<CvScore>('CvScore').findById(old._id).orFail())
        .analysis,
    ).toEqual(old.analysis);
    const history = await request(app.getHttpServer())
      .get('/cv-scoring/history')
      .set('Authorization', candidate)
      .expect(200);
    expect(history.body).toHaveLength(6);
    expect(json<CvScore[]>(history)[0]).not.toHaveProperty('pdfBuffer');
    expect(json<CvScore[]>(history)[0].scoringMetadata?.fit).toEqual(fit);
  });

  it('stores and reuses v3 quality and fit separately from v2 without a sidecar', async () => {
    const upload = () => score(fixture('docx'), 'local.docx', 'local fit v3');
    const old = analysisOf(await upload().expect(201));
    process.env.SCORING_VERSION = 'v3';
    analyze.mockClear();
    classifyFit.mockClear();
    const local = analysisOf(await upload().expect(201));
    expect(local.id).not.toBe(old.id);
    expect(local.scoringVersion).toBe('v3');
    expect(local.scoringMetadata?.localFit?.method).toBe('XGBoost');
    expect(local.scoringMetadata?.fit).toBeUndefined();
    expect(local.scoringMetadata?.fallbackUsed).toBe(false);
    process.env.AI_SIDECAR_ENABLED = 'false';
    const reused = analysisOf(await upload().expect(201));
    expect(reused).toMatchObject({
      id: local.id,
      reused: true,
      overall: local.overall,
    });
    expect(reused.scoringMetadata?.localFit).toEqual(
      local.scoringMetadata?.localFit,
    );
    expect(analyze).not.toHaveBeenCalled();
    expect(classifyFit).not.toHaveBeenCalled();
  });

  it('keeps PDF quality stable and separates v3, v4 and v4.1 in cache and history', async () => {
    const upload = () => score(fixture('pdf'), 'local.pdf', 'evidence test');
    process.env.SCORING_VERSION = 'v3';
    const v3 = analysisOf(await upload().expect(201));
    process.env.SCORING_VERSION = 'v4';
    const v4 = analysisOf(await upload().expect(201));
    expect(v4.id).not.toEqual(v3.id);
    expect(v4.overall).toEqual(v3.overall);
    expect(v4.scoringVersion).toEqual('v4');
    expect(v4.scoringMetadata?.localFit?.requirements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          skill: 'postgresql',
          status: 'direct',
          priority: 'required',
          source: 'listed',
        }),
      ]),
    );
    process.env.AI_SIDECAR_ENABLED = 'false';
    const cached = analysisOf(await upload().expect(201));
    expect(cached.reused).toBe(true);
    expect(cached.id).toEqual(v4.id);
    expect(cached.scoringMetadata?.localFit).toEqual(
      v4.scoringMetadata?.localFit,
    );
    process.env.SCORING_VERSION = 'v4.1';
    process.env.AI_SIDECAR_ENABLED = 'true';
    const transfer = analysisOf(await upload().expect(201));
    expect(transfer.scoringVersion).toBe('v4.1');
    expect(transfer.overall).toBe(v4.overall);
    expect(transfer.scoringMetadata?.localFit?.method).toBe(
      'Logistic Regression + XGBoost',
    );
    expect(transfer.scoringMetadata?.localFit?.requirements).toEqual(
      v4.scoringMetadata?.localFit?.requirements,
    );
    expect([v3.id, v4.id]).not.toContain(transfer.id);
    const again = analysisOf(await upload().expect(201));
    expect(again.reused).toBe(true);
    expect(again.id).toEqual(transfer.id);
    const history = await request(app.getHttpServer())
      .get('/cv-scoring/history')
      .set('Authorization', candidate)
      .expect(200);
    const record = json<CvScore[]>(history).find(
      (s) => s.scoringVersion === 'v4',
    );
    expect(record?.scoringMetadata?.localFit).toEqual(
      v4.scoringMetadata?.localFit,
    );
    const newRecord = json<CvScore[]>(history).find(
      (s) => s.scoringVersion === 'v4.1',
    );
    expect(newRecord?.scoringMetadata?.localFit).toEqual(
      transfer.scoringMetadata?.localFit,
    );
    expect(analyze).not.toHaveBeenCalled();
    expect(classifyFit).not.toHaveBeenCalled();
  });

  it('avoids pre-checkpoint and incomplete matches when fit is enabled', async () => {
    const upload = () => score(fixture('docx'), 'fit.docx', 'Fit test');
    process.env.AI_FIT_ENABLED = 'false';
    const old = analysisOf(await upload().expect(201));
    expect(old.scoringMetadata?.fit).toBeUndefined();
    process.env.AI_FIT_ENABLED = 'true';
    classifyFit.mockResolvedValueOnce({ status: 'unavailable' });
    const partial = analysisOf(await upload().expect(201));
    expect(partial.id).not.toBe(old.id);
    expect(partial.scoringMetadata?.fallbackUsed).toBe(true);
    const complete = analysisOf(await upload().expect(201));
    expect(complete.id).not.toBe(partial.id);
    expect(complete.scoringMetadata?.fit).toEqual(fit);
    expect(analysisOf(await upload().expect(201)).id).toBe(complete.id);
    expect(classifyFit).toHaveBeenCalledTimes(2);
  });

  it('never caches a fallback as a successful analysis', async () => {
    analyze.mockResolvedValueOnce(null);
    const bytes = fixture('doc');
    const first = await score(bytes, 'CV.doc').expect(201);
    expect(analysisOf(first).scoringMetadata?.fallbackUsed).toBe(true);
    const second = await score(bytes, 'CV.doc').expect(201);
    expect(analysisOf(second).id).not.toBe(analysisOf(first).id);
    await request(app.getHttpServer())
      .get('/cv-scoring/view/' + analysisOf(second).id)
      .set('Authorization', candidate)
      .expect('Content-Type', /application\/msword/)
      .expect(200);
  });

  it('reads text from a real PDF and rejects a PDF without text before storage', async () => {
    const blank = readFileSync(join(__dirname, 'fixtures/blank.pdf'));
    const original = await connection
      .model<CvScore>('CvScore')
      .countDocuments();
    const failure = await score(blank, 'blank.pdf').expect(400);
    expect(json<{ message: string }>(failure).message).toContain(
      'Không tìm thấy văn bản',
    );
    expect(analyze).not.toHaveBeenCalled();
    const pdf = await score(fixture('pdf'), 'Hồ sơ.pdf').expect(201);
    expect(analysisOf(pdf).fileName).toBe('Hồ sơ.pdf');
    expect(analyze.mock.calls[0][0]).toContain('Nguyễn Minh An');
    expect(analyze.mock.calls[0][0]).toContain('Kỹ năng');
    expect(await connection.model<CvScore>('CvScore').countDocuments()).toBe(
      original + 1,
    );
    await request(app.getHttpServer())
      .get('/cv-scoring/view/' + analysisOf(pdf).id)
      .set('Authorization', candidate)
      .expect('Content-Type', /application\/pdf/)
      .expect(200);
  });

  it('allows reuse after the daily limit, but blocks new analysis', async () => {
    const original = await score(
      fixture('docx'),
      'CV.docx',
      'Limit test',
    ).expect(201);
    await connection
      .model('Settings')
      .updateOne({ key: 'global' }, { 'ai.dailyScoreLimit': 1 });
    try {
      const again = await score(
        fixture('docx'),
        'CV.docx',
        'Limit test',
      ).expect(201);
      expect(analysisOf(again).id).toBe(analysisOf(original).id);
      await score(fixture('docx'), 'CV.docx', 'Different test').expect(400);
      expect(analyze).toHaveBeenCalledTimes(1);
    } finally {
      await connection
        .model('Settings')
        .updateOne({ key: 'global' }, { 'ai.dailyScoreLimit': 100 });
    }
  });

  it('rejects malformed files without persisting results', async () => {
    const total = await connection.model<CvScore>('CvScore').countDocuments();
    await score(fixture('txt'), 'CV.pdf').expect(400);
    await score(fixture('doc'), 'CV.docx').expect(400);
    expect(await connection.model<CvScore>('CvScore').countDocuments()).toBe(
      total,
    );
  });

  it('enforces the published upload limits for scoring and applications', async () => {
    const policyPath = '/cv-scoring/upload-policy';
    await request(app.getHttpServer()).get(policyPath).expect(401);
    const configure = (maxFileSizeMB: number) =>
      request(app.getHttpServer())
        .patch('/admin/settings/ai')
        .set('Authorization', admin)
        .send({
          maxFileSizeMB,
          supportedFormats: ['pdf'],
          dailyScoreLimit: 30,
        });
    await configure(16).expect(400);
    await configure(1).expect(200);
    try {
      await request(app.getHttpServer())
        .get(policyPath)
        .set('Authorization', candidate)
        .expect(200, {
          maxFileSizeMB: 1,
          supportedFormats: ['pdf'],
          cvScoreEnabled: true,
        });
      const large = Buffer.concat([fixture('pdf'), Buffer.alloc(1024 * 1024)]);
      await score(large, 'too-big.pdf').expect(400);
      await score(fixture('docx'), 'unsupported.docx').expect(400);
      await request(app.getHttpServer())
        .post('/jobs/' + jobId + '/apply')
        .set('Authorization', candidate)
        .attach('cv', large, 'too-big.pdf')
        .expect(400);
      await score(Buffer.alloc(15 * 1024 * 1024 + 1), 'too-big.pdf').expect(
        413,
      );
      expect(analyze).not.toHaveBeenCalled();
    } finally {
      await connection
        .model('Settings')
        .updateOne({ key: 'global' }, { ai: { dailyScoreLimit: 100 } });
    }
  });

  it('reserves the final daily allowance once across different simultaneous uploads', async () => {
    const { used } = await app
      .get(CvScoringService)
      .checkDailyScoreLimit(userId);
    const limit = (n: number) =>
      connection
        .model('Settings')
        .updateOne({ key: 'global' }, { 'ai.dailyScoreLimit': n });
    await limit(used + 1);
    try {
      const results = await Promise.all([
        score(fixture('docx'), 'a.docx', 'Parallel A'),
        score(fixture('pdf'), 'b.pdf', 'Parallel B'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
      expect(analyze).toHaveBeenCalledTimes(1);
    } finally {
      await limit(100);
    }
  });

  it('preserves the applied CV, links employer scores and leaves the candidate review unchanged', async () => {
    const bytes = fixture('docx');
    await score(bytes, 'CV.docx').expect(201);
    const before = await connection
      .model<CvScore>('CvScore')
      .find({ type: 'candidate_self_score' })
      .lean();
    await request(app.getHttpServer())
      .post('/jobs/' + jobId + '/apply')
      .set('Authorization', candidate)
      .attach('cv', bytes, 'Hồ sơ.docx')
      .expect(201);
    const employerScore = () =>
      request(app.getHttpServer())
        .post('/cv-scoring/score/' + jobId)
        .set('Authorization', employer)
        .field('candidateId', userId);
    const first = json<{ data: Match }>(await employerScore().expect(201)).data;
    const reused = json<{ data: Match }>(
      await employerScore().expect(201),
    ).data;
    expect(reused).toMatchObject({
      id: first.id,
      overall: first.overall,
      score: first.score,
      reused: true,
    });
    expect(first.score).toBe(Math.max(1, Math.round(first.overall / 10)));
    expect(first.scoringMetadata?.fit).toEqual(fit);
    expect(reused.scoringMetadata?.fit).toEqual(fit);
    expect(
      await connection
        .model<CvScore>('CvScore')
        .find({ type: 'candidate_self_score' })
        .lean(),
    ).toEqual(before);
    const apps = await request(app.getHttpServer())
      .get('/employer/jobs/' + jobId + '/applications')
      .set('Authorization', employer)
      .expect(200);
    const applied = json<{ data: Applicant[] }>(apps).data[0];
    expect(applied.ai_score.overall_score).toBe(first.overall);
    expect(applied.ai_score).toMatchObject({
      analysis: { scoringMetadata: { fit } },
    });
    expect(applied.resume.title).toBe('Hồ sơ.docx');
    expect(applied.ai_score.is_outdated).toBe(false);
    await connection
      .model<Job>('Job')
      .updateOne(
        { _id: jobId },
        { description: 'New backend role with Redis and MongoDB' },
      );
    const updated = await request(app.getHttpServer())
      .get('/employer/jobs/' + jobId + '/applications')
      .set('Authorization', employer)
      .expect(200);
    expect(json<{ data: Applicant[] }>(updated).data[0].ai_score).toMatchObject(
      {
        overall_score: first.overall,
        is_outdated: true,
      },
    );
    const rescored = json<{ data: Match }>(
      await employerScore().expect(201),
    ).data;
    expect(rescored.id).not.toBe(first.id);
    const originalRecord = await connection
      .model<CvScore>('CvScore')
      .findById(first.id)
      .orFail();
    expect(originalRecord.overall).toBe(first.overall);
    await request(app.getHttpServer())
      .get(applied.resume.pdf_url.slice(4))
      .set('Authorization', employer)
      .expect('Content-Type', /wordprocessingml/)
      .expect(200);
    const dashboard = await request(app.getHttpServer())
      .get('/admin/dashboard')
      .set('Authorization', admin)
      .expect(200);
    expect(
      json<{ overview: { totalCvScores: number } }>(dashboard).overview
        .totalCvScores,
    ).toBeGreaterThan(0);
    const records = await request(app.getHttpServer())
      .get('/admin/cv-scores?grade=' + first.grade)
      .set('Authorization', admin)
      .expect(200);
    expect(
      json<{ data: CandidateScore[] }>(records).data.some(
        (row) => row.id === first.id && row.overall === first.overall,
      ),
    ).toBe(true);
  });

  it('scopes reuse, file access and deletion to the owner or a linked application', async () => {
    const password = await hash('testOnly123', 4);
    const tokens: Record<string, string> = {};
    for (const role of ['candidate', 'employer']) {
      const email = 'another-' + role + '@example.invalid';
      await connection
        .model<User>('User')
        .create({ email, role, password, name: role });
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: 'testOnly123' })
        .expect(201);
      tokens[role] = 'Bearer ' + json<{ token: string }>(res).token;
    }
    const bytes = fixture('docx');
    const original = await score(bytes, 'CV.docx', 'Reviewer').expect(201);
    const other = await request(app.getHttpServer())
      .post('/cv-scoring/candidate-score')
      .set('Authorization', tokens.candidate)
      .field('target_position', 'Reviewer')
      .field('jobId', jobId)
      .attach('cv', bytes, 'CV.docx')
      .expect(201);
    expect(analysisOf(other).id).not.toBe(analysisOf(original).id);
    for (const token of Object.values(tokens)) {
      await request(app.getHttpServer())
        .get('/cv-scoring/view/' + analysisOf(original).id)
        .set('Authorization', token)
        .expect(403);
      await request(app.getHttpServer())
        .delete('/cv-scoring/scores/' + analysisOf(original).id)
        .set('Authorization', token)
        .expect(404);
    }
    await request(app.getHttpServer())
      .post('/cv-scoring/score/' + jobId)
      .set('Authorization', tokens.employer)
      .field('candidateId', userId)
      .expect(403);
    await request(app.getHttpServer())
      .get('/employer/jobs/' + jobId + '/applications')
      .set('Authorization', tokens.employer)
      .expect(404);
    const apply = (cvId: string) =>
      request(app.getHttpServer())
        .post('/jobs/' + jobId + '/apply')
        .set('Authorization', tokens.candidate)
        .send({ cvId });
    await apply(analysisOf(original).id).expect(400);
    await apply('not-a-cv-id').expect(400);
    const application = await apply(analysisOf(other).id).expect(201);
    const { applicationId } = json<{ applicationId: string }>(application);
    const view = '/cv-scoring/application/' + applicationId;
    const employerPath = '/employer/applications/' + applicationId;
    await request(app.getHttpServer())
      .patch(employerPath + '/status')
      .set('Authorization', tokens.employer)
      .send({ status: 'rejected' })
      .expect(404);
    await request(app.getHttpServer())
      .delete(employerPath)
      .set('Authorization', tokens.employer)
      .expect(404);
    await request(app.getHttpServer())
      .post('/employer/applications/bulk-delete')
      .set('Authorization', tokens.employer)
      .send({ ids: [applicationId] })
      .expect(404);
    await request(app.getHttpServer())
      .patch(employerPath + '/status')
      .set('Authorization', employer)
      .send({ status: 'reviewing' })
      .expect(200);
    await request(app.getHttpServer())
      .get('/employer/candidates/' + userId + '/profile')
      .set('Authorization', tokens.employer)
      .expect(404);
    await request(app.getHttpServer())
      .get(view)
      .set('Authorization', tokens.employer)
      .expect(403);
    await request(app.getHttpServer())
      .get(view)
      .set('Authorization', candidate)
      .expect(403);
    await request(app.getHttpServer())
      .get('/cv-scoring/scores/' + analysisOf(other).id)
      .set('Authorization', employer)
      .expect(200);
    await request(app.getHttpServer())
      .delete('/cv-scoring/scores/' + analysisOf(other).id)
      .set('Authorization', tokens.candidate)
      .expect(200);
    // Removing a personal history entry does not change a submitted document.
    await request(app.getHttpServer())
      .get(view)
      .set('Authorization', employer)
      .expect('Content-Type', /wordprocessingml/)
      .expect(200);
    const mine = await request(app.getHttpServer())
      .get('/jobs/my-applications')
      .set('Authorization', tokens.candidate)
      .expect(200);
    expect(json<unknown[]>(mine)[0]).not.toHaveProperty('pdfBuffer');
  });

  it('separates a private employer upload from the submitted document', async () => {
    const jobs = connection.model<Job>('Job');
    const copy = await jobs.findById(jobId).select('-_id').lean().orFail();
    const id = String((await jobs.create(copy))._id);
    const submitted = await request(app.getHttpServer())
      .post('/jobs/' + id + '/apply')
      .set('Authorization', candidate)
      .attach('cv', fixture('docx'), 'submitted.docx')
      .expect(201);
    const { applicationId } = json<{ applicationId: string }>(submitted);
    const employerScore = () =>
      request(app.getHttpServer())
        .post('/cv-scoring/score/' + id)
        .set('Authorization', employer)
        .field('candidateId', userId);
    const upload = async () => {
      const response = await request(app.getHttpServer())
        .get('/employer/jobs/' + id + '/applications')
        .set('Authorization', employer)
        .expect(200);
      return json<{ data: { ai_score: { employer_upload: unknown } }[] }>(
        response,
      ).data[0].ai_score.employer_upload;
    };
    const alternate = await employerScore()
      .attach('cv', fixture('pdf'), 'alternate.pdf')
      .expect(201);
    const match = json<{ data: Match }>(alternate).data;
    expect(await upload()).toEqual({
      score_id: match.id,
      title: 'alternate.pdf',
    });
    for (const path of ['view', 'scores']) {
      await request(app.getHttpServer())
        .get('/cv-scoring/' + path + '/' + match.id)
        .set('Authorization', candidate)
        .expect(403);
    }
    await request(app.getHttpServer())
      .get('/cv-scoring/view/' + match.id)
      .set('Authorization', employer)
      .expect('Content-Type', /application\/pdf/)
      .expect(200);
    await request(app.getHttpServer())
      .get('/cv-scoring/application/' + applicationId)
      .set('Authorization', candidate)
      .expect('Content-Type', /wordprocessingml/)
      .expect(200);
    const original = json<{ data: Match }>(
      await employerScore().expect(201),
    ).data;
    expect(original.id).not.toBe(match.id);
    expect(original.fileName).toBe('submitted.docx');
    expect(await upload()).toBeNull();
  });

  it('paginates without changing the average or rewriting legacy grades', async () => {
    const fileName = 'History [demo].pdf';
    await connection.model<CvScore>('CvScore').create([
      { fileName, score: 7, type: 'employer_match' },
      { fileName, score: 7, overall: 0, type: 'employer_match' },
      {
        fileName,
        analysis: { overall: 85, grade: 'B' },
        type: 'employer_match',
      },
      { fileName, type: 'employer_match' },
    ]);
    const readPage = async (page: number, grade?: string) => {
      const response = await request(app.getHttpServer())
        .get('/admin/cv-scores')
        .query({ keyword: 'History [demo]', page, limit: 2, grade })
        .set('Authorization', admin)
        .expect(200);
      return json<{
        total: number;
        average: number;
        data: {
          overall: number | null;
          grade: string | null;
          categories: Record<string, number>;
        }[];
      }>(response);
    };
    const first = await readPage(1);
    const second = await readPage(2);
    expect(first.total).toBe(4);
    expect(first.average).toBeCloseTo(155 / 3);
    expect(second.average).toBe(first.average);
    const rows = [...first.data, ...second.data];
    expect(rows.map((row) => row.overall)).toEqual(
      expect.arrayContaining([0, 70, 85, null]),
    );
    expect(rows.every((row) => Object.keys(row.categories).length === 0)).toBe(
      true,
    );
    const b = await readPage(1, 'B');
    expect(b.total).toBe(2);
    expect(b.average).toBe(77.5);
    expect((await readPage(1, 'D')).total).toBe(1);
  });

  it('collapses simultaneous identical uploads to a single stored analysis', async () => {
    const bytes = fixture('docx');
    const [first, second] = await Promise.all(
      ['alpha.docx', 'beta.docx'].map((name) =>
        score(bytes, name, 'Parallel review').expect(201),
      ),
    );
    expect(analysisOf(first).fileName).toBe('alpha.docx');
    expect(analysisOf(second).fileName).toBe('beta.docx');
    expect(analysisOf(first).id).toBe(analysisOf(second).id);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('requires authentication and checks the job owner', async () => {
    await request(app.getHttpServer()).get('/cv-scoring/history').expect(401);
    await request(app.getHttpServer())
      .post('/cv-scoring/score/' + jobId)
      .set('Authorization', candidate)
      .field('candidateId', userId)
      .expect(403);
  });
});
