/**
 * cv-training-samples.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Labeled training samples for improving scoring accuracy.
 *
 * Mục đích:
 *   - Mỗi sample là một CV text đã được con người gán nhãn (role, level, score).
 *   - Dùng để:
 *       1. Tính IDF corpus thực tế (cải thiện TF-IDF).
 *       2. Làm prior cho Naive Bayes role classification.
 *       3. Làm K=nearest neighbor anchors cho KNN.
 *       4. Tune threshold cho Expert System rules.
 *
 * Cách mở rộng:
 *   - Thêm sample mới vào mảng CV_TRAINING_SAMPLES.
 *   - Mỗi sample có: role, level, score (0-100), keywords (đặc trưng role).
 *   - Không cần full CV text — chỉ cần keyword bag đủ để train.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export type ExperienceLevel =
  | 'Intern'
  | 'Fresher'
  | 'Junior'
  | 'Middle'
  | 'Senior'
  | 'Lead';

export interface CvTrainingSample {
  id: string;
  role: string; // key khớp với ROLE_KNOWLEDGE_BASE
  level: ExperienceLevel;
  score: number; // human-labeled score 0–100
  /** Feature keywords present in this CV (not full text — privacy-safe) */
  keywords: string[];
  /** Signals NOT present (negative features) */
  missingKeywords?: string[];
  /** Short description of this profile type */
  profileDescription: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// MOBILE DEVELOPER SAMPLES
// ─────────────────────────────────────────────────────────────────────────────

const MOBILE_SAMPLES: CvTrainingSample[] = [
  {
    id: 'mobile_rn_intern_01',
    role: 'mobile',
    level: 'Intern',
    score: 62,
    keywords: [
      'react native',
      'javascript',
      'typescript',
      'expo',
      'react navigation',
      'api integration',
      'git',
      'mobile app',
      'cross-platform',
    ],
    missingKeywords: [
      'redux',
      'testing',
      'app store',
      'performance optimization',
    ],
    profileDescription:
      'React Native intern với kiến thức cơ bản, có dự án thực tế',
  },
  {
    id: 'mobile_rn_intern_02',
    role: 'mobile',
    level: 'Intern',
    score: 55,
    keywords: [
      'react native',
      'flutter',
      'dart',
      'javascript',
      'restful api',
      'firebase',
      'github',
      'mobile development',
      'intern',
    ],
    missingKeywords: [
      'expo',
      'async storage',
      'push notification',
      'unit test',
    ],
    profileDescription:
      'Mobile intern chuyển từ Flutter sang React Native, CV đề cập cả hai stack',
  },
  {
    id: 'mobile_flutter_fresher_01',
    role: 'mobile',
    level: 'Fresher',
    score: 68,
    keywords: [
      'flutter',
      'dart',
      'bloc',
      'provider',
      'firebase',
      'rest api',
      'sqlite',
      'dio',
      'git',
      'android studio',
      'mobile app',
    ],
    missingKeywords: ['ios', 'swift', 'app store'],
    profileDescription:
      'Flutter fresher với kiến thức bloc pattern và firebase',
  },
  {
    id: 'mobile_rn_junior_01',
    role: 'mobile',
    level: 'Junior',
    score: 75,
    keywords: [
      'react native',
      'expo',
      'typescript',
      'redux',
      'react navigation',
      'async storage',
      'push notification',
      'firebase',
      'jest',
      'git',
    ],
    missingKeywords: [
      'native module',
      'performance optimization',
      'app store deployment',
    ],
    profileDescription:
      'React Native junior 1 năm kinh nghiệm, có app thực tế trên store',
  },
  {
    id: 'mobile_rn_middle_01',
    role: 'mobile',
    level: 'Middle',
    score: 82,
    keywords: [
      'react native',
      'typescript',
      'redux',
      'react navigation',
      'expo',
      'native module',
      'android',
      'ios',
      'jest',
      'detox',
      'firebase',
      'performance optimization',
      'app store',
      'google play',
    ],
    profileDescription:
      'React Native middle 2–3 năm, đã publish app cả Android & iOS',
  },
  {
    id: 'mobile_flutter_intern_cross_01',
    role: 'mobile',
    level: 'Intern',
    score: 58,
    keywords: [
      'flutter',
      'dart',
      'react',
      'next.js',
      'typescript',
      'restful api',
      'postgresql',
      'supabase',
      'git',
      'docker',
      'intern',
      'mobile app',
      'academic project',
    ],
    missingKeywords: ['react native', 'expo', 'bloc', 'firebase', 'app store'],
    profileDescription:
      'Mobile intern nền tảng Flutter + web stack, ứng tuyển React Native — profile tương tự Trần Trường Thuận',
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// FRONTEND DEVELOPER SAMPLES
// ─────────────────────────────────────────────────────────────────────────────

const FRONTEND_SAMPLES: CvTrainingSample[] = [
  {
    id: 'fe_intern_01',
    role: 'frontend',
    level: 'Intern',
    score: 60,
    keywords: ['react', 'javascript', 'html', 'css', 'git', 'tailwind', 'vite'],
    missingKeywords: ['typescript', 'testing', 'next.js', 'redux'],
    profileDescription: 'Frontend intern cơ bản React',
  },
  {
    id: 'fe_junior_01',
    role: 'frontend',
    level: 'Junior',
    score: 72,
    keywords: [
      'react',
      'typescript',
      'next.js',
      'tailwind',
      'redux',
      'jest',
      'git',
      'figma',
    ],
    profileDescription: 'Frontend junior 1 năm kinh nghiệm React + TypeScript',
  },
  {
    id: 'fe_senior_01',
    role: 'frontend',
    level: 'Senior',
    score: 88,
    keywords: [
      'react',
      'vue',
      'typescript',
      'next.js',
      'webpack',
      'vite',
      'jest',
      'storybook',
      'ci/cd',
      'docker',
      'performance optimization',
      'accessibility',
    ],
    profileDescription: 'Frontend senior 5+ năm, multi-framework',
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// BACKEND DEVELOPER SAMPLES
// ─────────────────────────────────────────────────────────────────────────────

const BACKEND_SAMPLES: CvTrainingSample[] = [
  {
    id: 'be_intern_01',
    role: 'backend',
    level: 'Intern',
    score: 58,
    keywords: [
      'node.js',
      'javascript',
      'express',
      'mongodb',
      'git',
      'rest api',
    ],
    profileDescription: 'Backend intern Node.js cơ bản',
  },
  {
    id: 'be_junior_01',
    role: 'backend',
    level: 'Junior',
    score: 70,
    keywords: [
      'node.js',
      'typescript',
      'nestjs',
      'postgresql',
      'docker',
      'jwt',
      'git',
    ],
    profileDescription: 'Backend junior NestJS + PostgreSQL',
  },
  {
    id: 'be_middle_01',
    role: 'backend',
    level: 'Middle',
    score: 80,
    keywords: [
      'java',
      'spring boot',
      'microservices',
      'postgresql',
      'redis',
      'kafka',
      'docker',
      'kubernetes',
      'jwt',
      'ci/cd',
    ],
    profileDescription: 'Backend middle Java microservices',
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// FULLSTACK SAMPLES
// ─────────────────────────────────────────────────────────────────────────────

const FULLSTACK_SAMPLES: CvTrainingSample[] = [
  {
    id: 'fs_junior_01',
    role: 'fullstack',
    level: 'Junior',
    score: 68,
    keywords: [
      'react',
      'node.js',
      'typescript',
      'postgresql',
      'git',
      'docker',
      'rest api',
    ],
    profileDescription: 'Fullstack junior React + Node.js',
  },
  {
    id: 'fs_middle_01',
    role: 'fullstack',
    level: 'Middle',
    score: 78,
    keywords: [
      'react',
      'next.js',
      'node.js',
      'nestjs',
      'typescript',
      'postgresql',
      'mongodb',
      'redis',
      'docker',
      'ci/cd',
      'aws',
    ],
    profileDescription: 'Fullstack middle MERN/PERN stack',
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// AGGREGATED EXPORT
// ─────────────────────────────────────────────────────────────────────────────

export const CV_TRAINING_SAMPLES: CvTrainingSample[] = [
  ...MOBILE_SAMPLES,
  ...FRONTEND_SAMPLES,
  ...BACKEND_SAMPLES,
  ...FULLSTACK_SAMPLES,
];

/**
 * Get training samples for a specific role.
 */
export function getSamplesForRole(role: string): CvTrainingSample[] {
  return CV_TRAINING_SAMPLES.filter((s) => s.role === role);
}

/**
 * Find the K nearest training samples to a given keyword set.
 * Uses Jaccard similarity: |A ∩ B| / |A ∪ B|
 *
 * Dùng trong KNN để anchor scoring dựa trên labeled examples,
 * thay vì chỉ dựa vào rule-based thresholds.
 */
export function findNearestSamples(
  cvKeywords: string[],
  role: string,
  k: number = 3,
): CvTrainingSample[] {
  const cvSet = new Set(cvKeywords.map((k) => k.toLowerCase()));
  const roleSamples = getSamplesForRole(role);

  const scored = roleSamples.map((sample) => {
    const sampleSet = new Set(sample.keywords.map((k) => k.toLowerCase()));
    // Jaccard similarity
    const intersection = [...cvSet].filter((w) => sampleSet.has(w)).length;
    const union = new Set([...cvSet, ...sampleSet]).size;
    const jaccard = union > 0 ? intersection / union : 0;
    return { sample, jaccard };
  });

  scored.sort((a, b) => b.jaccard - a.jaccard);
  return scored.slice(0, k).map((s) => s.sample);
}

/**
 * Estimate score from K nearest training samples (weighted by Jaccard similarity).
 * Returns null if no samples match (< 0.05 similarity).
 *
 * Thay thế hard-coded scoring thresholds bằng learned estimates từ training data.
 */
export function estimateScoreFromSamples(
  cvKeywords: string[],
  role: string,
  k: number = 3,
): number | null {
  const cvSet = new Set(cvKeywords.map((w) => w.toLowerCase()));
  const roleSamples = getSamplesForRole(role);
  if (roleSamples.length === 0) return null;

  const scored = roleSamples.map((sample) => {
    const sampleSet = new Set(sample.keywords.map((w) => w.toLowerCase()));
    const intersection = [...cvSet].filter((w) => sampleSet.has(w)).length;
    const union = new Set([...cvSet, ...sampleSet]).size;
    const jaccard = union > 0 ? intersection / union : 0;
    return { sample, jaccard };
  });

  scored.sort((a, b) => b.jaccard - a.jaccard);
  const topK = scored.slice(0, k).filter((s) => s.jaccard >= 0.05);
  if (topK.length === 0) return null;

  // Weighted average of labeled scores
  const totalWeight = topK.reduce((sum, s) => sum + s.jaccard, 0);
  const weightedScore = topK.reduce(
    (sum, s) => sum + s.sample.score * s.jaccard,
    0,
  );
  return Math.round(weightedScore / totalWeight);
}
