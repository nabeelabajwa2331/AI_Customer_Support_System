export interface ChatTurn {
  question: string;
  answer: string | null;
}

// Small models lose focus with more.
export const MAX_HISTORY_TURNS = 4;
