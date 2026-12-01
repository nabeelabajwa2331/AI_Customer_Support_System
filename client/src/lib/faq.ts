// Shared by the landing page FAQ and site search.
export interface FaqEntry {
  q: string;
  a: string;
}

export const FAQ: FaqEntry[] = [
  {
    q: 'What happens when the documents don’t answer a question?',
    a: 'The assistant is instructed to say the policy does not cover it instead of guessing, and offers to hand the conversation to a person. It is told never to fill gaps with typical store policies.',
  },
  {
    q: 'When does a person take over?',
    a: 'Whenever the customer asks for one, or when the assistant could not help. Security problems, safety issues, payment disputes and legal complaints go straight to your team without an AI answer. Agents get the full conversation and the customer’s order records in a ticket, and reply from there.',
  },
  {
    q: 'Can the assistant look up orders or process refunds?',
    a: 'It can read the signed-in customer’s own orders and refunds — status, dates, tracking and refund decisions — and check them against your policies. It can never see another customer’s records, and it cannot change anything: it does not issue refunds or cancel orders.',
  },
  {
    q: 'Can customers use it on WhatsApp?',
    a: 'Yes, once the site is connected to WhatsApp. Customers link their number from Settings → WhatsApp and then get the same answers and hand-over there. Unlinked numbers only get general policy answers. Reply STOP at any time to disconnect.',
  },
  {
    q: 'How do I contact a person?',
    a: 'Signed-in customers can press “Talk to a person” in the assistant, or follow their requests under My requests. See the Contact page for details.',
  },
  {
    q: 'Which file types can I upload?',
    a: 'PDF, DOCX, TXT and Markdown, up to 10 MB each. Uploading the same file twice is detected and rejected. A document can be replaced with a new version.',
  },
  {
    q: 'Does it cost anything?',
    a: 'No. Creating an account and using the assistant is free, and there are no paid plans or hidden fees. See the Refund Policy.',
  },
  {
    q: 'How do I delete my account?',
    a: 'Open Settings → Security → Delete account. Your account, sessions and order records are removed straight away.',
  },
  {
    q: 'Where does the AI run?',
    a: 'On this site, Groq (Llama 3.1) writes the answers and Google Gemini powers document search, so questions and the relevant document passages are sent to those services — see the Privacy Policy. The same app can instead run on your own server with open models served by Ollama.',
  },
];
