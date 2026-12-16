import assert from 'node:assert/strict';
import test from 'node:test';

// The owner's own finished video for an order (Murray Window Cleaning, 2026-12-15): kept on the order,
// and a paid order that was not sent yet is made again so the customer gets that video.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64)]);

test('only a real MP4 of a size the site accepts is taken', async () => {
  const { looksLikeMp4, ownVideoProblem, OWN_VIDEO_MAX } = await import('../lib/ownVideo.js');
  assert.ok(looksLikeMp4(mp4));
  assert.ok(!looksLikeMp4(Buffer.from('<svg onload=alert(1)>............')));
  assert.equal(ownVideoProblem({ size: mp4.length }, mp4.subarray(0, 16)), '');
  assert.match(ownVideoProblem(null, Buffer.alloc(0)), /Choose the finished video/);
  assert.match(ownVideoProblem({ size: OWN_VIDEO_MAX + 1 }, mp4.subarray(0, 16)), /too large/);
  assert.match(ownVideoProblem({ size: 500 }, Buffer.from('\x89PNG\r\n\x1a\n........')), /not an MP4/);
});

test('the video is kept on the order, and a paid unsent order is made again with it', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { sql } = await import('../lib/db.js');
  const { claimPaid, getOrder, newId, saveOrder } = await import('../lib/store.js');
  const { saveOwnVideo } = await import('../lib/ownVideo.js');
  let runs = 0;
  const start = async () => ++runs;
  const order = {
    id: newId(),
    createdAt: new Date().toISOString(),
    status: 'unpaid',
    business: 'Own Video Windows',
    package: 'animated',
    price: 25.79,
    email: 'b@example.com',
    source: 'call',
  };
  try {
    await saveOrder(order);
    assert.deepEqual(await saveOwnVideo(await getOrder(order.id), mp4, start), {});
    assert.equal(runs, 0); // unpaid: nothing is made yet
    let now = await getOrder(order.id);
    assert.equal(now.ownVideo, true);
    await saveOrder({ ...now, deal: 'kept' }); // a later save of the order keeps the mark
    assert.equal((await getOrder(order.id)).ownVideo, true);
    await saveOwnVideo(now, Buffer.concat([mp4, Buffer.from('2')]), start); // a second upload replaces the first
    const files = await sql`select name, media_type, length(data) as n from order_files where order_id = ${order.id} and kind = 'own'`;
    assert.equal(files.length, 1);
    assert.equal(files[0].media_type, 'video/mp4');
    assert.equal(Number(files[0].n), mp4.length + 1);
    // Paid, a sample already made, not sent: the flyer is forgotten and the flyer run is started.
    await claimPaid(await getOrder(order.id), 'stripe');
    await sql`update orders set flyer_status = 'done', flyer_notes = 'old sample' where id = ${order.id}`;
    now = await getOrder(order.id);
    assert.deepEqual(await saveOwnVideo(now, mp4, start), { started: true });
    assert.equal(runs, 1);
    const [row] = await sql`select flyer_status from orders where id = ${order.id}`;
    assert.equal(row.flyer_status, null);
    // Already sent to the customer: nothing is forgotten.
    await sql`update orders set flyer_status = 'done', sent_at = now() where id = ${order.id}`;
    assert.deepEqual(await saveOwnVideo(await getOrder(order.id), mp4, start), {});
    assert.equal(runs, 1);
  } finally {
    await sql`delete from orders where id = ${order.id}`;
  }
});
