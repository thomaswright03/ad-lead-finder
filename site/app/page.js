import Link from 'next/link';
import LazyVideo from './LazyVideo';
import { CONTACT_EMAIL, TIERS, TURNAROUND, USUAL_TIME, money } from '@/lib/site';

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
            We remake your boosted Facebook and Instagram post into a flyer people actually stop for: your customer&apos;s problem, your price and one real deal, on a real photo.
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

      <section className="alt">
        <div className="wrap reveal">
          <div className="kicker">Before and after</div>
          <h2>Same business. Same budget. Different ad.</h2>
          <p className="muted">Most boosted posts look like a business card. Ours start with the moment your customer feels the problem.</p>
          <div className="compare">
            <figure>
              <div className="bad-ad" role="img" aria-label="Example of a typical boosted post: a phone number on a plain background">
                <div className="b1">★ POOL SERVICE!! ★</div>
                <div className="b2">
                  CALL TODAY
                  <br />
                  (602) 555-0142
                </div>
                <div className="b3">Fast • Reliable • Trusted</div>
                <div className="b4">Weekly Service · Green Pools · Filter Cleans · Repairs · Acid Washes · Equipment</div>
              </div>
              <figcaption>
                A typical boosted post<span>No hook, no price, no reason to call today.</span>
              </figcaption>
            </figure>
            <div className="arrow">→</div>
            <figure>
              <div className="good-ad">
                <img src="/examples/quality.webp" width="720" height="1280" loading="lazy" alt="Remade flyer for a pool cleaning business" />
              </div>
              <figcaption>
                Our remake<span>The problem in their words, a real photo, a price and a deadline.</span>
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section id="examples">
        <div className="wrap reveal">
          <div className="kicker">Examples</div>
          <h2>One business, two ways.</h2>
          <p className="muted">Dunkwell Pool Care is a made-up business we use for examples. Here&apos;s the same deal at each level.</p>
          <div className="examples">
            <figure>
              <img
                src="/examples/quality.webp"
                width="720"
                height="1280"
                loading="lazy"
                alt="Quality example: real photo of a green pool with the hook 'That's not a pool. That's a pond.'"
              />
              <figcaption>
                <strong>Quality</strong> · {money(TIERS[0].single)}
                <span>A hook about the problem, a real photo and a dated deal.</span>
              </figcaption>
            </figure>
            <figure>
              <LazyVideo src="/examples/animated.mp4" poster="/examples/quality.webp" label="Animated example: the hook types itself out, then the deal appears" />
              <figcaption>
                <strong>Animated</strong> · {money(TIERS[1].single)}
                <span>The quality flyer, moving: the hook types out and the deal lands.</span>
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section id="how" className="alt">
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
              <p>We find the problem your customer feels, a real photo of it, and write a hook they can&apos;t scroll past.</p>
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

      <section id="pricing">
        <div className="wrap reveal">
          <h2>Pick your flyer.</h2>
          <p className="muted">One-time price. No subscription.</p>
          <div className="prices">
            {TIERS.map((t) => (
              <div key={t.id} className={'price' + (t.popular ? ' popular' : '')}>
                {t.popular && <span className="tag">Recommended</span>}
                <h3>{t.name} flyer</h3>
                <div className="amt">
                  <b>{money(t.single)}</b>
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
              <p>People can spot AI art in a second, and it makes a real business look fake. A real photo of the problem looks like their life, so they stop.</p>
            </details>
          </div>
        </div>
      </section>

      <section className="final">
        <div className="wrap">
          <h2>Your next boost should bring calls.</h2>
          <p>Send us your ad today. We start on the new one the moment you pay.</p>
          <Link href="/order?package=quality" className="btn">
            Fix my ad for {QUALITY}
          </Link>
        </div>
      </section>
    </main>
  );
}
