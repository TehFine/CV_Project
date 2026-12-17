import { HuggingFaceService, parseAnalysis } from './huggingface.service';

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
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    delete process.env.AI_SIDECAR_ENABLED;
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
