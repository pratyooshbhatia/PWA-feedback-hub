import { GoogleGenAI, Type } from '@google/genai';
import { GEMINI_MODEL_CATALOG, runAntiSlopCheck } from '../../../shared/domain';
import type { AntiSlopReport, EmailTonePreference, WebsiteObservation } from '../../../shared/types';
import type { SafeWebsiteSnapshot } from './websiteFetcher';

export interface GeminiResearchOutput {
  modelUsed: string;
  businessName: string | null;
  businessType: string | null;
  observations: WebsiteObservation[];
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  personalizedIntro: string;
  evidenceRefs: number[];
  usedFallback: boolean;
  antiSlop: AntiSlopReport;
}

const FREE_ELIGIBLE_MODELS = new Set(
  GEMINI_MODEL_CATALOG.filter((m) => m.tier === 'free_eligible').map((m) => m.id)
);

/**
 * Enforces the ₹0 free-tier Gemini model guardrail (blocks paid-only models like gemini-4-neon).
 */
export function resolveAllowedGeminiModel(requestedModel: string | undefined, blockPaidModels = true): string {
  const model = (requestedModel || 'gemini-4-hydrogen').trim();
  const known = GEMINI_MODEL_CATALOG.find((m) => m.id === model);
  if (!known) {
    throw new Error(`Unsupported Gemini model "${model}". Allowed free-tier models: ${Array.from(FREE_ELIGIBLE_MODELS).join(', ')}.`);
  }
  if (blockPaidModels && known.tier === 'paid_only') {
    throw new Error(
      `Model "${model}" requires a paid API key and is blocked by the ₹0 budget guardrail. Use gemini-4-hydrogen or gemini-3.1-flash-lite.`
    );
  }
  return model;
}

function getServerGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Generates grounded website research + a 30–60 word opening strictly from cleaned PUBLIC website text.
 * Privacy guarantee: NEVER accepts or sends customer emails, owner names, tokens, or feedback responses.
 */
export async function generateGroundedResearchAndOpening(params: {
  snapshot: SafeWebsiteSnapshot;
  requestedModel?: string;
  blockPaidModels?: boolean;
  tone?: EmailTonePreference;
  minWords?: number;
  maxWords?: number;
}): Promise<GeminiResearchOutput> {
  const model = resolveAllowedGeminiModel(params.requestedModel, params.blockPaidModels ?? true);
  const ai = getServerGeminiClient();
  const tone = params.tone ?? 'calm_founder';
  const minWords = params.minWords ?? 30;
  const maxWords = params.maxWords ?? 60;

  const systemInstruction = [
    'You are a careful product research assistant for Convert to App (PWA) on the Wix App Market.',
    'You will receive ONLY cleaned public homepage text from a business website.',
    'Extract strictly verifiable facts directly present in the excerpt. Never invent facts, customer names, sales figures, or app usage stats.',
    'NEVER mention push notifications or offline mode (temporarily unavailable).',
    'NEVER include greetings ("Hi ..."), URLs, exclamation marks, emojis, buzzwords (game-changer, elevate, seamless, revolutionize, delve, synergy), generic flattery ("stunning website"), or claims that a human personally visited or tested the site.',
    `Write a single calm, plain-language personalized opening paragraph (${minWords} to ${maxWords} words, tone: ${tone}) that references 1–2 concrete verified facts from the public excerpt and naturally leads into asking for candid feedback on their experience with Convert to App (PWA).`,
    'If the public excerpt has insufficient factual detail, set confidence to LOW, usedFallback to true, and write a brief neutral non-fabricated opening.',
  ].join(' ');

  const promptContent = JSON.stringify({
    publicUrl: params.snapshot.finalUrl,
    pageTitle: params.snapshot.title,
    metaDescription: params.snapshot.metaDescription,
    headings: params.snapshot.headings,
    publicTextExcerpt: params.snapshot.cleanExcerpt,
  });

  const response = await ai.models.generateContent({
    model,
    contents: `Analyze this public website snapshot and produce grounded JSON research + opening:\n${promptContent}`,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          businessName: { type: Type.STRING, nullable: true },
          businessType: { type: Type.STRING, nullable: true },
          confidence: { type: Type.STRING, enum: ['HIGH', 'MEDIUM', 'LOW'] },
          usedFallback: { type: Type.BOOLEAN },
          observations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                fact: { type: Type.STRING },
                sourceQuote: { type: Type.STRING },
              },
              required: ['fact', 'sourceQuote'],
            },
          },
          personalizedIntro: { type: Type.STRING },
          evidenceRefs: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
          },
        },
        required: ['confidence', 'usedFallback', 'observations', 'personalizedIntro', 'evidenceRefs'],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty structured response.');
  }

  const parsed = JSON.parse(rawText) as {
    businessName?: string | null;
    businessType?: string | null;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    usedFallback: boolean;
    observations: Array<{ fact?: string; sourceQuote?: string }>;
    personalizedIntro: string;
    evidenceRefs: number[];
  };

  const observations: WebsiteObservation[] = Array.isArray(parsed.observations)
    ? parsed.observations.slice(0, 5).map((obs) => ({
        fact: String(obs.fact ?? '').trim(),
        sourceUrl: params.snapshot.finalUrl,
        excerpt: String(obs.sourceQuote ?? '').trim(),
      }))
    : [];
  const evidenceRefs = Array.isArray(parsed.evidenceRefs) ? parsed.evidenceRefs : [];
  const intro = (parsed.personalizedIntro ?? '').trim();
  const antiSlop = runAntiSlopCheck(intro, observations, evidenceRefs, minWords, maxWords, Boolean(parsed.usedFallback));

  return {
    modelUsed: model,
    businessName: parsed.businessName?.trim() || null,
    businessType: parsed.businessType?.trim() || null,
    observations,
    confidence: parsed.confidence || 'LOW',
    personalizedIntro: intro,
    evidenceRefs,
    usedFallback: Boolean(parsed.usedFallback),
    antiSlop,
  };
}
