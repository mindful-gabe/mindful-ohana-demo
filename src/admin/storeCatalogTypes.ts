import type { SquareCheck } from './types';

export type StoreCategory = 'Classes' | 'Rentals' | 'Uniforms & gear';

export interface StoreProduct {
  key: string;
  name: string;
  category: StoreCategory;
  priceCents: number | null;
  priceSource: 'square' | 'studio' | null;
  pending: boolean;
  stock: SquareCheck | null;
}
