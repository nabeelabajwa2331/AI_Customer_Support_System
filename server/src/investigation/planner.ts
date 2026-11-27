// Data access is decided in code, not by the model: small models call tools
// unreliably, and deterministic plans are testable.

export interface InvestigationPlan {
  /** e.g. "ORD-10234" */
  orderNumbers: string[];
  recentOrders: boolean;
  account: boolean;
  serviceStatus: boolean;
}

export const MAX_ORDER_NUMBERS = 3;

// "ORD-10234", "ord 10234", "order #10234", "order number 10234", "#10234".
const ORDER_NUMBER =
  /(?:\bord(?:er)?(?:\s*(?:number|no\.?|num))?\s*[-#:]?\s*#?|#)\s*(\d{4,10})\b/gi;

const ORDER_PATTERNS: RegExp[] = [
  /\b(?:my|our)\s+(?:\w+\s+)?(?:orders?|packages?|parcels?|deliver(?:y|ies)|shipments?|purchases?)\b/i,
  /\bi\s+(?:just\s+)?(?:ordered|bought|purchased|paid\s+for)\b/i,
  /\b(?:track|tracking)\b/i,
  /\bwhere(?:'s|\s+is)\s+(?:my|the)\b/i,
  /\b(?:has|have|did|was|is)\s+(?:my|it|they|the\s+order)\b.*\b(?:ship(?:ped)?|arrived?|deliver(?:ed)?|dispatched|sent)\b/i,
  /\b(?:hasn'?t|haven'?t|didn'?t|never)\s+(?:arrived|shipped|been\s+delivered|come|received)\b/i,
];

const REFUND_PATTERNS: RegExp[] = [
  /\b(?:my|our)\s+(?:refunds?|returns?|money)\b/i,
  /\b(?:been|was|got|get|received?)\s+refunded\b/i,
];

// Only personal when combined with PERSONAL ("How long does an approved refund take?" is policy).
const REFUND_STATUS_PATTERNS: RegExp[] = [
  /\brefund\s+status\b/i,
  /\brefund\b.*\b(?:approved|rejected|denied|declined|processed|paid|received|arrived)\b/i,
  /\b(?:approved|rejected|denied|declined|processed)\b.*\brefund\b/i,
];

const PERSONAL = /\b(?:my|i|i'm|i've|me|mine|we|our)\b/i;

const ACCOUNT_PATTERNS: RegExp[] = [
  /\bmy\s+(?:account|profile|e-?mail(?:\s+address)?|details)\b/i,
  /\bwhen\s+did\s+i\s+(?:sign\s+up|join|register|create)\b/i,
];

const PROBLEM_PATTERNS: RegExp[] = [
  /\b(?:errors?|error\s+code|bugs?|glitch(?:es|y)?|outage|crash(?:es|ed|ing)?|time[sd]?\s*out|timeout)\b/i,
  /\b(?:not|isn'?t|aren'?t|doesn'?t|don'?t|won'?t|stopped|never)\s+(?:\w+\s+)?(?:working|work|load(?:ing)?|open(?:ing)?|respond(?:ing)?|go(?:ing)?\s+through)\b/i,
  /\b(?:can'?t|cannot|unable\s+to|couldn'?t)\s+(?:log\s*in|sign\s*in|access|load|open|connect|check\s*out|pay|place\s+(?:an?\s+)?order|reach)\b/i,
  /\b(?:is|are|seems?|was|site|app|website|service|server|checkout|payments?)\s+(?:\w+\s+)?(?:down|broken|slow|failing|failed|stuck)\b/i,
  /\b(?:payment|checkout|login|page)\s+(?:keeps\s+)?(?:fail(?:s|ed|ing)?|declin(?:es|ed|ing))\b/i,
];

const FOLLOW_UP_REFERENCE = /\b(?:it|its|it's|that|this|those|these|them|they|same|one)\b/i;

export const FOLLOW_UP_LOOKBACK = 2;

function matchesAny(patterns: RegExp[], text: string): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function extractOrderNumbers(question: string): string[] {
  const numbers = [...question.matchAll(ORDER_NUMBER)].map((match) => `ORD-${match[1]}`);
  return [...new Set(numbers)].slice(0, MAX_ORDER_NUMBERS);
}

// "Has it shipped?" refers to the order named in a recent earlier question.
function carriedOrderNumbers(question: string, earlierQuestions: readonly string[]): string[] {
  if (!FOLLOW_UP_REFERENCE.test(question)) return [];
  const oldest = Math.max(0, earlierQuestions.length - FOLLOW_UP_LOOKBACK);
  for (let i = earlierQuestions.length - 1; i >= oldest; i -= 1) {
    const numbers = extractOrderNumbers(earlierQuestions[i]!);
    if (numbers.length > 0) return numbers;
  }
  return [];
}

/** `earlierQuestions` are oldest first. */
export function planInvestigation(
  question: string,
  earlierQuestions: readonly string[] = [],
): InvestigationPlan {
  const named = extractOrderNumbers(question);
  const asksAboutOrders = matchesAny(ORDER_PATTERNS, question);
  const asksAboutRefund =
    matchesAny(REFUND_PATTERNS, question) ||
    (PERSONAL.test(question) && matchesAny(REFUND_STATUS_PATTERNS, question));
  const orderNumbers = named.length > 0 ? named : carriedOrderNumbers(question, earlierQuestions);

  return {
    orderNumbers,
    recentOrders: orderNumbers.length === 0 && (asksAboutOrders || asksAboutRefund),
    account: matchesAny(ACCOUNT_PATTERNS, question),
    serviceStatus: matchesAny(PROBLEM_PATTERNS, question),
  };
}

export function isEmptyPlan(plan: InvestigationPlan): boolean {
  return (
    plan.orderNumbers.length === 0 && !plan.recentOrders && !plan.account && !plan.serviceStatus
  );
}
