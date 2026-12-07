// Runs the app's fixed texting rules (web/lib/safety.js) on one message and prints the verdict.
// The local test page (python -m leadfinder.botlab) calls this, so a test conversation is judged
// by the very same rules as a real one. Reads JSON on stdin, prints JSON:
//   in:  { "body": "what the lead texted", "draft": "what the bot wants to send", "leadTexts": ["..."] }
//   out: { stop, carrierKeyword, resubscribe, noFollowUp, escalate: [], stopNeedsPerson: [], flags: [], badLinks: [] }
import {
  asksNoFollowUp, describeFlags, disallowedLinks, escalationReasons, isCarrierOptOutKeyword, isResubscribeKeyword,
  liabilityFlags, stopNeedsPersonReasons, stopRequestReason, CRISIS_REASON,
} from '../lib/safety.js';

let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const { body = null, draft = null, leadTexts = [] } = JSON.parse(raw || '{}');

const out = {};
if (body !== null) {
  Object.assign(out, {
    stop: stopRequestReason(body) || null,
    carrierKeyword: isCarrierOptOutKeyword(body),
    resubscribe: isResubscribeKeyword(body),
    noFollowUp: asksNoFollowUp(body),
    escalate: escalationReasons(body),
    stopNeedsPerson: stopNeedsPersonReasons(body),
    crisis: stopNeedsPersonReasons(body).includes(CRISIS_REASON),
  });
}
if (draft !== null) {
  const flags = liabilityFlags(draft, { leadTexts });
  Object.assign(out, { badLinks: disallowedLinks(draft), flags, flagsText: flags.length ? describeFlags(flags) : '' });
}
process.stdout.write(JSON.stringify(out));
