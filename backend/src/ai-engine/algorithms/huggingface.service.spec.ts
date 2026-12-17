import {
  HuggingFaceService,
  parseAnalysis,
  parseFit,
} from './huggingface.service';

describe('AI sidecar contract', () => {
  const result = {
    semantic_status: 'success',
    ner_status: 'success',
    embedding_available: true,
    ner_available: true,
    semantic_score_100: 0,
    skill_match_score: 80,
  };
  beforeEach(() => {
    process.env.AI_SIDECAR_ENABLED = 'true';
    process.env.AI_FIT_ENABLED = 'true';
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    delete process.env.AI_SIDECAR_ENABLED;
    delete process.env.AI_FIT_ENABLED;
    delete process.env.AI_FIT_TIMEOUT_MS;
  });
  it.each([
    ['A', 'Không phù hợp'],
    ['B', 'Có tiềm năng phù hợp'],
    ['C', 'Phù hợp'],
  ])('maps fit class %s independently of the score grade', (label, labelVi) => {
    const data = { checkpoint: 1850, truncated: true, label };
    expect(parseFit({ ...data, labelVi: 'ignored' })).toEqual({
      ...data,
      status: 'success',
      labelVi,
    });
    for (const bad of [
      { checkpoint: 2200 },
      { truncated: 1 },
      { label: 'D' },
      { label: ['A'] },
    ]) {
      expect(parseFit({ ...data, ...bad })).toEqual({ status: 'error' });
    }
  });
  it('only sends the CV and job to /fit and handles missing models', async () => {
    const send = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ checkpoint: 1850, label: 'C', truncated: false }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json(null));
    const service = new HuggingFaceService();
    expect((await service.classifyFit('CV', 'JD')).status).toBe('success');
    expect(send.mock.calls[0][0]).toMatch(/\/fit$/);
    expect(send.mock.calls[0][1]?.body).toBe(
      JSON.stringify({ cv_text: 'CV', jd_text: 'JD' }),
    );
    for (let i = 0; i < 2; i++)
      expect(await service.classifyFit('CV', 'JD')).toEqual({
        status: 'unavailable',
      });
    await service.classifyFit('CV', '  ');
    process.env.AI_FIT_ENABLED = 'false';
    await service.classifyFit('CV', 'JD');
    expect(send).toHaveBeenCalledTimes(3);
  });
  it('gives fit its own timeout and clears it on abort', async () => {
    jest.useFakeTimers();
    process.env.AI_FIT_TIMEOUT_MS = '47000';
    const send = jest.spyOn(global, 'fetch').mockImplementation(
      (_, opts) =>
        new Promise((_, reject) => {
          opts?.signal?.addEventListener('abort', () =>
            reject(new Error('timeout')),
          );
        }),
    );
    const pending = new HuggingFaceService().classifyFit('CV', 'JD');
    await jest.advanceTimersByTimeAsync(16000);
    expect(send.mock.calls[0][1]?.signal?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(31000);
    expect(await pending).toEqual({ status: 'unavailable' });
    expect(jest.getTimerCount()).toBe(0);
  });
  it('discards placeholder, missing and malformed scores', () => {
    expect(parseAnalysis(result).semantic_score_100).toBe(0);
    expect(
      parseAnalysis({
        ...result,
        embedding_available: false,
        semantic_score_100: 50,
      }).semantic_score_100,
    ).toBeNull();
    expect(
      parseAnalysis({ ...result, ner_status: 'error' }).skill_match_score,
    ).toBeNull();
    expect(parseAnalysis({ ...result, ner_status: 'skipped' }).ner_status).toBe(
      'skipped',
    );
    expect(
      parseAnalysis({ ...result, skill_match_score: '80' }).skill_match_score,
    ).toBeNull();
    expect(parseAnalysis({}).semantic_status).toBe('error');
  });
  it('keeps validated metadata and ignores malformed model fields', () => {
    const processing = {
      cv_chunks: 3,
      jd_chunks: 2,
      ner_chunks: 1,
      duration_ms: 123,
      truncated: true,
    };
    expect(
      parseAnalysis({
        ...result,
        processing,
        extracted_skills: ['SQL', null, 5, 'Vue'],
      }),
    ).toMatchObject({ processing, extracted_skills: ['SQL', 'Vue'] });
    expect(
      parseAnalysis({
        ...result,
        processing: { ...processing, duration_ms: 'slow' },
      }).processing,
    ).toBeUndefined();
  });

  it('reads health independently of an analysis and handles failed checks', async () => {
    const health = {
      status: 'degraded',
      version: '2.0.0',
      embedding_model: 'loaded',
      ner_model: 'not loaded',
    };
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json(health))
      .mockResolvedValueOnce(new Response('', { status: 502 }))
      .mockRejectedValueOnce(new Error('offline'));
    const service = new HuggingFaceService();
    expect(await service.checkHealth()).toEqual(health);
    expect(await service.checkHealth()).toBeNull();
    expect(await service.checkHealth()).toBeNull();
  });

  it('sends the entire CV and JD and releases timers on early failure', async () => {
    jest.useFakeTimers();
    const send = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json(result))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response('bad JSON'));
    const service = new HuggingFaceService();
    const cv = 'CV '.repeat(1500) + 'tail',
      jd = 'JD '.repeat(700) + 'tail';
    expect((await service.analyze(cv, jd))?.skill_match_score).toBe(80);
    const body = send.mock.calls[0][1]?.body;
    if (typeof body !== 'string') throw new Error('Expected a JSON payload');
    expect(JSON.parse(body)).toMatchObject({
      cv_text: cv,
      jd_text: jd,
    });
    for (let i = 0; i < 3; i++) expect(await service.analyze(cv)).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });
  it('aborts a stalled response and skips disabled inference', async () => {
    jest.useFakeTimers();
    const send = jest.spyOn(global, 'fetch').mockImplementation(
      (_, opts) =>
        new Promise((_, reject) => {
          opts?.signal?.addEventListener('abort', () =>
            reject(new Error('timeout')),
          );
        }),
    );
    const service = new HuggingFaceService();
    const result = service.analyze('text');
    await jest.runAllTimersAsync();
    expect(await result).toBeNull();
    process.env.AI_SIDECAR_ENABLED = 'false';
    expect(await service.analyze('text')).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
