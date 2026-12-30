// The catalog advertises capabilities, not prices. Prefer known model families
// in catalog order. Never infer an ID, change provider or opt into extra credits.
export function modelTask(access, text, role = '') {
  if (role === 'reviewer' || access === 'plan') return 'analysis';
  const ask = text
    .replace(/^[ \t]*>.*$/gm, '')
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]*"/g, ' [quoted] ')
    .replace(/@(chatgpt|codex|gemini|claude|all)\b/gi, '');
  // A sticky manual Build can also carry a research question.
  if (access === 'build') {
    // Match requests inside a mixed turn, keeping nouns like "research page"
    // and quoted examples out of the routing decision.
    const decision = /(?:^|[.!?;:\n]|,(?!\s*which\b)|\b(?:and|then|also|next|please|first|finally|you|want you to|need you to))\s*(?:research|decide|recommend|compare|evaluate|investigate|review|assess|analy[sz]e|which|should|what do you (?:think|recommend)|what are the trade[ -]?offs)\b/i;
    const whichQuestion = /,\s*which\b[^.!?\n]*\?/i;
    return decision.test(ask) || whichQuestion.test(ask)
      ? 'analysis'
      : 'implementation';
  }
  return /\b(research|decide|decision|recommend\w*|compar\w*|trade[ -]?offs?|architect\w*|review|evaluate|investigate|assess|analyse|analyze|which|should|what do you think|thoughts)\b/i.test(ask)
    ? 'analysis'
    : 'routine';
}

const families = {
  chatgpt: {
    economy: [/^gpt-[\d.]+-(?:codex-)?mini$/i, /^codex-mini(?:-latest)?$/i, /^gpt-[\d.]+-luna$/i, /^gpt-[\d.]+-(?:sol|terra|astra)$/i],
    analysis: [/^gpt-[\d.]+$/i, /^gpt-[\d.]+-codex$/i, /^gpt-[\d.]+-(?:astra|sol|terra|luna)$/i],
  },
  claude: {
    economy: [/\bhaiku\b/i, /\bsonnet\b/i],
    analysis: [/\bopus\b/i, /\bsonnet\b/i],
  },
  gemini: {
    economy: [/\bflash\b/i, /\bneon-low\b/i],
    analysis: [/\bpro\b/i, /\bneon-high\b/i],
  },
};

export async function taskChoices(...args) {
  return (await modelDecision(...args)).choices;
}

export async function modelDecision(id, task, choices, discover) {
  if (choices.models[id] || choices.effort[id]) return { choices, reason: 'Manual selection' };
  const unavailable = { choices, reason: 'Fallback - catalog unavailable or empty' };
  const analysis = task === 'analysis';
  let catalog;
  try {
    catalog = await discover(id);
  } catch {
    return unavailable;
  }
  if (!Array.isArray(catalog) || !catalog.length) return unavailable;
  const list = catalog.filter(
    (m) => typeof m?.id === 'string' && !m.credits && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(m.id),
  );
  const patterns = families[id][analysis ? 'analysis' : 'economy'];
  // On catalogs without mini models use the advertised general-purpose family
  // for implementation. Keep routine turns on the smaller family if present.
  const preferred = id==='chatgpt' && task==='implementation' ?
    [...patterns.slice(0,2), /^gpt-[\d.]+-sol$/i, ...patterns.slice(2)] : patterns;
  for (const pattern of preferred) {
    const match = list.find((m) => pattern.test(m.id));
    if (!match) continue;
    const level = analysis ? 'high' : task === 'implementation' ? 'medium' : 'low';
    const supported = Array.isArray(match.efforts) && match.efforts.includes(level);
    return {
      choices: {
        models: { ...choices.models, [id]: match.id },
        effort: supported ? { ...choices.effort, [id]: level } : choices.effort,
      },
      reason: analysis ? 'Analysis preference' : 'Economy preference',
    };
  }
  return { choices, reason: 'Fallback - no eligible model for this task' };
}
