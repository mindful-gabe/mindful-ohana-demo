export interface AdminRateCard {
  id: string;
  name: string;
  program: string;
  classesPerWeek: number | null;
  monthlyRate: number | null;
  legacyRate: number | null;
  status: string;
}

export interface AdminRateCardResult {
  plans: AdminRateCard[];
  siblingDiscountPercent: number;
}
