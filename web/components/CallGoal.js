'use client';
import { useActionState, useState } from 'react';
import { saveGoalAction } from '@/lib/goalActions';
import { GOAL_MAX, GOAL_MIN, GOAL_PICKS, goalProgress } from '@/lib/goalRules';
import CountUp from './CountUp';

/**
 * Today's calls against the goal this person set for themselves: a ring that fills toward the
 * goal (gold once it is reached), and a box to change the goal, which takes effect at once.
 * @param {{ made: number, goal: number | null, who?: string }} props
 */
export default function CallGoal({ made, goal, who = 'you' }) {
  const [state, action, busy] = useActionState(saveGoalAction, /** @type {any} */ (null));
  const [typed, setTyped] = useState(goal ? String(goal) : '');
  const [editing, setEditing] = useState(!goal);
  const now = state?.goal || goal;
  const p = goalProgress(made, now);
  const mine = who === 'you';
  return (
    <section className={`card goal${p.reached ? ' reached' : ''}`} aria-label="Daily call goal">
      <div className={`progress ring goal-ring${p.share ? '' : ' zero'}${p.reached ? ' gold' : ''}`} style={/** @type {import('react').CSSProperties} */ ({ '--p': p.share })}>
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <defs>
            <linearGradient id="goal-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="var(--accent)" />
              <stop offset="1" stopColor="var(--accent-2)" />
            </linearGradient>
            <linearGradient id="ring-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f5b83d" />
              <stop offset="1" stopColor="#ffe08a" />
            </linearGradient>
          </defs>
          <circle className="ring-bg" cx="60" cy="60" r="52" pathLength="100" />
          <circle className="ring-fg" cx="60" cy="60" r="52" pathLength="100" />
        </svg>
        <div className="ring-mid">
          <CountUp value={made} />
          <span>{now ? `of ${now}` : 'calls'}</span>
        </div>
      </div>
      <div className="goal-main">
        <p className="goal-kicker">{mine ? 'Your goal today' : `${who}'s goal today`}</p>
        <h2>{now ? `${made} of ${now} calls made` : mine ? 'Set your daily call goal' : 'No goal set yet'}</h2>
        <p className="goal-words" role="status">
          {p.words}
        </p>
        {now ? (
          <div className="goal-bar" aria-hidden="true">
            <i style={{ width: `${p.share * 100}%` }} />
          </div>
        ) : null}
        {mine &&
          (editing ? (
            <form
              action={(fd) => {
                action(fd);
                setEditing(false);
              }}
              className="goal-form"
            >
              <label htmlFor="goal-n">Calls a day</label>
              <div className="goal-row">
                <input
                  id="goal-n"
                  name="goal"
                  type="number"
                  inputMode="numeric"
                  min={GOAL_MIN}
                  max={GOAL_MAX}
                  step={1}
                  required
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder="30"
                  aria-describedby={state?.error ? 'goal-err' : undefined}
                />
                <button className="btn primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save goal'}
                </button>
                {now ? (
                  <button type="button" className="link" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                ) : null}
              </div>
              <div className="goal-picks" role="group" aria-label="Quick picks">
                {GOAL_PICKS.map((n) => (
                  <button key={n} type="button" className={`chip${typed === String(n) ? ' on' : ''}`} onClick={() => setTyped(String(n))}>
                    {n}
                  </button>
                ))}
              </div>
            </form>
          ) : (
            <button type="button" className="btn small goal-change" onClick={() => setEditing(true)}>
              Change goal
            </button>
          ))}
        {state?.error && (
          <p className="error" id="goal-err" role="alert">
            {state.error}
          </p>
        )}
      </div>
    </section>
  );
}
