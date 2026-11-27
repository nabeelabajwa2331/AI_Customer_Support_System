// Fixed phrases are easier for a small model to reproduce, and let the chat
// log classify answers without loading the model client.

export const NOT_SPECIFIED_PHRASE = 'The available policy does not specify this.';

export const ACTION_UNAVAILABLE_PHRASE =
  "I'm not able to make changes to orders, refunds, or accounts myself.";

export const NOT_SPECIFIED_FALLBACK_ANSWER = `${NOT_SPECIFIED_PHRASE} Please contact support for clarification.`;

export type AutoEscalationReason =
  'CUSTOMER_REQUEST' | 'SECURITY' | 'SAFETY' | 'PAYMENT_DISPUTE' | 'LEGAL' | 'UNRESOLVED';

export function escalationReply(
  reason: AutoEscalationReason,
  ticketNumber: number,
  alreadyOpen: boolean,
): string {
  const ref = `#${ticketNumber}`;

  if (alreadyOpen) {
    return `Your conversation is already with our support team (request ${ref}), and I've added this message to it. A member of the team will reply to you there. You can follow it under My requests.`;
  }

  const handover = `I've passed your conversation to our support team (request ${ref}). A member of the team will reply to you there. You can follow it under My requests.`;

  switch (reason) {
    case 'SECURITY':
      return `This could be a security issue, so I haven't tried to answer it myself. ${handover} If you think someone else can get into your account, change your password in Settings now.`;
    case 'SAFETY':
      return `I'm sorry to hear that. A safety issue needs a person, so ${handover.charAt(0).toLowerCase()}${handover.slice(1)} If anyone is hurt or in danger, contact your local emergency services first.`;
    case 'PAYMENT_DISPUTE':
    case 'LEGAL':
      return `This needs a member of our team rather than an automated answer. ${handover}`;
    default:
      return `Of course. ${handover}`;
  }
}

export const NO_RELEVANT_EVIDENCE_ANSWER =
  "I couldn't find enough relevant information in the available knowledge base to answer that. Could you rephrase your question or add more detail? If you still need help, please contact support.";
