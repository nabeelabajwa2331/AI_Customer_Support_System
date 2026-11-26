// Recognises questions that must go to a person instead of being answered by
// the model: security incidents, safety issues, payment disputes, legal
// threats, and explicit requests for a human.
//
// Deterministic on purpose (same reasoning as the investigation planner): a
// small model cannot be trusted to notice "someone else is using my account"
// reliably, and these rules must be testable. Wording is deliberately narrow
// so ordinary policy questions ("what is your security policy?") still get
// answered.
import type { EscalationReason, TicketPriority } from '@prisma/client';

export interface EscalationTrigger {
  reason: EscalationReason;
  priority: TicketPriority;
}

interface Rule extends EscalationTrigger {
  patterns: RegExp[];
}

// Most serious first; the first matching rule wins.
const RULES: Rule[] = [
  {
    reason: 'SAFETY',
    priority: 'URGENT',
    patterns: [
      /\b(?:injur(?:ed|y|ies)|hurt (?:me|myself|my|him|her|them|someone))\b/i,
      /\b(?:caught|catches|catching|on) fire\b|\bfire hazard\b|\b(?:exploded|explosion|overheat(?:ed|ing)|smok(?:ed|ing) from)\b/i,
      /\b(?:electric(?:al)? shock|electrocuted|shocked me)\b/i,
      /\b(?:allergic reaction|poison(?:ed|ing)|choking hazard|hospital|emergency room)\b/i,
    ],
  },
  {
    reason: 'SECURITY',
    priority: 'URGENT',
    patterns: [
      /\b(?:hacked|compromised)\b/i,
      /\bunauthori[sz]ed\s+(?:access|login|log-?in|sign-?in|charges?|purchases?|orders?|transactions?|payments?)\b/i,
      /\bsomeone\s+(?:else\s+)?(?:has\s+|had\s+|is\s+)?(?:logged|signed|logging|signing|got|getting|broke)\s+in(?:to)?\b/i,
      /\bsomeone\s+(?:else\s+)?(?:is\s+)?(?:using|accessed|accessing|changed)\s+my\s+(?:account|password|email|card)\b/i,
      /\b(?:didn'?t|did not|never)\s+(?:make|made|place|placed|order|ordered|authori[sz]ed?|buy|bought|purchase|purchased)\s+(?:this|that|these|those|the|an?|any)?\s*(?:order|purchase|charge|payment|transaction)s?\b/i,
      /\b(?:stolen|lost)\s+(?:credit\s+|debit\s+)?(?:card|account|identity|password)\b/i,
      /\b(?:card|account|identity|password|details)\s+(?:was|were|has been|have been|got)\s+stolen\b/i,
      /\b(?:identity theft|phishing|fraud(?:ulent)?|scam(?:med)?)\b/i,
      /\bsuspicious\s+(?:activity|login|log-?in|sign-?in|email|charge|transaction)s?\b/i,
    ],
  },
  {
    reason: 'PAYMENT_DISPUTE',
    priority: 'HIGH',
    patterns: [
      /\bcharge-?backs?\b/i,
      /\b(?:charged|billed)\s+(?:me\s+)?(?:twice|two times|double|more than once)\b|\bdouble[- ]charged\b/i,
      /\bdispute\s+(?:the|a|this|that|my)?\s*(?:charge|payment|transaction)\b/i,
      /\b(?:file|filed|filing|open|opened|opening|raise|raised)\s+an?\s+(?:dispute|claim)\s+with\s+(?:my\s+)?(?:bank|card|credit card|paypal)\b/i,
    ],
  },
  {
    reason: 'LEGAL',
    priority: 'HIGH',
    patterns: [
      /\b(?:my\s+)?(?:lawyer|attorney|solicitor)\b/i,
      /\b(?:legal action|lawsuit|small claims|take you to court)\b/i,
      /\b(?:sue|suing)\s+(?:you|your|the company)\b/i,
      /\breport\s+(?:you|this|your company)\s+to\b/i,
      /\bconsumer\s+(?:protection|rights)\s+(?:agency|authority|office|bureau)\b/i,
    ],
  },
  {
    reason: 'CUSTOMER_REQUEST',
    priority: 'NORMAL',
    patterns: [
      /\b(?:talk|speak|chat)\s+(?:to|with)\s+(?:a|an|some|your|the)?\s*(?:real\s+|actual\s+|live\s+)?(?:human|person|people|agent|representative|rep|manager|supervisor|someone|somebody|staff|support\s+(?:agent|team|staff))\b/i,
      /\b(?:real|actual|live)\s+(?:human|person|agent)\b/i,
      /\bhuman\s+(?:agent|support|help|being)\b/i,
      /\b(?:connect|transfer|put)\s+me\s+(?:to|through|with)\b/i,
      /\bescalate\b/i,
    ],
  },
];

export function detectEscalation(question: string): EscalationTrigger | null {
  for (const rule of RULES) {
    if (rule.patterns.some((pattern) => pattern.test(question))) {
      return { reason: rule.reason, priority: rule.priority };
    }
  }
  return null;
}
