// Rank_Promotion_Events.static_is_promotion_due_before (S9) has a different field ID in each MiMA base.
import { PROFILES } from '../config.mjs';

export const UNDO_DUE_BEFORE_FIELD = 'fldDemoLPJhGdANEh';
export const UNDO_DUE_BEFORE_FIELDS_BY_BASE = Object.freeze({
  [PROFILES.production.baseId]: UNDO_DUE_BEFORE_FIELD,
  [PROFILES.test.baseId]: 'fldDemoAomdxtxKsG',
});
