// Both the composer and the server use this decision. Only the current human
// message can request a write. Never scan tool output, attachments or memory.
function request(text) {
  return text
    .replace(/^ {0,3}>.*$/gm, '')
    .replace(
      /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|(?:^|\s)'[^'\n]*'/g,
      ' [quoted] ',
    )
    .replace(/@(chatgpt|codex|gemini|claude|all)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/^[,:! ]+/, '')
    .replace(
      /^(?:(?:hey|please|ok(?:ay)?|yes|now|go ahead and|go ahead,|i want you to|i need you to)[,!\s]+)+/,
      '',
    );
}

const change =
  /^(?:implement|fix|edit|update|create|add|patch|refactor|build|modify|change|rename|write|replace|apply|correct|improve|adjust|rewrite|make|wire up|introduce|resolve|repair|move|integrate|style|rework)\b/;
const inspect =
  /^(?:(?:can|could|would|will) you (?:please )?)?(?:read|check|look (?:at|into|through)|inspect|plan|review|audit|investigate|diagnose|debug|trace|analyse|analyze|examine|verify|find|explore|compare|test|figure out|show me (?:where|how)|walk me through)\b/;
const protectedAction =
  /\b(?:delet\w*|remove|drop|wipe|destructive|truncate|reset|erase|destroy|revert|purge|uninstall|deploy\w*|publish|push|commit|merge|release|restart|send|email|upload|post to|github|notion|mcp)\b/;
const restrict =
  /\b(?:don['’]?t|do not|never|not yet|no (?:edits?|changes?|writes?|coding|implementation)|read[ -]only|without (?:editing|changing|writing|modifying)|hold off|wait for|before (?:you|editing|implementing)|(?:plan|discuss|review|explain|proposal) only|only (?:plan|discuss|review|explain)|unless|if)\b/;
const conversation =
  /^(?:update (?:me|us|on)|make (?:a suggestion|sure|sense)|change (?:my|your) mind|write (?:back|down)|build (?:time|status)|(?:write|create|make|build|draft|update|add|give me) (?:me )?(?:a |an |the )?(?:plan|proposal|prompt|list|summary|reply|message|example|task|ticket|outline|suggestion|memory|decision|case for|recommendation|comparison|argument|note|status report|response|description|roadmap|guide|explanation|draft|review|design|checklist|report|specification|question|table|diagram|sketch|mockup))\b/;

function followUp(history, project) {
  const last = history.at(-1);
  const human = history.findLast((m) => m.by === 'user');
  if (
    !human?.id ||
    human.note ||
    human.targets?.length !== 1 ||
    human.blind ||
    human.independent ||
    human.workspaceKey !== project.workspaceKey ||
    last?.parent !== human.id ||
    last.status !== 'done' ||
    last.patch ||
    last.request ||
    last.warning
  )
    return 'discuss';
  const prior = request(human.text);
  // Look at the proposed next step, not examples earlier in a long answer.
  const answer = request(last.text)
    .split(/(?<=[.!?])\s+/)
    .at(-1);
  // Require a concrete topic from the human as well as a proposed next step.
  if (
    restrict.test(prior) ||
    protectedAction.test(prior) ||
    protectedAction.test(answer) ||
    conversation.test(prior) ||
    !prior ||
    /\b(?:don['’]?t|do not|already implemented)\b/.test(answer)
  )
    return 'discuss';
  const proposal =
    /\b(?:i(?:['’]d| (?:can|would|could|recommend|suggest|propose))|shall i|should i|want me to|let['’]s|next step|plan is to) (?:(?:now|also|then|directly|to) ){0,2}(?:implement|fix|add|build|change|edit|update|refactor|patch|create|apply|write|replace|make)\b/;
  const topic =
    /^(?:can|could|should) we (?:auto|switch|enable|allow|use|have|make)\b|\b(?:implement|fix|add|build|change|edit|update|refactor|patch|create|replace|feature|improve|support|introduce|bug|broken|working|solution|failing|fails|crashes|crashing|error)\b/;
  if (
    topic.test(prior) &&
    proposal.test(answer) &&
    !/\b(?:or|instead|explain|outline|plan|proposal|diagram|example|guide|summary)\b/.test(answer)
  )
    return 'build';
  if (human.access === 'plan' || /\b(?:inspect|investigate|check|review|diagnose|look into)\b/.test(answer))
    return 'plan';
  return 'discuss';
}

function intent(text, history, project) {
  if (/^(?:go ahead|do it|proceed|let['’]s do it|go for it|yes,? go ahead)[.!]*$/.test(text))
    return followUp(history, project);
  if (
    !text ||
    conversation.test(text) ||
    /^(?:discuss|explain|brainstorm|imagine|suppose|what if|should we|can we|how (?:can|would|should) we)\b/.test(
      text,
    )
  )
    return 'discuss';
  if (
    /^(?:build|patch|update|fix|change|edit) (?:has |is |was )?(?:fail\w*|broken|crash\w*|error\w*|doesn['’]?t|didn['’]?t|not working|still)\b/.test(
      text,
    )
  )
    return 'plan';
  if (
    inspect.test(text) ||
    /^(?:why (?:is|does|did|are|isn|doesn|won)|where (?:is|does|are)|what (?:broke|changed|caused))\b/.test(
      text,
    )
  )
    return 'plan';
  if (change.test(text) && !restrict.test(text) && !text.includes('?') && !protectedAction.test(text))
    return 'build';
  if (
    /\b(?:codebase|existing implementation|repository|stack trace|regression|failing|crashing|isn['’]?t working|not working)\b|(?:^|\s)#[\w./-]+/.test(
      text,
    )
  )
    return 'plan';
  return 'discuss';
}

export function workspaceMode(message, history, project, targets) {
  const automatic = message.access === 'auto';
  const text = request(message.text || '');
  let access = message.access || 'discuss';
  if (automatic) {
    access =
      !targets.length || !project?.root || message.independent
        ? 'discuss'
        : message.review
          ? 'plan'
          : intent(text, message.blind || message.quote ? [] : history, project);
    if (access === 'build' && !project.write) access = 'plan';
  }
  // A single turn has one workspace mode. Keep mixed assignments reviewable.
  const mixed = targets.length > 1 && /\b(?:review|inspect|check|discuss|plan|explain)\b/.test(text);
  const autoApply =
    access === 'build' &&
    project?.permission === 'trusted' &&
    targets.length > 0 &&
    !mixed &&
    !message.independent &&
    !message.review &&
    !protectedAction.test(text) &&
    !restrict.test(text) &&
    !text.includes('?') &&
    !conversation.test(text) &&
    (automatic || intent(text, [], project) === 'build');
  return { access, automatic, autoApply };
}
