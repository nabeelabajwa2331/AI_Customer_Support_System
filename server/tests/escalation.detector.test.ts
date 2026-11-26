import { describe, expect, it } from 'vitest';

import { detectEscalation } from '../src/escalation/detector.js';

describe('detectEscalation', () => {
  it.each([
    // Security
    ['I think my account was hacked', 'SECURITY', 'URGENT'],
    ['Someone else logged into my account', 'SECURITY', 'URGENT'],
    ['someone is using my account', 'SECURITY', 'URGENT'],
    ['There is an unauthorized charge on my card', 'SECURITY', 'URGENT'],
    ["I didn't make this purchase", 'SECURITY', 'URGENT'],
    ['I never placed that order', 'SECURITY', 'URGENT'],
    ['My card was stolen and used here', 'SECURITY', 'URGENT'],
    ['I got a phishing email pretending to be you', 'SECURITY', 'URGENT'],
    ['I see suspicious activity on my account', 'SECURITY', 'URGENT'],
    // Safety
    ['The charger caught fire last night', 'SAFETY', 'URGENT'],
    ['My son was injured by the scooter', 'SAFETY', 'URGENT'],
    ['The headphones gave me an electric shock', 'SAFETY', 'URGENT'],
    ['I had an allergic reaction to the cream', 'SAFETY', 'URGENT'],
    // Disputes
    ['You charged me twice for the same order', 'PAYMENT_DISPUTE', 'HIGH'],
    ['I was double-charged', 'PAYMENT_DISPUTE', 'HIGH'],
    ["I'm going to file a dispute with my bank", 'PAYMENT_DISPUTE', 'HIGH'],
    ['I will do a chargeback', 'PAYMENT_DISPUTE', 'HIGH'],
    // Legal
    ['My lawyer will contact you', 'LEGAL', 'HIGH'],
    ['I am going to sue you', 'LEGAL', 'HIGH'],
    ["I'll report you to the consumer protection agency", 'LEGAL', 'HIGH'],
    // Explicit request
    ['Can I talk to a human?', 'CUSTOMER_REQUEST', 'NORMAL'],
    ['I want to speak to a real person', 'CUSTOMER_REQUEST', 'NORMAL'],
    ['let me chat with an agent', 'CUSTOMER_REQUEST', 'NORMAL'],
    ['Please connect me to support', 'CUSTOMER_REQUEST', 'NORMAL'],
    ['Escalate this please', 'CUSTOMER_REQUEST', 'NORMAL'],
  ])('%s -> %s', (question, reason, priority) => {
    expect(detectEscalation(question)).toEqual({ reason, priority });
  });

  it('prefers the most serious reason when several match', () => {
    expect(detectEscalation('I was hacked, let me talk to a human')?.reason).toBe('SECURITY');
    expect(detectEscalation('It caught fire and I want to sue you')?.reason).toBe('SAFETY');
  });

  it.each([
    'What is your refund policy?',
    'Where is my order?',
    'How do I change my password?',
    'Is my payment information secure?',
    'Can I return a fire pit?',
    'Do you have a security policy?',
    'How long does an approved refund take?',
    'Can I get a refund 10 days after purchase?',
    'What happens if I dispute nothing and wait?',
    'Who is the person in charge of shipping policy?',
  ])('does not escalate an ordinary question: %s', (question) => {
    expect(detectEscalation(question)).toBeNull();
  });
});
