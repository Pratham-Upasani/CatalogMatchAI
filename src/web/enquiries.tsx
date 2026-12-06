import { ClipboardList } from 'lucide-react';
import { formatPrice } from '../shared/catalogue-display';
import { type Enquiry, linesOf } from './api';

export function EnquiryList({
  entries,
  review,
}: {
  entries: Enquiry[];
  review?: (id: string, status: 'accepted' | 'declined') => Promise<void>;
}) {
  if (!entries.length)
    return (
      <div className="panel empty">
        <ClipboardList size={28} />
        <h2>No enquiries yet</h2>
        <p>New enquiries will appear here.</p>
      </div>
    );
  return (
    <div className="stack">
      {entries.map((entry) => (
        <article className="panel enquiry" key={entry.id}>
          <div className="spread">
            <div>
              <h2 className={entry.buyer_name ? 'enquiry-buyer-name' : undefined}>
                {entry.buyer_name ?? entry.store_name}
              </h2>
              <small>{new Date(entry.created_at * 1000).toLocaleString()}</small>
            </div>
            <span className={`status ${entry.status}`}>{entry.status}</span>
          </div>
          {entry.buyer_name && <p>{[entry.buyer_email, entry.buyer_phone].filter(Boolean).join(' · ')}</p>}
          {entry.seller_phone && (
            <p>
              Contact supplier at <a href={`tel:${entry.seller_phone}`}>{entry.seller_phone}</a>.
            </p>
          )}
          <ul className="quote-lines">
            {linesOf(entry).map((line) => (
              <li key={line.id}>
                <span>
                  {line.name} × {line.quantity}
                </span>
                <strong>{formatPrice(line.linePaise)}</strong>
              </li>
            ))}
          </ul>
          <div className="spread">
            <strong>{formatPrice(entry.total_paise)} total</strong>
            {review && entry.status === 'pending' && (
              <div className="actions">
                <button
                  type="button"
                  className="button outline small"
                  onClick={() => review(entry.id, 'declined')}
                >
                  Decline
                </button>
                <button type="button" className="button small" onClick={() => review(entry.id, 'accepted')}>
                  Accept enquiry
                </button>
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
