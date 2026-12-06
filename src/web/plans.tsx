import { formatPrice, plans } from '../shared/catalogue-display';
import { Page, PublicHeader } from './ui';

export default function Plans() {
  return (
    <>
      <PublicHeader />
      <Page
        className="plans-page"
        title="Supplier plans"
        description="Compare monthly prices and product limits. Your product limit applies across all your catalogues."
      >
        <div className="plans-grid">
          {Object.entries(plans).map(([key, plan]) => (
            <article className="plan-card" key={key} aria-labelledby={`plan-${key}`}>
              <h2 id={`plan-${key}`}>{plan.name}</h2>
              <p className="plan-price">
                <strong>{formatPrice(plan.price * 100)}</strong> <span>/ month</span>
              </p>
              <dl className="plan-limits">
                <div>
                  <dt>Product limit</dt>
                  <dd>{plan.products.toLocaleString('en-IN')}</dd>
                </div>
                <div>
                  <dt>Daily AI requests</dt>
                  <dd>{plan.dailyTurns.toLocaleString('en-IN')}</dd>
                </div>
              </dl>
              {plan.price > 0 && (
                <button type="button" className="button outline full" disabled>
                  Buy
                </button>
              )}
            </article>
          ))}
        </div>
      </Page>
    </>
  );
}
