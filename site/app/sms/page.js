import Link from 'next/link';
import { ADDRESS, BUSINESS, BUSINESS_PHONE, CONTACT_EMAIL, LEGAL_NAME } from '@/lib/site';
import { SMS_CALL_SCRIPT, SMS_CONFIRM_ASK, SMS_DISCLOSURE, SMS_HELP_REPLY, SMS_LABEL, SMS_PROGRAM, SMS_STOP_REPLY, SMS_WELCOME } from '@/lib/smsWords';

// The public page carrier reviewers read for our 10DLC campaign (Telnyx rejection 806, 2026-12-24):
// every way a person agrees to texts, word for word, with the disclosures they ask for. The words
// come from lib/smsWords.js, the same ones the order form shows.
export const metadata = {
  title: 'Text messages (SMS program) · Wright AI Solutions',
  description: `How ${BUSINESS} asks for permission to text, what we send, and how to stop.`,
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function Sms() {
  return (
    <main id="main" tabIndex={-1} className="wrap page legal">
      <div className="kicker">Text messages</div>
      <h1 className="page-title">{SMS_PROGRAM}: how you opt in, what we send, how to stop.</h1>
      <p className="muted">Effective December 24, 2026</p>

      <h3>Who texts you</h3>
      <p>
        {LEGAL_NAME} (&ldquo;{BUSINESS}&rdquo;), {ADDRESS}, makes ad flyers for local businesses on this website, wrightaisolutions.org. Our texts come from {BUSINESS_PHONE} and
        name {BUSINESS}.
      </p>

      <h3>What we text</h3>
      <ul>
        <li>
          <strong>Customer care:</strong> flyer examples you asked for, and answers to your questions.
        </li>
        <li>
          <strong>Account notifications:</strong> order and payment updates, and your finished flyer.
        </li>
        <li>
          <strong>Marketing:</strong> occasional promotional offers for our flyer service.
        </li>
      </ul>
      <p>
        <strong>Message frequency varies</strong> with the conversation, usually a few messages per order or request. <strong>Message and data rates may apply.</strong>
      </p>

      <h3>How you opt in</h3>
      <p>
        We only text a number whose owner agreed to it, in one of the two ways below. Consent is for text messages only, and it is never a condition of buying anything. We do not
        buy, rent or borrow lists of phone numbers.
      </p>

      <h4>1. On our order form</h4>
      <p>
        On <Link href="/order">wrightaisolutions.org/order</Link>, in step 4 (&ldquo;Where to send it&rdquo;) under the Mobile number field, there is a separate checkbox. It is
        unticked, optional, and apart from the agreement to our terms. It reads:
      </p>
      <blockquote className="sms-quote">
        <strong>&#9744; {SMS_LABEL}</strong>
        <br />
        {SMS_DISCLOSURE} See our <Link href="/terms">Terms</Link>, <Link href="/privacy">Privacy policy</Link> and how our texts work.
      </blockquote>
      <p>
        <a href="/sms/order-form-opt-in.png">See a picture of the box on the form.</a> We text an order&apos;s mobile number only when that box was ticked. The tick, its time and
        the words agreed to are saved with the order. The first text is:
      </p>
      <blockquote className="sms-quote">{SMS_WELCOME}</blockquote>

      <h4>2. On a phone call with us, confirmed by text (double opt-in)</h4>
      <p>When we talk with a business owner on the phone, at the number in their own public business ad or when they call us, our representative asks, word for word:</p>
      <blockquote className="sms-quote">&ldquo;{SMS_CALL_SCRIPT}&rdquo;</blockquote>
      <p>If the owner says yes, we record the yes, the date and who asked, and send this one confirmation text:</p>
      <blockquote className="sms-quote">{SMS_CONFIRM_ASK}</blockquote>
      <p>
        Only after they reply <strong>YES</strong> do we send anything else, starting with:
      </p>
      <blockquote className="sms-quote">{SMS_WELCOME}</blockquote>
      <p>
        If they do not reply YES, they get no more texts. Before any call, the number is checked against the National Do Not Call Registry and our own do-not-contact list; numbers
        on either list are not called or texted.
      </p>

      <h3>How to stop: reply STOP</h3>
      <p>
        Reply <strong>STOP</strong> (or UNSUBSCRIBE, CANCEL, END, QUIT; in Spanish ALTO, PARAR, BAJA, CANCELAR) to any text and we stop texting you at once. We send one
        confirmation:
      </p>
      <blockquote className="sms-quote">{SMS_STOP_REPLY}</blockquote>

      <h3>How to get help: reply HELP</h3>
      <p>
        Reply <strong>HELP</strong> (or INFO, AYUDA), email {mail} or call {BUSINESS_PHONE}. The reply to HELP is:
      </p>
      <blockquote className="sms-quote">{SMS_HELP_REPLY}</blockquote>

      <h3>Your privacy</h3>
      <p>
        We will not share mobile information with third parties or affiliates for promotional or marketing purposes. Text messaging originator opt-in data and consent will not be
        shared with any third parties. Read our full <Link href="/privacy">Privacy policy</Link> and <Link href="/terms">Terms of service</Link>.
      </p>
      <p className="muted">Carriers are not liable for delayed or undelivered messages.</p>
    </main>
  );
}
