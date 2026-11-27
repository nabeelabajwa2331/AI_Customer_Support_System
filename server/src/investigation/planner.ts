// Decides which of the customer's own records a question needs.
//
// The plan is deterministic on purpose: the small models this app runs on
// (qwen2.5:3b, llama-3.1-8b) call tools unreliably, and keeping data-access
// decisions in code makes them testable and auditable. The model never chooses
// what to read; it only explains what the plan retrieved.

export interface InvestigationPlan {
  /** Normalised order numbers mentioned in the question, e.g. "ORD-10234". */
  orderNumbers: string[];
  /** Read the customer's recent orders (asked about "my order" without a number). */
  recentOrders: boolean;
  /** Read the customer's basic account details. */
  account: boolean;
  /** Check current service incidents (the customer reports an error or outage). */
  serviceStatus: boolean;
}

/** More order numbers than this in one question are ignored. */
export const MAX_ORDER_NUMBERS = 3;

// "ORD-10234", "ord 10234", "order #10234", "order number 10234", "#10234".
const ORDER_NUMBER =
  /(?:\bord(?:er)?(?:\s*(?:number|no\.?|num))?\s*[-#:]?\s*#?|#)\s*(\d{4,10})\b/gi;

// Questions about the customer's own orders rather than about policy in general.
const ORDER_PATTERNS: RegExp[] = [
  /\b(?:my|our)\s+(?:\w+\s+)?(?:orders?|packages?|parcels?|deliver(?:y|ies)|shipments?|purchases?)\b/i,
  /\bi\s+(?:just\s+)?(?:ordered|bought|purchased|paid\s+for)\b/i,
  /\b(?:track|tracking)\b/i,
  /\bwhere(?:'s|\s+is)\s+(?:my|the)\b/i,
  /\b(?:has|have|did|was|is)\s+(?:my|it|they|the\s+order)\b.*\b(?:ship(?:ped)?|arrived?|deliver(?:ed)?|dispatched|sent)\b/i,
  /\b(?:hasn'?t|haven'?t|didn'?t|never)\s+(?:arrived|shipped|been\s+delivered|come|received)\b/i,
];

// Questions about the status of the customer's own refund.
const REFUND_PATTERNS: RegExp[] = [
  /\b(?:my|our)\s+(?:refunds?|returns?|money)\b/i,
  /\b(?:been|was|got|get|received?)\s+refunded\b/i,
];

// Status wording that only means "my refund" when the question is personal:
// "How long does an approved refund take?" is a policy question.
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

// The customer reports something not working: worth checking for a known
// incident before troubleshooting. Policy questions ("can I cancel?") never match.
const PROBLEM_PATTERNS: RegExp[] = [
  /\b(?:errors?|error\s+code|bugs?|glitch(?:es|y)?|outage|crash(?:es|ed|ing)?|time[sd]?\s*out|timeout)\b/i,
  /\b(?:not|isn'?t|aren'?t|doesn'?t|don'?t|won'?t|stopped|never)\s+(?:\w+\s+)?(?:working|work|load(?:ing)?|open(?:ing)?|respond(?:ing)?|go(?:ing)?\s+through)\b/i,
  /\b(?:can'?t|cannot|unable\s+to|couldn'?t)\s+(?:log\s*in|sign\s*in|access|load|open|connect|check\s*out|pay|place\s+(?:an?\s+)?order|reach)\b/i,
  /\b(?:is|are|seems?|was|site|app|website|service|server|checkout|payments?)\s+(?:\w+\s+)?(?:down|broken|slow|failing|failed|stuck)\b/i,
  /\b(?:payment|checkout|login|page)\s+(?:keeps\s+)?(?:fail(?:s|ed|ing)?|declin(?:es|ed|ing))\b/i,
];

// "it", "that one", "the same order": the question continues an earlier turn.
const FOLLOW_UP_REFERENCE = /\b(?:it|its|it's|that|this|those|these|them|they|same|one)\b/i;

/** How many earlier questions a follow-up may reach back to for an order number. */
export const FOLLOW_UP_LOOKBACK = 2;

function matchesAny(patterns: RegExp[], text: string): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function extractOrderNumbers(question: string): string[] {
  const numbers = [...question.matchAll(ORDER_NUMBER)].map((match) => `ORD-${match[1]}`);
  return [...new Set(numbers)].slice(0, MAX_ORDER_NUMBERS);
}

/**
 * Order numbers a follow-up question refers to: those named in the most recent
 * earlier question that named any. Only the customer's own words are used, and
 * every lookup is still scoped to the signed-in customer.
 */
function carriedOrderNumbers(question: string, earlierQuestions: readonly string[]): string[] {
  if (!FOLLOW_UP_REFERENCE.test(question)) return [];
  const oldest = Math.max(0, earlierQuestions.length - FOLLOW_UP_LOOKBACK);
  for (let i = earlierQuestions.length - 1; i >= oldest; i -= 1) {
    const numbers = extractOrderNumbers(earlierQuestions[i]!);
    if (numbers.length > 0) return numbers;
  }
  return [];
}

/**
 * Decides which records a question needs. `earlierQuestions` (oldest first) are
 * the customer's previous questions in this conversation, so a follow-up such
 * as "has it shipped?" reads the order named a turn earlier.
 */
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
    // A named order is looked up directly; otherwise "my order"/"my refund"
    // needs the recent orders (refunds are read together with their order).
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
