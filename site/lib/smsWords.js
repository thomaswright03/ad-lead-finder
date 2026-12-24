// The words a person agrees to when they opt in to texts, kept in one place so the order form, the
// public SMS page (/sms) and the 10DLC campaign registered at Telnyx say the same thing. Carriers
// compare them (rejection 806, 2026-12-24): change the campaign's message flow when these change.
import { BUSINESS } from './site.js';

export const SMS_PROGRAM = `${BUSINESS} Flyer Texts`;
/** The checkbox label on the order form: names the brand and what is sent, marketing included. */
export const SMS_LABEL = `Yes, ${BUSINESS} may text me flyer examples, order updates and promotional offers at this mobile number`;
/** The small print under the box. The Terms and Privacy links follow it. */
export const SMS_DISCLOSURE =
  'Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of purchase. We will not share mobile information with third parties for promotional or marketing purposes.';
/** What we say on a call before any text. */
export const SMS_CALL_SCRIPT = `Can ${BUSINESS} text you flyer examples, order updates and offers at this number? Message frequency varies, message and data rates may apply, you can reply STOP to opt out or HELP for help, and we won't share your mobile information with third parties for marketing. Our terms and privacy policy are at wrightaisolutions.org. We'll send one text to confirm: reply YES to it and you're in.`;
/** The one confirmation text after a yes on a call. Nothing else is sent until they answer YES. */
export const SMS_CONFIRM_ASK = `${BUSINESS}: Thanks for talking with us. Reply YES to get flyer examples, order updates and offers by text. Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;
/** The reply to YES (and the first text after the order form's box was ticked). */
export const SMS_WELCOME = `${BUSINESS}: You're in. We'll text flyer examples, order updates and offers. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`;
export const SMS_STOP_REPLY = `${BUSINESS}: You're unsubscribed and won't get more texts. Reply START to resubscribe.`;
export const SMS_HELP_REPLY = `${BUSINESS}: for help email thomas@wright-ai-solutions.com or call (801) 580-8630. Msg & data rates may apply. Reply STOP to opt out.`;
