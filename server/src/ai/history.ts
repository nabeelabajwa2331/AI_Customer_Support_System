/** An earlier question and answer in the same conversation. */
export interface ChatTurn {
  question: string;
  answer: string | null;
}

/** Most earlier turns given to the model; small models lose focus with more. */
export const MAX_HISTORY_TURNS = 4;
