import { describe, expect, it } from 'vitest';

import {
  FOLLOW_UP_LOOKBACK,
  MAX_ORDER_NUMBERS,
  extractOrderNumbers,
  isEmptyPlan,
  planInvestigation,
} from '../src/investigation/planner.js';

describe('extractOrderNumbers', () => {
  it.each([
    ['Where is ORD-10234?', ['ORD-10234']],
    ['where is ord 10234', ['ORD-10234']],
    ['Status of order #10234 please', ['ORD-10234']],
    ['order number 10234 has not arrived', ['ORD-10234']],
    ['order no. 10234', ['ORD-10234']],
    ['What about #552310?', ['ORD-552310']],
    ['ORD-1 and ORD-12', []], // too short to be an order number
    ['I ordered 10000 sheets of paper', []],
    ['My order from 12 days ago', []],
    ['ORD-10234 and ord-10234 again', ['ORD-10234']],
  ])('%s', (question, expected) => {
    expect(extractOrderNumbers(question)).toEqual(expected);
  });

  it(`reads at most ${MAX_ORDER_NUMBERS} order numbers`, () => {
    expect(extractOrderNumbers('#1111 #2222 #3333 #4444 #5555')).toEqual([
      'ORD-1111',
      'ORD-2222',
      'ORD-3333',
    ]);
  });
});

describe('planInvestigation', () => {
  it.each([
    'Where is my order?',
    'Has my package shipped yet?',
    'My delivery has not arrived',
    "It hasn't arrived",
    'Can you track it for me?',
    'I bought headphones last week, can I return them?',
    'What is the status of my refund?',
    'Has my refund been approved?',
    'I still have not received my money',
    'Was the refund for my headphones processed?',
    'What is the refund status for me?',
  ])('reads recent orders for a personal order/refund question: %s', (question) => {
    expect(planInvestigation(question)).toEqual({
      orderNumbers: [],
      recentOrders: true,
      account: false,
      serviceStatus: false,
    });
  });

  it('looks up a named order directly instead of listing recent orders', () => {
    expect(planInvestigation('Has my order ORD-10234 shipped?')).toEqual({
      orderNumbers: ['ORD-10234'],
      recentOrders: false,
      account: false,
      serviceStatus: false,
    });
  });

  it('reads the account summary for account questions', () => {
    expect(planInvestigation('What email is on my account?').account).toBe(true);
    expect(planInvestigation('When did I sign up?').account).toBe(true);
  });

  it.each([
    'What is your refund policy?',
    'How long does an approved refund take?',
    'When is a refund approved?',
    'Can I get a refund 10 days after purchase?',
    'Do you ship internationally?',
    'What do I need to request a refund?',
  ])('does not read account data for a general policy question: %s', (question) => {
    expect(isEmptyPlan(planInvestigation(question))).toBe(true);
  });
});

describe('planInvestigation service status', () => {
  it.each([
    'The checkout page keeps giving me an error',
    'I get error code 502 when paying',
    'The app is not working',
    "The website won't load",
    "I can't log in",
    'I am unable to check out',
    'Is the site down?',
    'Payment keeps failing',
    'The app crashed twice today',
    'My payment was declined at checkout and checkout seems broken',
  ])('checks known service problems when the customer reports one: %s', (question) => {
    expect(planInvestigation(question).serviceStatus).toBe(true);
  });

  it.each([
    'What is your refund policy?',
    'Can I cancel my order?',
    'How long does shipping take?',
    'Where is my order?',
    'Do you accept PayPal?',
  ])('does not check service status for an ordinary question: %s', (question) => {
    expect(planInvestigation(question).serviceStatus).toBe(false);
  });

  it('a status-only plan is not empty', () => {
    expect(isEmptyPlan(planInvestigation('The site is down'))).toBe(false);
  });
});

describe('planInvestigation follow-ups', () => {
  it('carries the order named in the previous question into "has it shipped?"', () => {
    expect(planInvestigation('Has it shipped yet?', ['Where is ORD-10234?'])).toEqual({
      orderNumbers: ['ORD-10234'],
      recentOrders: false,
      account: false,
      serviceStatus: false,
    });
  });

  it('prefers the most recent earlier question that named an order', () => {
    const earlier = ['Where is ORD-11111?', 'And ORD-22222?', 'How do refunds work?'];
    expect(planInvestigation('Can I return that one?', earlier).orderNumbers).toEqual([
      'ORD-22222',
    ]);
  });

  it(`looks back at most ${FOLLOW_UP_LOOKBACK} questions`, () => {
    const earlier = ['Where is ORD-11111?', 'How do refunds work?', 'What about shipping?'];
    expect(planInvestigation('Has it shipped?', earlier).orderNumbers).toEqual([]);
  });

  it('an order named in the current question wins over earlier ones', () => {
    expect(
      planInvestigation('Has ORD-33333 shipped?', ['Where is ORD-10234?']).orderNumbers,
    ).toEqual(['ORD-33333']);
  });

  it('does not carry an order into a question with no reference to it', () => {
    expect(
      isEmptyPlan(planInvestigation('What is your refund policy?', ['Where is ORD-10234?'])),
    ).toBe(true);
  });

  it('without history, behaves exactly as before', () => {
    expect(planInvestigation('Has it shipped yet?')).toEqual(
      planInvestigation('Has it shipped yet?', []),
    );
  });
});
