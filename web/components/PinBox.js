// The box before a delete: the owner's 4-digit PIN, or for a partner their own password
// (Thomas, 2026-12-11; lib/actions.js pinOrOwnPassword).
/** @param {{ own?: boolean }} props */
export default function PinBox({ own = false }) {
  return own ? (
    <input name="pin" type="password" placeholder="Your password" autoComplete="current-password" required aria-label="Your password" />
  ) : (
    <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="4-digit PIN" autoComplete="off" required aria-label="4-digit PIN" />
  );
}
