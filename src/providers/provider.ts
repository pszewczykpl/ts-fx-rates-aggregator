import { RateQuote } from "../types";

export interface RateProvider {
  readonly name: string;
  supportsPair(base: string, quote: string): boolean;
  fetchRate(base: string, quote: string): Promise<RateQuote>;
}
