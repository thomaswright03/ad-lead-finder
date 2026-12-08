// Wraps every page, and is made again on each page change, so the new page eases in
// (.route in globals.css; off for anyone who asks their device for less motion).
export default function Template({ children }) {
  return <div className="route">{children}</div>;
}
