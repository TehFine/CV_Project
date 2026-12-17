export type CategoryWeights = {
  skills_match: number;
  experience: number;
  education: number;
  format: number;
  keywords: number;
};

const DEFAULT_WEIGHTS: CategoryWeights = {
  skills_match: 35,
  experience: 30,
  education: 15,
  format: 10,
  keywords: 10,
};

// Role-specific weight overrides
const ROLE_WEIGHTS: Record<string, Partial<CategoryWeights>> = {
  backend: {
    skills_match: 38,
    experience: 32,
    education: 15,
    format: 7,
    keywords: 8,
  },
  frontend: {
    skills_match: 36,
    experience: 30,
    education: 14,
    format: 10,
    keywords: 10,
  },
  fullstack: {
    skills_match: 35,
    experience: 32,
    education: 13,
    format: 10,
    keywords: 10,
  },
  data: {
    skills_match: 32,
    experience: 28,
    education: 25,
    format: 7,
    keywords: 8,
  },
  devops: {
    skills_match: 40,
    experience: 32,
    education: 12,
    format: 8,
    keywords: 8,
  },
  mobile: {
    skills_match: 37,
    experience: 30,
    education: 15,
    format: 10,
    keywords: 8,
  },
  tester: {
    skills_match: 35,
    experience: 30,
    education: 15,
    format: 10,
    keywords: 10,
  },
  security: {
    skills_match: 40,
    experience: 30,
    education: 15,
    format: 7,
    keywords: 8,
  },
};

export function getWeights(role: string): CategoryWeights {
  return { ...DEFAULT_WEIGHTS, ...(ROLE_WEIGHTS[role] ?? {}) };
}
