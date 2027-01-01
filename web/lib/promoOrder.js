import { callPackage } from './callOrder.js';
import { sql } from './db.js';

/**
 * Puts the promo price on an unpaid order that is at the website price, and gives back its new answers,
 * or null when it is paid, gone or already at the promo price. Their signature covered the old price, so
 * it comes off and the pay page asks for it again.
 * @param {string} id @param {string} packageId @param {string} code
 * @returns {Promise<any>}
 */
export async function promoOnOrder(id, packageId, code) {
  const pkg = callPackage(packageId);
  const change = { price: Number(pkg.promo), fullPrice: Number(pkg.price), promo: code.toUpperCase() };
  const [won] = await sql`update orders set data = (data - 'signed') || ${sql.json(change)}
    where id = ${id} and status = 'unpaid' and coalesce(data->>'promo', '') = '' returning data`;
  return won?.data ?? null;
}
