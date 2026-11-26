import { describe, expect, it } from 'vitest';

import {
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
    });
  });

  it('looks up a named order directly instead of listing recent orders', () => {
    expect(planInvestigation('Has my order ORD-10234 shipped?')).toEqual({
      orderNumbers: ['ORD-10234'],
      recentOrders: false,
      account: false,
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
