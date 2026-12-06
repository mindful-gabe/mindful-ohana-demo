// v1.14.40 (P0, SOP rule 8): "The Purchase button stays hidden unless purchasing is on, and then appears only in Coach Mode."
// Purchasing on = the server says so in Office status (MIMA_PURCHASES; LIVE off until Gabe turns it on). Not loaded = off.
import { computed } from '@preact/signals';
import { officeStatus } from './office';
import { coachModeOn } from './rosterMode';

/** Purchasing is on for this site. */
export const purchasingOn = computed(() => officeStatus.value?.purchases === true);
/** Purchase may show on a screen that is not itself Coach-only (student details): Coach Mode must be on too. */
export const purchaseButtonOn = computed(() => purchasingOn.value && coachModeOn.value);
