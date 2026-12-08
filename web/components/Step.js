// One numbered step on a lead. Keeps every lead reading the same way, top to bottom.
/** @param {{ n: string, title: string, hint?: string, children?: import('react').ReactNode }} props */
export default function Step({ n, title, hint, children }) {
  return (
    <section className="step">
      <div className="step-head">
        <span className="step-n">{n}</span>
        <div>
          <h3>{title}</h3>
          {hint && <p className="muted">{hint}</p>}
        </div>
      </div>
      <div className="step-body">{children}</div>
    </section>
  );
}
