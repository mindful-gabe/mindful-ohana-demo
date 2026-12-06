// Builds the ONE paste-ready Airtable automation script airtable/automations/actionItemsSendSms.js from
// airtable/automations/actionItemsSendSmsCore.mjs. Airtable scripts can't import, so the
// core is copied in whole with `export ` removed, then the step runs it. Run: node scripts/build-airtable-send-sms.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'airtable', 'automations');
export const SEND_SMS_HEAD = `// GENERATED from airtable/automations/actionItemsSendSmsCore.mjs by scripts/build-airtable-send-sms.mjs. Do not edit here.
// Action Items: Send SMS per item -> Quo (NEW, OFF until Gabe approves). Paste this WHOLE file, unchanged, into the automation's one
// "Run a script" step, in the TEST base and (later, Gabe's words) the LIVE base: the site comes from the base id, not from an edit.
// Trigger (ONE automation, "When a record matches conditions", two condition groups joined by OR):
//   (a) Send SMS message? = Send Now AND Proposed SMS not empty AND Proposed recipient not empty AND Quo message ID empty AND Sent at empty
//       AND SMS send log does not contain "claimed " (an item any run has claimed is retried only through (b))
//   (b) Send SMS message? = Retry - I checked Quo, not sent AND Proposed SMS not empty AND Proposed recipient not empty AND Sent at empty
//   The script's first write moves Send to "...Sending (or stalled / failed)", so the record leaves both groups at once.
// Input variable: recordId (the trigger record's id). Secrets: QUO_KEY, QUO_FROM (the studio line's PN id), SMS_ALLOWLIST
// (comma-separated numbers; the word OPEN only on LIVE, and only after Gabe says go; TEST refuses OPEN).
// Send options that must exist (else it stops, unchanged): "...Sending (or stalled / failed)", "Sent", "Error - No Number",
// "Error - Bad Number", "Blocked - not on test list", "Error - Not sent (see log)", "Partly sent (see log)",
// "Retry - I checked Quo, not sent". Long-text field: "SMS send log".
// Retry: ONLY by setting Send = "Retry - I checked Quo, not sent" (never by clearing the Quo message ID). Guardians the log shows as
// sent are skipped, and right before each text the script asks Quo whether this text already went to that number (never twice).
// Limits (Airtable "Run a script"): 30 selectRecords queries and 50 fetches per run; the script stops before either.
`;
export function buildSendSms() {
  const core = readFileSync(join(dir, 'actionItemsSendSmsCore.mjs'), 'utf8').replace(/^export /gm, '');
  return `${SEND_SMS_HEAD}\n${core}\nconst result = await runSendSms({ base, input, fetchImpl: fetch, now: () => Date.now(), log: (m) => console.log(m) });\noutput.set('result', result.result);\n`;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(dir, 'actionItemsSendSms.js'), buildSendSms());
  console.log('built airtable/automations/actionItemsSendSms.js');
}
