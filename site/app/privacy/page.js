import Link from 'next/link';
import { ADDRESS, CONTACT_EMAIL, LEGAL_NAME } from '@/lib/site';

export const metadata = { title: 'Privacy policy · Wright AI Solutions' };

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function Privacy() {
  return (
    <main className="wrap page legal">
      <div className="kicker">Privacy policy</div>
      <h2>What we collect and what we do with it.</h2>
      <p className="muted">Effective December 7, 2026</p>

      <h3>Who we are</h3>
      <p>{LEGAL_NAME} (&ldquo;we&rdquo;) runs this website and makes ad flyers for local businesses. Our mailing address is {ADDRESS}. For anything in this policy, email {mail}.</p>

      <h3>What we collect</h3>
      <ul>
        <li><strong>When you order:</strong> your name, mobile number, email, business name, the area you serve, what you sell, your prices and deal, any notes, your Facebook page link, and the ad screenshots and photos you upload.</li>
        <li><strong>When you pay:</strong> you pay on Stripe&apos;s page. We never receive your card number. Stripe tells us whether the payment went through.</li>
        <li><strong>When we text or call:</strong> your phone number, the messages and pictures you send us, the messages we send you, notes from calls, and the record of your permission to be texted or your request to stop.</li>
        <li><strong>From public ads:</strong> to find businesses we may be able to help, we read ads that businesses run publicly on Facebook and Instagram. From those we keep the business name, the phone number shown in the ad, the city, the type of business, and the ad&apos;s text and picture.</li>
        <li><strong>Automatically:</strong> our hosting provider logs your IP address and browser type when you load a page. This site uses no advertising or analytics trackers. The only cookies are the ones that keep our own staff signed in.</li>
      </ul>

      <h3>Why we use it</h3>
      <ul>
        <li>To make and deliver the flyer you ordered, take payment and answer your questions.</li>
        <li>To contact businesses about our service. We send marketing texts only to a number that has agreed to them in writing.</li>
        <li>To keep records of orders, and of who has asked us not to contact them.</li>
        <li>To keep the site working and stop misuse.</li>
      </ul>

      <h3>Artificial intelligence</h3>
      <p>Your flyer and caption are written with the help of an AI model, and some of our text messages are written by an AI assistant. To do that, your order details, the pictures you send and the messages in your conversation are sent to our AI provider, Anthropic. We do not use your information to train AI models of our own.</p>

      <h3>Who receives it</h3>
      <p>We do not sell personal information, and we do not share it for targeted advertising. We pass it only to the companies that run parts of this service for us:</p>
      <ul>
        <li>Vercel (website hosting) and Neon (database)</li>
        <li>Stripe (payments)</li>
        <li>Resend (email delivery)</li>
        <li>Twilio (text messages)</li>
        <li>GitHub (runs the automated jobs that make flyers and prepare messages)</li>
        <li>Anthropic (AI writing, as described above)</li>
      </ul>
      <p>We may also disclose information if the law requires it, or to a buyer if the business is sold.</p>

      <h3>How long we keep it</h3>
      <p>We keep order records, messages and uploads for as long as we need them for the purposes above and for our business records. You can ask us to delete them sooner (see Your choices). We keep the list of numbers that asked us to stop contacting them, and the record of permission to text, for as long as we operate, so those choices keep being honored.</p>

      <h3>Your choices</h3>
      <ul>
        <li><strong>Stop texts:</strong> reply STOP to any text from us.</li>
        <li><strong>Stop calls, or remove your business from our list:</strong> tell us on the call or email {mail}.</li>
        <li><strong>See, correct or delete what we hold about you:</strong> email {mail} from the address or about the phone number concerned. We may ask a question to confirm it is you, and we answer within 30 days. We keep what the law requires us to keep, such as payment records and do-not-contact requests.</li>
      </ul>
      <p>We will not treat you differently for making any of these requests.</p>

      <h3>Where it is stored</h3>
      <p>Our service is run from the United States, and the companies listed above may process information in the United States.</p>

      <h3>Security</h3>
      <p>Access to orders and messages is limited to our staff and protected by sign-in. No system is perfectly secure, so we cannot promise that information will never be accessed without permission.</p>

      <h3>Children</h3>
      <p>This service is for businesses and adults aged 18 or over. We do not knowingly collect information from children.</p>

      <h3>Changes</h3>
      <p>If we change this policy we will post the new version here with a new effective date. If a change is significant, we will also tell customers with open orders by email.</p>

      <p className="muted">See also our <Link href="/terms">Terms of service</Link>.</p>
    </main>
  );
}
