// Dependable answers: retrieve owner-approved, guest-visible entries for this property only,
// let the model phrase an answer from those excerpts alone, and verify what comes back.
import { NO_ANSWER, type Answer } from '../../shared/types.js';
import { cosine, extractSteps, lexicalSearch } from '../../shared/text.js';
import type { Ctx } from './context.js';
import { guestVisibleGuide, sourceLabelOf, type GuideEntry } from './guide.js';
import { isUrgent } from './urgent.js';

interface Candidate {
  entry: GuideEntry;
  coverage: number;
  lexScore: number;
  sim: number | null;
  confidence: number; // 0..1
}

export async function retrieve(ctx: Ctx, propertyId: string, question: string): Promise<Candidate[]> {
  const entries = await guestVisibleGuide(ctx, propertyId);
  if (!entries.length) return [];
  const lex = new Map(
    lexicalSearch(question, entries.map((e) => ({ id: e.id, title: e.title, body: e.body, aliases: e.aliases }))).map((h) => [h.id, h]),
  );
  let qVec: number[] | null = null;
  const useVectors = ctx.model.embeddingModel && entries.some((e) => e.embedding && e.embedding_model === ctx.model.embeddingModel);
  if (useVectors) {
    try {
      qVec = (await ctx.model.embed([question], 'query'))?.[0] ?? null;
    } catch (err) {
      ctx.log.warn({ err: String(err) }, 'query embedding failed; lexical only');
    }
  }
  const out: Candidate[] = [];
  for (const entry of entries) {
    const h = lex.get(entry.id);
    const coverage = h?.coverage ?? 0;
    const sim = qVec && entry.embedding && entry.embedding_model === ctx.model.embeddingModel ? cosine(qVec, entry.embedding) : null;
    // Lexical confidence: needs most of the question's content words (after synonyms).
    const lexConf = h && h.score > 0.3 ? coverage : 0;
    // Embedding similarity for these models sits ~0.45 unrelated, ~0.65+ same topic.
    const vecConf = sim === null ? 0 : Math.max(0, Math.min(1, (sim - 0.5) / 0.25));
    const confidence = Math.max(lexConf, vecConf);
    if (confidence >= 0.5) out.push({ entry, coverage, lexScore: h?.score ?? 0, sim, confidence });
  }
  return out.sort((a, b) => b.confidence - a.confidence || b.lexScore - a.lexScore).slice(0, 3);
}

function extractive(c: Candidate, mode: Answer['mode']): Answer {
  const { intro, steps } = extractSteps(c.entry.body);
  const partial = c.coverage < 1 && c.sim === null; // some of the question's words aren't in the entry
  return {
    kind: partial ? 'partial' : 'answered',
    text: steps.length ? intro : c.entry.body,
    steps,
    sources: [{ id: c.entry.id, label: sourceLabelOf(c.entry) }],
    offerHost: partial,
    urgent: false,
    mode,
  };
}

const unknown = (mode: Answer['mode']): Answer => ({ kind: 'unknown', text: NO_ANSWER, steps: [], sources: [], offerHost: true, urgent: false, mode });

export async function answerQuestion(ctx: Ctx, property: { id: string; name: string }, question: string): Promise<Answer> {
  const urgent = isUrgent(question);
  const cands = await retrieve(ctx, property.id, question);
  let answer: Answer;
  if (!cands.length) {
    answer = unknown(ctx.model.name === 'demo' ? 'demo' : 'model');
  } else if (ctx.model.name === 'demo') {
    answer = extractive(cands[0], 'demo');
  } else {
    try {
      const r = await ctx.model.compose(
        property.name,
        question,
        cands.map((c) => ({ id: c.entry.id, title: c.entry.title, body: c.entry.body, sourceLabel: sourceLabelOf(c.entry) })),
      );
      const byId = new Map(cands.map((c) => [c.entry.id, c.entry]));
      const used = r.sourceIds.filter((id) => byId.has(id));
      if (r.status === 'clarify' && r.clarifyingQuestion) {
        answer = { kind: 'clarify', text: r.clarifyingQuestion, steps: [], sources: [], offerHost: true, urgent: false, mode: 'model', clarifyingQuestion: r.clarifyingQuestion };
      } else if ((r.status === 'answered' || r.status === 'partial') && used.length && (r.answer || r.steps.length)) {
        answer = {
          kind: r.status,
          text: r.answer,
          steps: r.steps,
          sources: used.map((id) => ({ id, label: sourceLabelOf(byId.get(id)!) })),
          offerHost: r.status === 'partial',
          urgent: false,
          mode: 'model',
        };
      } else {
        // Unsupported or unsourced output is never shown.
        answer = unknown('model');
      }
    } catch (err) {
      ctx.log.warn({ err: String(err) }, 'model compose failed; using approved text directly');
      // Fall back to the approved entry verbatim only when the match is strong.
      answer = cands[0].confidence >= 0.75 ? extractive(cands[0], 'demo') : unknown('model');
    }
  }
  if (urgent) answer = { ...answer, urgent: true, offerHost: true };
  return answer;
}
