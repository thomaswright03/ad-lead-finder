// Made by scripts/sync-shared.mjs from shared/StatusView.js at the top of the repository. Do not edit here:
// change shared/StatusView.js and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
import { phoenix, STATUS, TIERS } from '@/lib/statusCore';

// The /admin status page body, the same in both apps (copied by scripts/sync-shared.mjs).
// Statuses are shown in words and in colour; times are Phoenix time.
const HEAD = {
  ok: 'Everything important is working.',
  warning: 'Working, with something to look at.',
  down: 'Something important is not working.',
  unknown: 'Some important parts could not be checked.',
};
const GROUP = {
  important: 'What you are paid for. If one of these is down, the business is not doing its job.',
  key: 'The jobs and services behind them. You would notice within a day.',
  basic: 'The plumbing every part depends on.',
};

export default function StatusView({ status }) {
  return (
    <div className="status-board">
      <div className={`status-overall st-${status.overall}`} role="status">
        <span className="st-word">{STATUS[status.overall]}</span>
        <strong>{HEAD[status.overall]}</strong>
        <span className="muted">Checked {phoenix(status.checked_at)} (Phoenix time)</span>
      </div>
      {Object.keys(TIERS).map((tier) => (
        <section key={tier} className="status-group" aria-labelledby={`tier-${tier}`}>
          <h3 id={`tier-${tier}`}>{TIERS[tier]}</h3>
          <p className="muted">{GROUP[tier]}</p>
          <ul className="status-rows">
            {status.functions
              .filter((f) => f.tier === tier)
              .map((f) => (
                <li key={f.key || f.name} className={`status-row st-${f.status}`}>
                  <div className="status-top">
                    <span className="st-dot" aria-hidden="true" />
                    <strong className="status-name">{f.name}</strong>
                    <span className="st-word">{STATUS[f.status]}</span>
                  </div>
                  {f.detail && <p className="status-detail">{f.detail}</p>}
                  <dl className="status-times">
                    <div>
                      <dt>Last checked</dt>
                      <dd>{phoenix(f.last_checked)}</dd>
                    </div>
                    <div>
                      <dt>Last success</dt>
                      <dd>{phoenix(f.last_success)}</dd>
                    </div>
                    {(f.last_run || f.next_expected_run) && (
                      <div>
                        <dt>Last run</dt>
                        <dd>{phoenix(f.last_run)}</dd>
                      </div>
                    )}
                    {f.next_expected_run && (
                      <div>
                        <dt>Next run</dt>
                        <dd>{phoenix(f.next_expected_run)}</dd>
                      </div>
                    )}
                  </dl>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
