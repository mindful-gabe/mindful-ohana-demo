// v1.14.64 / v1.14.67: MiMA's Action Items table has
// different field IDs in each base, so, like mima.promotionFields.mjs, they live here per base instead of in the one-schema map
// (server/airtableSchema.mjs). Select choices are matched by NAME, never by choice ID (they differ between bases).

/** The fields the LIST reads: summary only (no long text, no phones). */
export const LIST_FIELD_KEYS = Object.freeze(['title', 'shortTitle', 'student', 'category', 'priority', 'neededBy', 'status', 'whenDue', 'source',
  'draftedBy', 'created', 'closedAt', 'submitResponse', 'proposedRecipient', 'sendSms', 'shouldAct']);
/** The DETAIL adds these (one item, coach session, redacted + capped). Never any phone field, never an OLD field. */
export const DETAIL_FIELD_KEYS = Object.freeze([...LIST_FIELD_KEYS, 'studentType', 'guardian1', 'guardian2', 'guardian1Log', 'guardian2Log', 'aiLog',
  'addResponse', 'proposedSms', 'sentAt', 'proposedActions', 'actionReport', 'quoMessageId']);

/** Both bases: Open, Waiting on parent, and Closed in the last 24 hours (field names: Airtable formulas need names). */
const LIST_FORMULA = `OR(NOT({Status}&"" = "Closed"), IS_AFTER({Closed at}, DATEADD(NOW(), -1, 'days')))`;

/**
 * LIVE base appDemohSDeqkOvhL. Writable ONLY through writesAllowedFor: MIMA_ACTION_ITEMS_WRITES exactly "1" on the LIVE profile and
 * base. Off by default; Redraft writes stay TEST only; Send also needs the allowlist.
 */
export const ACTION_ITEMS_LIVE = Object.freeze({
  baseId: 'appDemohSDeqkOvhL',
  table: 'tblDemoBMbXPuyXAZ',
  fields: Object.freeze({
    title: 'fldDemotEFZXobiwJ', // Title (formula: never written)
    shortTitle: 'fldDemotgXZctBIGh',
    student: 'fldDemoVFdQLgQgBI', // link to Students
    studentType: 'fldDemoueFoXekHLf', // lookup
    guardian1: 'fldDemoRrLkTjACuU', // lookup (name)
    guardian2: 'fldDemojksOFPKQRB',
    guardian1Log: 'fldDemoWUaAuPcUfB', // lookup (communication log)
    guardian2Log: 'fldDemoTsnnEIcVVt',
    aiLog: 'fldDemoIAUnqmmgkN', // AI chat log (the bot's; never written by the app)
    addResponse: 'fldDemoNDpjHTInct',
    submitResponse: 'fldDemoxNejwiiQUQ', // checkbox
    proposedSms: 'fldDemoHzBBjJFEgF', // Proposed SMS message (never written by the app)
    proposedRecipient: 'fldDemoBUTUOmXMPz', // Guardian 1 / Guardian 2 / Both
    sendSms: 'fldDemosLmimjQfvm', // Send SMS message?: Yes, send now / (Sending or failed) / Sent
    sentAt: 'fldDemobPqhGBpzBC',
    proposedActions: 'fldDemodUqjgFjNlh',
    shouldAct: 'fldDemoZNRwonsZAm', // Should bots act?
    actionReport: 'fldDemozBZfmquoWP',
    category: 'fldDemopvIzkrQINb',
    priority: 'fldDemoHdhRcaihsj',
    neededBy: 'fldDemonFDgnPeiCc',
    status: 'fldDemoghMXLgrMUh', // Open / Waiting on parent / Closed
    closedAt: 'fldDemoXVgWiqIGKB',
    whenDue: 'fldDemoubEeIrdjtQ', // formula: Due today/overdue / Upcoming / Wrapped up (closed in last day)
    quoMessageId: 'fldDemoTBdRTZdfmV',
    draftedBy: 'fldDemomztEzQjAfD',
    source: 'fldDemoWZIkjhCyyU',
    created: 'fldDemoahVVGdFnyz',
  }),
  listFormula: LIST_FORMULA,
  closedValue: 'Closed',
  writable: true,
});

/**
 * TEST base appDemoQQnVtsJJwI: "Action Items v2 (LIVE schema)", the same fields as LIVE with
 * TEST field IDs. The old TEST table (tblDemoDSHMAXjqmS) is never read. The ONLY table the app may write (behind the flag).
 */
export const ACTION_ITEMS_TEST = Object.freeze({
  baseId: 'appDemoQQnVtsJJwI',
  table: 'tblDemotgRVEbhXac',
  fields: Object.freeze({
    title: 'fldDemoKRVQgUGFRo',
    shortTitle: 'fldDemovsqaiVobsA',
    student: 'fldDemoYYslGhUmmP', // links to TEST Students
    studentType: 'fldDemopNsIcLXpmz',
    guardian1: 'fldDemoUQEjqlOenw',
    guardian2: 'fldDemoXExGUalwgb',
    guardian1Log: 'fldDemousEcCWJtCm',
    guardian2Log: 'fldDemouwKnTiVVOW',
    aiLog: 'fldDemorGvYcuSSDb',
    addResponse: 'fldDemoeflqXJGUsg',
    submitResponse: 'fldDemozutxTjrmLh',
    proposedSms: 'fldDemowVtsMhcsdy',
    proposedRecipient: 'fldDemonNBTejSrrC',
    sendSms: 'fldDemoMqrJvBvkMH',
    sentAt: 'fldDemooNmVJijyFn',
    proposedActions: 'fldDemoQuhfyRlQGt',
    shouldAct: 'fldDemoyGcpyGKgku',
    actionReport: 'fldDemopMTRZgwTty',
    category: 'fldDemoQTuXNPlMaz',
    priority: 'fldDemooqiYYIzTlG',
    neededBy: 'fldDemobONhSztcnY',
    status: 'fldDemouVgeRiPXVC',
    closedAt: 'fldDemoSycaHKDghZ',
    whenDue: 'fldDemolVkUTsMRBS',
    quoMessageId: 'fldDemosyOjrzFHmV',
    draftedBy: 'fldDemokuMrmlOocK',
    source: 'fldDemoAuMIoEBTFM',
    created: 'fldDemoyugvUBbYsE',
  }),
  listFormula: LIST_FORMULA,
  closedValue: 'Closed',
  writable: true,
});
