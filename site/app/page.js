import Link from 'next/link';
import LazyVideo from './LazyVideo';
import { CONTACT_EMAIL, TIERS, TURNAROUND, USUAL_TIME, money } from '@/lib/site';

// What each example shows, under the example in its price card.
/** @type {Record<string, string>} */
const EXAMPLE_NOTE = {
  quality: 'Example: a hook about the problem, a real photo and a dated deal.',
  animated: 'Example: the same flyer, moving. The hook types out and the deal lands.',
};

const QUALITY = money(TIERS.find((t) => t.id === 'quality')?.single ?? 0);

export default function Home() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="wrap hero">
        <div>
          <div className="kicker">For local businesses running Facebook ads</div>
          <h1>
            Your ad is a phone number on a screenshot. <em>Nobody calls a screenshot.</em>
          </h1>
          <p className="lead">
            We remake your boosted Facebook and Instagram post into a flyer built to make people stop: your customer&apos;s problem, your price and one real deal, on a real photo.
          </p>
          <div className="cta">
            <Link href="/order?package=quality" className="btn">
              Fix my ad for {QUALITY}
            </Link>
            <Link href="#pricing" className="btn ghost">
              See pricing
            </Link>
          </div>
          <p className="note muted">We start the moment you pay and email it {TURNAROUND}. Static or animated. Caption and hashtags included.</p>
        </div>
        <figure className="hero-ex">
          <div className="phone-frame">
            <img
              src="/examples/quality.webp"
              width="720"
              height="1280"
              loading="eager"
              alt="Example flyer: 'That's not a pool. That's a pond.' with $75 off a green pool cleanup"
            />
          </div>
          <figcaption className="muted">Example for a made-up business</figcaption>
        </figure>
      </div>

      <section id="pricing" className="alt">
        <div className="wrap reveal">
          <div className="kicker">Examples and pricing</div>
          <h2>Pick your flyer.</h2>
          <p className="muted">One-time price. No subscription. Each example is for Dunkwell Pool Care, a made-up business we use for examples: the same deal at each level.</p>
          <div className="prices">
            {TIERS.map((t) => (
              <div key={t.id} className={'price' + (t.popular ? ' popular' : '')}>
                {t.popular && <span className="tag">Recommended</span>}
                <figure className="price-ex">
                  {t.id === 'animated' ? (
                    <LazyVideo src="/examples/animated.mp4" poster="/examples/quality.webp" label="Animated example: the hook types itself out, then the deal appears" />
                  ) : (
                    <img
                      src="/examples/quality.webp"
                      width="720"
                      height="1280"
                      loading="lazy"
                      alt="Quality example: real photo of a green pool with the hook 'That's not a pool. That's a pond.'"
                    />
                  )}
                  <figcaption className="muted">{EXAMPLE_NOTE[t.id]}</figcaption>
                </figure>
                <h3>{t.name} flyer</h3>
                <div className="amt">
                  <b>{money(t.single)}</b> <span className="muted small">+ tax</span>
                </div>
                <p>{t.blurb}</p>
                <ul>
                  {t.includes.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
                <div className="pack">
                  <div>
                    <strong>3-pack: {money(t.pack)}</strong>
                  </div>
                  <span>About {money(Math.round((t.pack / 3) * 100) / 100)} each. Three different versions to test.</span>
                </div>
                <div className="two">
                  <Link href={`/order?package=${t.id}`} className={'btn' + (t.popular ? '' : ' ghost')}>
                    Order 1
                  </Link>
                  <Link href={`/order?package=${t.id}-3`} className="btn ghost">
                    Order 3
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="how">
        <div className="wrap reveal">
          <div className="kicker">How it works</div>
          <h2>Three steps. No calls, no meetings.</h2>
          <div className="steps">
            <div className="step">
              <h3>Send us your current ad</h3>
              <p>Upload a screenshot of the post you&apos;re boosting, plus your price and any deal you want to run.</p>
            </div>
            <div className="step">
              <h3>We rebuild it</h3>
              <p>We find the problem your customer feels, a real photo of it, and write a hook made to stop the scroll.</p>
            </div>
            <div className="step">
              <h3>You post it</h3>
              <p>You get a 9:16 flyer for Stories and Reels plus a caption with hashtags, ready to post or boost.</p>
            </div>
          </div>

          <div className="rules">
            <div className="box yes">
              <h3>Every flyer answers</h3>
              <ul>
                <li>Do I need this? Your customer&apos;s problem, in their words</li>
                <li>What does it cost? A real number</li>
                <li>Is there a deal? One specific deal with a date</li>
                <li>Have I bought this before? Plain words, no jargon</li>
              </ul>
            </div>
            <div className="box no">
              <h3>What we never do</h3>
              <ul>
                <li>AI-generated people or cartoon mascots</li>
                <li>Fake or drawn before-and-after pictures</li>
                <li>Slogans like &ldquo;Fast. Reliable. Trusted.&rdquo;</li>
                <li>Cluttered service checklists and badges</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="alt">
        <div className="wrap reveal">
          <div className="kicker">Questions</div>
          <h2>Good questions.</h2>
          <div className="faq">
            <details>
              <summary>Do I have to change how I run my ads?</summary>
              <p>No. Keep boosting the way you do now. You just swap in the new flyer and caption.</p>
            </details>
            <details>
              <summary>What do you need from me?</summary>
              <p>
                A screenshot of your current ad, what you charge, and any deal you&apos;re willing to run. A photo of a real job or the problem you fix (a green pool, a leaning
                fence) makes the best background, so send one if you can.
              </p>
            </details>
            <details>
              <summary>How fast will I get it?</summary>
              <p>
                We start making it the moment you pay and email it {TURNAROUND}, {USUAL_TIME}. If you haven&apos;t received yours by then, please reach out to our help team at{' '}
                <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we&apos;ll be sure to take your inquiry. If we need a photo from you first, we email you to ask.
              </p>
            </details>
            <details>
              <summary>Why only real photos?</summary>
              <p>AI art is easy to spot and can make a real business look fake. A real photo looks like your customer&apos;s life, which gives them a reason to stop.</p>
            </details>
          </div>
        </div>
      </section>

      <section className="final">
        <div className="wrap">
          <h2>Give your next boost a better ad.</h2>
          <p>Send us your ad today. We start on the new one the moment you pay.</p>
          <Link href="/order?package=quality" className="btn">
            Fix my ad for {QUALITY}
          </Link>
        </div>
      </section>
    </main>
  );
}
