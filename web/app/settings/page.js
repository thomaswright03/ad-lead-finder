import Link from 'next/link';
import { contractEventsOn, contractsOn } from '@/lib/contractRules';
import LatestUpdate from '@/components/LatestUpdate';
import Nav from '@/components/Nav';
import TwilioUsage from '@/components/TwilioUsage';
import { ClaudeTokens, GithubMinutes, MetaRequests } from '@/components/UsageCards';
import { adminLoginSet } from '@/lib/adminAuth';
import { requireOwner } from '@/lib/auth';
import { partnerLog } from '@/lib/partner';
import { kickOn } from '@/lib/bot';
import { fmtTime, today } from '@/lib/db';
import { mailOn } from '@/lib/mail';
import { pinSet } from '@/lib/pin';
import { claudeLogin, flyerHold, paused, restoreTested } from '@/lib/settings';
import { emailScriptsAction, flyerHoldAction, introScriptAction, pauseAllAction, restoreTestedAction, signOutEverywhereAction } from '@/lib/settingsActions';
import { firstTemplate, introTemplate } from '@/lib/knowThem';
import { DEFAULT_CAP, firstTextCap, firstTextsToday, MAX_CAP } from '@/lib/firstCap';
import { testPhones } from '@/lib/testNumbers';
import { FIRST_TEXT, INTRO_MAX, INTRO_TEXT, introMessage, introText } from '@/lib/consentWords';
import { twilioOn } from '@/lib/twilio';
import { emailNudges, emailTemplates } from '@/lib/emailScripts';
import { EMAIL_NUDGES, EMAIL_TEMPLATES } from '@/lib/emailWords';
import { logged } from '@/lib/log';
import { MIN_TOKEN_LENGTH, tokenProblem } from '@/lib/statusCore';
import { claudeUsage, githubMinutes, metaUsage } from '@/lib/usage';
import { period } from '@/lib/usageRules';
import Who from '@/components/Who';
import AutoKnowSwitch from '@/components/AutoKnowSwitch';
import { autoKnowCounts, autoKnowOn } from '@/lib/autoKnow';
import { AUTO_PER_WINDOW } from '@/lib/autoKnowRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Settings' };

/** lead_touches kinds in words, for the partner log. */
/** @type {Record<string, string>} */
const TOUCH_WORDS = {
  import: 'Imported',
  call: 'Logged a call on',
  text: 'Texted',
  note: 'Wrote a note on',
  takeover: 'Took over from the bot on',
  edit: 'Edited',
  given: 'Was given',
};

// What still needs setting up, in plain words. The names in brackets are what to add in Vercel
// (Project > Settings > Environment Variables), for whoever does it.
/** @type {[() => boolean, string, string, string, string][]} */
const SETUP = [
  [
    twilioOn,
    'Texting',
    'Texts can go out.',
    'Texts cannot go out yet: add the Twilio account details (or the Telnyx ones with TEXT_PROVIDER=telnyx)',
    'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (or TELNYX_API_KEY, TELNYX_FROM, TELNYX_PUBLIC_KEY)',
  ],
  [
    mailOn,
    'Emails to you',
    'Alerts, missed-run emails and the daily report reach you.',
    'You get no alert emails yet: add the email settings',
    'RESEND_API_KEY, EMAIL_FROM, BOT_ALERT_TO',
  ],
  [
    kickOn,
    'Quick bot answers',
    'The bot answers within a couple of minutes of a reply.',
    'The bot only checks for work once an hour: add the GitHub link',
    'GITHUB_REPO, GITHUB_DISPATCH_TOKEN',
  ],
  [
    adminLoginSet,
    'Status page sign-in',
    'The status page has its own admin sign-in.',
    'The status page cannot be opened yet: add an admin name and password',
    'ADMIN_USER, ADMIN_PASSWORD',
  ],
  [
    () => Boolean(process.env.ADMIN_STATUS_TOKEN) && !tokenProblem(),
    'Status of the order site',
    'The status page includes the order site.',
    tokenProblem()
      ? `The status token is too short (${String(process.env.ADMIN_STATUS_TOKEN || '').length} characters), so both apps refuse it: make one of at least ${MIN_TOKEN_LENGTH} characters and set it in both apps`
      : `The status page cannot ask the order site yet: add the same status token (at least ${MIN_TOKEN_LENGTH} characters) to both apps`,
    'ADMIN_STATUS_TOKEN',
  ],
  [
    () => contractsOn() && contractEventsOn(),
    'Contract app',
    'Flyer buyers and leads marked "Interested in more than flyers" go to the contract app.',
    'Nothing goes to the contract app yet: add the same two secrets (at least 32 characters each) to both apps',
    'INTAKE_TOKEN, CONTRACT_EVENTS_SECRET',
  ],
  [pinSet, 'Owner PIN', 'Clearing a conversation asks for your PIN.', 'Clearing a conversation is locked until you add a PIN (4 to 8 digits)', 'PIN'],
];

/** @param {{ searchParams: Promise<{ usage?: string, meta?: string, intro?: string, login?: string }> }} props */
export default async function Settings({ searchParams }) {
  await requireOwner();
  const q = await searchParams;
  const p = period(q.usage);
  const [hold, tested, stopped, tokens, gh, meta, login] = await Promise.all([
    flyerHold().catch(logged('settings page: flyerHold()', false)),
    restoreTested().catch(logged('settings page: restoreTested()', null)),
    paused().catch(logged('settings page: paused()', false)),
    claudeUsage(p).catch(logged('settings page: claudeUsage()', null)),
    githubMinutes(),
    metaUsage().catch(logged('settings page: metaUsage()', null)),
    claudeLogin().catch(logged('settings page: claudeLogin()', /** @type {'token' | 'api_key'} */ ('token'))),
  ]);
  const scripts = await emailTemplates().catch(
    logged(
      'settings page: emailTemplates()',
      EMAIL_TEMPLATES.map((t) => ({ ...t, changed: false })),
    ),
  );
  const nudges = await emailNudges().catch(
    logged(
      'settings page: emailNudges()',
      EMAIL_NUDGES.map((t) => ({ ...t, changed: false })),
    ),
  );
  const intro = await introTemplate().catch(logged('settings page: introTemplate()', { text: INTRO_TEXT, changed: false }));
  const first = await firstTemplate().catch(logged('settings page: firstTemplate()', { text: FIRST_TEXT, changed: false }));
  const cap = await firstTextCap().catch(logged('settings page: firstTextCap()', DEFAULT_CAP));
  const autoOn = await autoKnowOn().catch(logged('settings page: autoKnowOn()', false));
  const autoCounts = await autoKnowCounts().catch(logged('settings page: autoKnowCounts()', null));
  const sentToday = await testPhones().then(firstTextsToday).catch(logged('settings page: firstTextsToday()', null));
  /** @type {{ person: string, what: string, at: string, lead_id: number | null, lead_ref: string | null, business: string | null }[]} */
  const plog = /** @type {any} */ (await partnerLog(30));
  return (
    <>
      <Nav current="settings" />
      <main id="main" tabIndex={-1}>
        <h1>Settings</h1>
        <p className="muted">
          Only you (the owner) can see this page. Is everything working right now? Open the{' '}
          <Link prefetch={false} href="/admin">
            status page
          </Link>
          . What changed lately is at the <a href="#latest-update">bottom of this page</a>.
        </p>

        <section className="card" id="pause">
          <h2>Pause everything</h2>
          <p>
            {stopped ? (
              <>
                <b>Paused.</b> No text goes out, the order form takes no new order, no payment page opens, and the text bot, flyer maker, lead finder and screenshot reader do
                nothing. Payments already made are still recorded.
              </>
            ) : (
              <>
                <b>Running.</b> Everything works as normal.
              </>
            )}
          </p>
          <p className="muted">
            The emergency button: use it if something is going wrong and you do not know what. It takes effect for the next text, order or run, with no redeploy. The order
            site&apos;s /admin page has the same button.
          </p>
          <form action={pauseAllAction}>
            <input type="hidden" name="pause" value={stopped ? 'off' : 'on'} />
            <button className={`btn${stopped ? ' primary' : ''}`}>{stopped ? 'Resume everything' : 'Pause everything'}</button>
          </form>
        </section>

        <h2 className="usage-title" id="usage">
          Usage
        </h2>
        <ClaudeTokens usage={tokens} p={p} login={login} saved={q.login === 'saved'} />
        <div className="usage-pair">
          <MetaRequests meta={meta} saved={String(q.meta || '')} />
          <GithubMinutes gh={gh} />
        </div>
        <TwilioUsage />

        <section className="card email-scripts" id="text-scripts">
          <h2>Text scripts</h2>
          <p className="muted">
            <b>&ldquo;Auto Send&rdquo;</b> (once called &ldquo;I know them&rdquo;) is a button on every lead&apos;s card that only you see. It texts the business your first
            question. When they answer (anything but &ldquo;no&rdquo; or &ldquo;wrong number&rdquo;), text 2 goes out with no videos yet. The bot then chats about their business
            (how long they have been on social media, which post does well), and only then sends three Animated example videos and takes it from there, the same as for a lead
            marked Interested. <code>COMPANY NAME</code> fills itself in with the business name, all in lowercase. Text 2 has no stop line: the bot's pitch with the videos ends
            with &ldquo;(I have to say this but if you say stop, I&apos;ll leave you alone)&rdquo;.
          </p>
          <form action={introScriptAction}>
            {[
              { id: 'first', name: '1. First question', t: first, rows: 2, when: 'Sent when you tap the button.' },
              { id: 'intro', name: '2. After they say yes (no videos yet)', t: intro, rows: 3, when: 'Sent when they answer the first question.' },
            ].map((x) => (
              <fieldset key={x.id} className="script">
                <legend>
                  {x.name}
                  {x.t.changed && <span className="chip">Your wording</span>}
                </legend>
                <label>
                  <span>Text</span>
                  <textarea name={x.id} defaultValue={x.t.text} rows={x.rows} maxLength={INTRO_MAX} required />
                </label>
                <p className="muted">
                  {x.when} For &ldquo;Dunkwell Pool Care LLC&rdquo; it reads: &ldquo;{(x.id === 'intro' ? introMessage : introText)(x.t.text, 'Dunkwell Pool Care LLC')}&rdquo;
                </p>
                {x.t.changed && (
                  <button className="btn" name="reset" value={x.id} formNoValidate>
                    Back to the original wording
                  </button>
                )}
              </fieldset>
            ))}
            <fieldset className="script">
              <legend>First texts per day</legend>
              <label>
                <span>Most first texts a day</span>
                <input type="number" name="cap" defaultValue={cap} min={1} max={MAX_CAP} required />
              </label>
              <p className="muted">
                Every business&apos;s first text counts: the bot&apos;s and &ldquo;Auto Send&rdquo;. Answers and later texts don&apos;t, and nor do your test phones. Past the
                limit, first texts wait for the next day.{sentToday !== null && ` Sent today: ${sentToday} of ${cap}.`}
              </p>
            </fieldset>
            <button className="btn primary">Save text scripts</button>
            {q.intro === 'saved' && (
              <span className="muted" role="status">
                {' '}
                Saved.
              </span>
            )}
          </form>
        </section>

        <section className="card" id="auto-know">
          <h2>Auto Send (by itself)</h2>
          <p>
            {autoOn ? (
              <>
                <b>On.</b> The bot presses &ldquo;Auto Send&rdquo; by itself.
              </>
            ) : (
              <>
                <b>Paused.</b> The bot sends no &ldquo;Auto Send&rdquo; texts by itself.
              </>
            )}
            {autoCounts && (
              <>
                {' '}
                Sent by the bot today: {autoCounts.today} of {AUTO_PER_WINDOW}.
              </>
            )}
          </p>
          <p className="muted">
            When on, the bot starts Facebook Campaign 6.0 (a picture of their own ad with &ldquo;Hey, is this your facebook ad?&rdquo;, or a Craigslist question for a Craigslist
            lead) with {AUTO_PER_WINDOW} leads a day, starting at 3 PM (Phoenix time), 10 every 5 minutes, done by about 3:50. Only the bot&apos;s own sends count, not yours. It
            takes leads from the top of Call today that nobody has called or texted yet and that it has a picture of their Facebook ad for (Craigslist leads always), and only ones
            it is 8 AM to 8 PM for. Everything the button checks still applies: Pause everything, Do Not Call, stop requests, the line check and the first texts per day limit above
            (keep it at {AUTO_PER_WINDOW} or more, or your own taps leave less room for these). The job can start a few minutes late; it catches up before 4 PM.
          </p>
          <AutoKnowSwitch on={autoOn} />
        </section>

        <section className="card email-scripts" id="email-scripts">
          <h2>Email scripts</h2>
          <p className="muted">
            The emails your salespeople send. Only you can change them here. &quot;Requested an email&quot; on a call sends script 1 by itself, exactly as written below. These fill
            themselves in: <code>{'{business}'}</code> the business name, <code>{'{problem}'}</code> what is wrong with their ad, <code>{'{price}'}</code> the price with the
            caller&apos;s promo code, <code>{'{site}'}</code> the website, <code>{'{name}'}</code> the person sending it. Your business name, mailing address and an unsubscribe
            link are added at the bottom of every email.
          </p>
          <form action={emailScriptsAction}>
            {scripts.map((/** @type {{ id: string, name: string, subject: string, text: string, changed: boolean }} */ t) => (
              <fieldset key={t.id} className="script">
                <legend>
                  {t.name}
                  {t.changed && <span className="chip">Your wording</span>}
                </legend>
                <label>
                  <span>Subject</span>
                  <input name={`subject_${t.id}`} defaultValue={t.subject} maxLength={200} required />
                </label>
                <label>
                  <span>Email</span>
                  <textarea name={`text_${t.id}`} defaultValue={t.text} rows={12} maxLength={8000} required />
                </label>
                {t.changed && (
                  <button className="btn" name="reset" value={t.id} formNoValidate>
                    Back to the original wording
                  </button>
                )}
              </fieldset>
            ))}
            <h3>The bot&apos;s email nudges</h3>
            <p className="muted">
              When someone doesn&apos;t answer our last email, the bot sends nudge 1 after 23 hours and nudge 2 three days later, between 8 AM and 8 PM, as a reply in the same
              email thread. Any email from them starts this over. These fill themselves in: <code>{'{business}'}</code>, <code>{'{site}'}</code> and <code>{'{name}'}</code>{' '}
              (whoever sent the first email).
            </p>
            {nudges.map((/** @type {{ id: string, name: string, text: string, changed: boolean }} */ t) => (
              <fieldset key={t.id} className="script">
                <legend>
                  {t.name}
                  {t.changed && <span className="chip">Your wording</span>}
                </legend>
                <label>
                  <span>Email</span>
                  <textarea name={`text_${t.id}`} defaultValue={t.text} rows={9} maxLength={8000} required />
                </label>
                {t.changed && (
                  <button className="btn" name="reset" value={t.id} formNoValidate>
                    Back to the original wording
                  </button>
                )}
              </fieldset>
            ))}
            <button className="btn primary">Save email scripts</button>
          </form>
        </section>

        <section className="card">
          <h2>Flyer emails to customers</h2>
          <p>
            {hold ? (
              <>
                <b>On hold.</b> A finished flyer waits for you on the orders page and is not emailed to the customer until you send it.
              </>
            ) : (
              <>
                <b>Sent automatically.</b> A finished flyer on a paid order is emailed to the customer the moment it is made.
              </>
            )}
          </p>
          <p className="muted">Put them on hold if flyers start coming out wrong. It takes effect for the next flyer, with no redeploy, and the status page shows it.</p>
          <form action={flyerHoldAction}>
            <input type="hidden" name="hold" value={hold ? 'off' : 'on'} />
            <button className={`btn${hold ? ' primary' : ''}`}>{hold ? 'Send flyers automatically again' : 'Hold flyer emails for me'}</button>
          </form>
        </section>

        <section className="card partner-log">
          <h2>What partners did</h2>
          <p className="muted">
            The last 30 days: every time a partner opened everyone&apos;s payouts, stepped into the bot&apos;s texts or pressed Pause, and every call, text, import or note they
            made on a lead. Make someone a partner on{' '}
            <Link prefetch={false} href="/payouts">
              Payouts
            </Link>{' '}
            (Sign-in, share and access).
          </p>
          {plog.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <div className="payout-scroll">
              <table className="payout-rows">
                <tbody>
                  {plog.map((r, i) => (
                    <tr key={i}>
                      <td className="day">{fmtTime(r.at)}</td>
                      <td>
                        <Who name={r.person} bold />
                      </td>
                      <td>
                        {r.lead_id ? (
                          <>
                            {TOUCH_WORDS[r.what] || r.what}{' '}
                            {r.lead_ref ? (
                              <Link prefetch={false} href={`/leads/${r.lead_ref}`}>
                                {r.business || 'a lead'}
                              </Link>
                            ) : (
                              r.business || 'a deleted lead'
                            )}
                          </>
                        ) : (
                          r.what
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <h2>Signed-in browsers</h2>
          <p className="muted">Lost a phone, or used a shared computer? This signs everyone out of this app, including you. Sign back in with your password.</p>
          <form action={signOutEverywhereAction}>
            <button className="btn">Sign out everywhere</button>
          </form>
        </section>

        <section className="card">
          <h2>Database backup</h2>
          <p>
            {tested ? (
              <>
                Last restore test: <b>{fmtTime(tested).replace(/,? \d.*$/, '')}</b>.
              </>
            ) : (
              <>No restore test is recorded yet.</>
            )}
          </p>
          <p className="muted">
            Two kinds of copy: Neon can restore the database to any moment of the last day, and every night a full copy is saved on GitHub (kept 7 days, the Sunday copy 35 days).
            Each night's copy is also restored into a throwaway database and checked automatically, and the status page shows when the last copy was made and whether its restore
            check passed. A test by hand in Neon is optional (the README, &quot;Backups and restore&quot;, says how); record it here if you do one.
          </p>
          <form action={restoreTestedAction} className="row">
            <label className="field inline">
              Day of the test <input type="date" name="day" defaultValue={today()} max={today()} required />
            </label>
            <button className="btn">Record the restore test</button>
          </form>
        </section>

        <section className="card">
          <h2>Setup</h2>
          <ul className="setup">
            {SETUP.map(([on, name, good, bad, names]) => {
              const ok = on();
              return (
                <li key={name} className={ok ? 'ok' : 'todo'}>
                  <b>{name}</b>
                  <span>
                    {ok ? (
                      good
                    ) : (
                      <>
                        {bad} in this app&apos;s Vercel settings <small className="muted">({names})</small>, then redeploy.
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <LatestUpdate />
      </main>
    </>
  );
}
