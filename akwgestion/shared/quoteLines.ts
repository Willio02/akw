export type QuoteLineInput = {
  subject: string;
  quantity: number;
  unit?: string;
  articleId?: string;
  buyPrice: number;
  fees: number;
  sellPrice: number;
};

// A bounded request, not a limit on the total number of articles in a quote.
export const MAX_QUOTE_LINES_PER_ADD = 100;
