'use client';

import { memo } from 'react';
import { showPhone } from '@/lib/orderCheck';

// A live sketch of the customer's words on our example flyer design, shown beside the order form
// (below the business questions on a phone). It is drawn in the browser only: nothing is sent
// anywhere while they type, and Claude makes nothing here. It is clearly marked "Example" and
// uses the made-up Dunkwell Pool Care flyer's look, so it gives a feel for the result without
// being their finished flyer (customers never see their real flyer before paying).

export const EXAMPLE = {
  business: 'Dunkwell Pool Care',
  service: 'Green pool rescue',
  priceInfo: 'From $129 a month',
  deal: '$75 OFF',
  area: 'Phoenix, AZ',
  phone: '(602) 555-0142',
};

const clean = (s, max) =>
  String(s || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
/** Longer headlines get smaller type, so a long one still fits the flyer. */
const headlineSize = (text) => (text.length > 60 ? 'xs' : text.length > 38 ? 's' : text.length > 20 ? 'm' : 'l');

/**
 * @param {{ values: { business?: string, service?: string, priceInfo?: string, deal?: string, area?: string, phone?: string, noPhone?: boolean },
 *   photo?: string | null }} props
 */
function FlyerPreview({ values, photo = null }) {
  const typed = (k, max) => clean(values[k], max);
  const mine = ['business', 'service', 'priceInfo', 'deal'].some((k) => typed(k, 200));
  const v = {
    business: typed('business', 60) || EXAMPLE.business,
    service: typed('service', 90) || EXAMPLE.service,
    // Price and deal: theirs when they typed any of their own words, otherwise the example's.
    priceInfo: mine ? typed('priceInfo', 60) : EXAMPLE.priceInfo,
    deal: mine ? typed('deal', 60) : EXAMPLE.deal,
    area: typed('area', 40) || (mine ? '' : EXAMPLE.area),
    // '' when they asked for no phone on the flyer.
    phone: values.noPhone ? '' : typed('phone', 20) || EXAMPLE.phone,
  };

  return (
    <aside className="preview" aria-labelledby="preview-title" data-testid="flyer-preview">
      <h3 id="preview-title">Your words on our example design</h3>
      <p className="muted preview-note">
        {mine ? 'Updates as you type.' : 'Start typing your business details and they appear here. The price and deal shown now are made-up examples, not our prices.'} This is a
        rough example, not your finished flyer: yours is made from your details and photo after you order.
      </p>
      <div
        className={`pv-flyer${photo ? ' has-photo' : ''}`}
        role="img"
        aria-label={`Example flyer: ${v.service}${v.deal ? `, ${v.deal}` : ''}${v.priceInfo ? `, ${v.priceInfo}` : ''}, ${v.business}`}
      >
        <div className="pv-photo" style={photo ? { backgroundImage: `url("${photo}")` } : undefined}>
          {!photo && (
            <div className="pv-nophoto">
              <span className="pv-cam" aria-hidden="true" />
              <b>Your photo goes here</b>
              <span>A real photo of your own work makes the flyer look far better than this blank space. Add one in step 2.</span>
            </div>
          )}
        </div>
        <div className="pv-shade" aria-hidden="true" />
        <div className="pv-text" aria-hidden="true">
          <p className={`pv-head pv-${headlineSize(v.service)}`} data-testid="pv-head">
            {v.service}
          </p>
          {(v.deal || v.priceInfo) && (
            <div className="pv-offer">
              {v.deal && (
                <span className="pv-deal" data-testid="pv-deal">
                  {v.deal}
                </span>
              )}
              {v.priceInfo && (
                <span className="pv-price" data-testid="pv-price">
                  {v.priceInfo}
                </span>
              )}
            </div>
          )}
          <div className="pv-foot">
            <span>
              <b data-testid="pv-business">{v.business}</b>
              {v.area && <small>{v.area}</small>}
            </span>
            <span className="pv-call" data-testid="pv-call">
              {v.phone ? (
                <>
                  Call now<small>{showPhone(v.phone)}</small>
                </>
              ) : (
                'Send message'
              )}
            </span>
          </div>
        </div>
        <span className="pv-mark" aria-hidden="true">
          Example
        </span>
      </div>
      {!photo && <p className="muted pv-tip">Tip: with your own photo behind the words, the flyer looks like your business, not a template.</p>}
    </aside>
  );
}

export default memo(FlyerPreview);
