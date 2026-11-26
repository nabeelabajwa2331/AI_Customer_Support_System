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
}

/** More order numbers than this in one question are ignored. */
export const MAX_ORDER_NUMBERS = 3;

// "ORD-10234", "ord 10234", "order #10234", "order number 10234", "#10234".
const ORDER_NUMBER = /(?:\bord(?:er)?(?:\s*(?:number|no\.?|num))?\s*[-#:]?\s*#?|#)\s*(\d{4,10})\b/gi;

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

function matchesAny(patterns: RegExp[], text: string): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function extractOrderNumbers(question: string): string[] {
  const numbers = [...question.matchAll(ORDER_NUMBER)].map((match) => `ORD-${match[1]}`);
  return [...new Set(numbers)].slice(0, MAX_ORDER_NUMBERS);
}

export function planInvestigation(question: string): InvestigationPlan {
  const orderNumbers = extractOrderNumbers(question);
  const asksAboutOrders = matchesAny(ORDER_PATTERNS, question);
  const asksAboutRefund =
    matchesAny(REFUND_PATTERNS, question) ||
    (PERSONAL.test(question) && matchesAny(REFUND_STATUS_PATTERNS, question));

  return {
    orderNumbers,
    // A named order is looked up directly; otherwise "my order"/"my refund"
    // needs the recent orders (refunds are read together with their order).
    recentOrders: orderNumbers.length === 0 && (asksAboutOrders || asksAboutRefund),
    account: matchesAny(ACCOUNT_PATTERNS, question),
  };
}

export function isEmptyPlan(plan: InvestigationPlan): boolean {
  return plan.orderNumbers.length === 0 && !plan.recentOrders && !plan.account;
}
