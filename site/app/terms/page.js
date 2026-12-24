import Link from 'next/link';
import { ADDRESS, BUSINESS_PHONE, CONTACT_EMAIL, LEGAL_NAME, TAX_WORDS, TIERS, TURNAROUND, money } from '@/lib/site';
import { SMS_PROGRAM } from '@/lib/smsWords';

export const metadata = { title: 'Terms of service · Wright AI Solutions' };

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function Terms() {
  return (
    <main id="main" tabIndex={-1} className="wrap page legal">
      <div className="kicker">Terms of service</div>
      <h1 className="page-title">The agreement between you and us.</h1>
      <p className="muted">Effective December 24, 2026</p>

      <h3>1. Who this is between</h3>
      <p>
        These terms are an agreement between you and {LEGAL_NAME} (&ldquo;we&rdquo;), {ADDRESS}
        {BUSINESS_PHONE ? `, ${BUSINESS_PHONE}` : ''}. When you order, you sign an order agreement by typing your full name; it states what you are buying, the price and these
        terms, and we email you a copy. By signing it you agree to these terms and to our <Link href="/privacy">Privacy policy</Link>. You must be at least 18 and ordering for a
        business you own or are allowed to act for.
      </p>

      <h3>2. What you get</h3>
      <p>We make ad flyers for posting on Facebook and Instagram. Each order is for one of these packages, as one flyer or a 3-pack:</p>
      <ul>
        {TIERS.map((t) => (
          <li key={t.id}>
            <strong>{t.name}:</strong> {t.blurb} {money(t.single)}, or {money(t.pack)} for three.
          </li>
        ))}
      </ul>
      <p>
        A flyer is a phone-shaped (9:16) picture, or a short looping video for Animated, with a caption. We start making it when your payment arrives and deliver it by email{' '}
        {TURNAROUND}. If we need something from you first, such as a photo, we email you to ask, and the flyer is made once we have it. Running or boosting the ad is not part of
        the service. We may change or stop offering the service, but we will finish or refund any order you have already paid for.
      </p>

      <h3>3. Price and payment</h3>
      <p>
        The price is the one shown when you order, in US dollars. If you have a promo code, enter it on the order form and the lower price is shown before you pay. It is a one-time
        charge. There is no subscription and nothing renews. Payment is taken by Stripe. Prices are before tax: {TAX_WORDS} is added on top at checkout and shown before you pay.
      </p>

      <h3>4. Refunds</h3>
      <p>
        You can cancel for a full refund at any time before your flyer is delivered: email {mail} with your order number.{' '}
        <strong>Once your flyer has been delivered, the sale is final and there are no refunds.</strong> This does not take away any right the law gives you that cannot be waived.
      </p>

      <h3>5. What you send us</h3>
      <p>
        You keep ownership of the ad, photos, prices and other material you send. You confirm that you have the right to use it and to let us use it, and you allow us to use it to
        make your flyer. Do not send anything unlawful, misleading, or that belongs to someone else. We may decline an order for any reason, and if we do, we refund it in full.
      </p>

      <h3>6. The finished flyer</h3>
      <ul>
        <li>When you have paid, the flyer is yours to post and boost for your business, and we give you whatever rights we hold in it.</li>
        <li>Flyers and captions are made with AI tools. The law may not give copyright protection to AI-made work, so we cannot promise that nobody else can copy it.</li>
        <li>
          If your flyer uses a stock photo, that photo stays under its own free licence: you may use it as part of the flyer, but not sell the photo on its own or suggest that
          anyone shown in it endorses your business.
        </li>
        <li>
          AI output can contain mistakes. Check the flyer and caption before you post, especially your phone number, prices, deal and dates. You are responsible for what your ad
          says and for following Facebook&apos;s and Instagram&apos;s advertising rules and the laws that apply to your business.
        </li>
      </ul>

      <h3>7. No promise of results</h3>
      <p>We build flyers to get attention and calls, but we do not promise any number of calls, customers or sales.</p>

      <h3>8. Text messages ({SMS_PROGRAM})</h3>
      <p>
        <strong>Program:</strong> {SMS_PROGRAM}, run by {LEGAL_NAME}. If you opt in, we text you flyer examples you asked for, answers to your questions, order and payment updates,
        your finished flyer and occasional promotional offers for our flyer service. Some texts are written by an AI assistant.
      </p>
      <p>
        <strong>How you opt in:</strong> by ticking the separate, optional text-message box on our <Link href="/order">order form</Link>, or by saying yes on a phone call with us
        and then replying YES to our one confirmation text. Consent is not a condition of purchase. The exact words are on our <Link href="/sms">Text messages page</Link>.
      </p>
      <p>
        <strong>Message frequency varies</strong> with the conversation. <strong>Message and data rates may apply.</strong> Carriers are not liable for delayed or undelivered
        messages.
      </p>
      <p>
        <strong>To stop:</strong> reply STOP to any text. We confirm once and send nothing more. <strong>For help:</strong> reply HELP, email {mail}
        {BUSINESS_PHONE ? ` or call ${BUSINESS_PHONE}` : ''}.
      </p>
      <p>
        We will not share mobile information with third parties or affiliates for promotional or marketing purposes; see our <Link href="/privacy">Privacy policy</Link>. Never send
        a card number by text: payment is only ever taken on our Stripe pay page.
      </p>

      <h3>9. Our website and examples</h3>
      <p>
        The website, its text and its example flyers belong to us. The examples show a made-up business. Please do not copy them or use automated tools to collect content from the
        site.
      </p>

      <h3>10. Disclaimer and limit of liability</h3>
      <p>
        <strong>
          THE SERVICE AND THE FLYERS ARE PROVIDED &ldquo;AS IS&rdquo;, WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY AND FITNESS FOR A
          PARTICULAR PURPOSE. TO THE FULLEST EXTENT THE LAW ALLOWS, OUR TOTAL LIABILITY FOR ANYTHING CONNECTED WITH AN ORDER IS LIMITED TO THE AMOUNT YOU PAID FOR THAT ORDER, AND
          WE ARE NOT LIABLE FOR LOST PROFITS OR INDIRECT OR CONSEQUENTIAL LOSSES.
        </strong>
      </p>
      <p>If someone makes a claim against us because of material you sent us or because of how you used a flyer, you agree to cover our reasonable costs of dealing with it.</p>

      <h3>11. Law and disputes</h3>
      <p>
        Arizona law governs these terms. Any dispute will be heard in the state or federal courts located in Maricopa County, Arizona, unless it qualifies for small claims court.
      </p>

      <h3>12. Changes to these terms</h3>
      <p>We may update these terms by posting a new version here with a new effective date. The version in force when you placed your order applies to that order.</p>

      <h3>13. Contact</h3>
      <p>
        {LEGAL_NAME}, {ADDRESS}. Email {mail}.
      </p>
    </main>
  );
}
