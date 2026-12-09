'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ordersLogout } from './orders/actions';

// The header's links. Owner pages (Orders, the /admin status page) get the owner's links and a
// Sign out button instead of the public "How it works / Pricing / Order" links.
export default function OwnerNav() {
  const path = usePathname() || '/';
  const owner = path.startsWith('/orders') ? 'orders' : path === '/admin' ? 'admin' : '';
  if (!owner)
    return (
      <nav>
        <Link href="/#how" prefetch={false}>
          How it works
        </Link>
        <Link href="/#pricing" prefetch={false}>
          Pricing
        </Link>
        <Link href="/order" className="btn small">
          Order
        </Link>
      </nav>
    );
  return (
    <nav aria-label="Owner pages" className="owner-nav">
      <Link href="/orders" aria-current={owner === 'orders' ? 'page' : undefined}>
        Orders
      </Link>
      <Link href="/admin" aria-current={owner === 'admin' ? 'page' : undefined}>
        Status
      </Link>
      {owner === 'orders' && (
        <form action={ordersLogout}>
          <button className="btn small ghost">Sign out</button>
        </form>
      )}
    </nav>
  );
}
