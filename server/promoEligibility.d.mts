export declare const PROMO_ELIGIBILITY_RULE: Readonly<{ minPercent: number; days: number }>;
export declare const PROMO_ELIGIBILITY_MAX: number;
export declare function promoEligibilityEnabled(env?: Record<string, string | undefined>, profile?: string): boolean;
export declare function eligibilityOf(rate: { attended: number; possible: number; percent: number } | null): { percent: number | null; attended: number; possible: number; eligible: boolean; reason: 'no_classes' | 'below' | null } | null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export declare function addPromoEligibility(board: any, opts: { rows: (fragments: string[]) => Promise<{ records: unknown[]; complete: boolean }>; fields: unknown; today: string; log?: (x: string) => void }): Promise<any>;
