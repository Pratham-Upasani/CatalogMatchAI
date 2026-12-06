import { ArrowRight, Bot, MessageCircle, Package, Plus, Search, ShoppingBag } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { formatPrice, maxPurchaseQuantity } from '../shared/catalogue-display';
import type { Product, Quote, Recommendation } from '../shared/domain';
import { EmailCode } from './accounts';
import { api, type Enquiry, type Me, uiError } from './api';
import { EnquiryList } from './enquiries';
import { ProductThumbnail } from './product-thumbnail';
import { AccountNav, Header, Notice, Page, useApi } from './ui';

type StorefrontData = {
  store: { name: string; slug: string; category: string; productCount: number };
  products: Product[];
};
type Selection = { id: string; quantity: number }[];
type CartItem = Product & { quantity: number };
const purchaseLimit = (product: Product) => Math.min(product.stock, maxPurchaseQuantity);
type AgentAnswer = {
  threadId: string | null;
  mode: 'live' | 'simulated';
  recommendation?: Recommendation;
  products?: Product[];
  validated?: { lines: Product[]; totalPaise: number };
  prepared?: Selection;
  message: string;
};

function ProductTable({
  products,
  add,
  cart,
  chooseQuantity = false,
}: {
  products: Product[];
  add: (product: Product, quantity: number) => boolean;
  cart: CartItem[];
  chooseQuantity?: boolean;
}) {
  if (!products.length) return null;
  return (
    <table className={chooseQuantity ? 'product-table with-quantities' : 'product-table'}>
      <thead>
        <tr>
          <th scope="col" className="product-column">
            Product
          </th>
          <th scope="col" className="sku-column">
            SKU
          </th>
          <th scope="col" className="stock-column">
            In stock
          </th>
          <th scope="col" className="price-column">
            Unit price
          </th>
          <th scope="col" className="action-column">
            {chooseQuantity ? 'Qty' : <span className="sr-only">Purchase list</span>}
          </th>
        </tr>
      </thead>
      <tbody>
        {products.map((product) => {
          const inList = cart.find((item) => item.id === product.id)?.quantity ?? 0;
          const remaining = Math.max(0, purchaseLimit(product) - inList);
          const label = `Add ${product.name} to list`;
          return (
            <tr key={product.id}>
              <th scope="row">
                <div className="product-identity">
                  <ProductThumbnail imageUrl={product.imageUrl} />
                  <div>
                    <h3>{product.name}</h3>
                    <small className="product-description">
                      {[product.variant, product.specs].filter(Boolean).join(' · ')}
                    </small>
                    <small className="mobile-sku sku">{product.sku}</small>
                  </div>
                </div>
              </th>
              <td className="sku-column sku">{product.sku || '—'}</td>
              <td className={`stock-column numeric ${product.stock ? '' : 'out-of-stock'}`}>
                {product.stock.toLocaleString('en-IN')}
              </td>
              <td className="price-column numeric">{formatPrice(product.pricePaise)}</td>
              <td className="action-column">
                {chooseQuantity ? (
                  <>
                    <form
                      className="product-quantity"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const form = event.currentTarget;
                        const quantity = Number(new FormData(form).get('quantity'));
                        if (add(product, quantity)) form.reset();
                      }}
                    >
                      <input
                        className="quantity"
                        aria-label={`Quantity to add for ${product.name}`}
                        type="number"
                        inputMode="numeric"
                        name="quantity"
                        min={1}
                        max={remaining}
                        step={1}
                        defaultValue={1}
                        disabled={!remaining}
                        required
                      />
                      <button
                        className="button outline small"
                        type="submit"
                        aria-label={label}
                        disabled={!remaining}
                      >
                        Add
                      </button>
                    </form>
                    {inList > 0 && (
                      <small className="product-added">{inList.toLocaleString('en-IN')} in list</small>
                    )}
                  </>
                ) : (
                  <button
                    className="button outline small add-product"
                    type="button"
                    aria-label={label}
                    disabled={!remaining}
                    onClick={() => add(product, 1)}
                  >
                    <Plus size={16} /> <span>Add</span>
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Recommendations({
  result,
  select,
  add,
  cart,
  busy,
}: {
  result: Recommendation;
  select: (items: Selection) => void;
  add: (product: Product, count: number) => boolean;
  cart: CartItem[];
  busy: boolean;
}) {
  const messages = {
    complete: 'A purchase list that matches your request',
    partial: 'These results cover part of your request',
    'over-budget': 'The matching bundle is above your budget',
    'no-match': 'No matching products in this storefront',
  };
  const groups = result.matches.map((match, position) => ({ match, key: `match:${position}:${match.query}` }));
  return (
    <section className="panel stack">
      <div className="spread start">
        <div>
          <h2>{messages[result.outcome]}</h2>
          {result.budgetPaise !== null && <p>Budget {formatPrice(result.budgetPaise)}</p>}
        </div>
        {result.lines.length > 0 && (
          <div className="stack">
            <strong className="large-total">{formatPrice(result.totalPaise)}</strong>
            <small>Estimated total. Final pricing is subject to supplier confirmation.</small>
          </div>
        )}
      </div>
      {result.lines.length > 0 && (
        <ul className="quote-lines">
          {result.lines.map((line) => (
            <li key={line.id}>
              <span>
                {line.name} × {line.quantity} <small>· {formatPrice(line.pricePaise)} each</small>
              </span>
              <strong>{formatPrice(line.linePaise)}</strong>
            </li>
          ))}
        </ul>
      )}
      {result.outcome === 'complete' && (
        <button
          className="button"
          type="button"
          disabled={busy}
          onClick={() => select(result.lines.map(({ id, quantity }) => ({ id, quantity })))}
        >
          Review purchase list <ArrowRight size={16} />
        </button>
      )}
      {result.matches.some((match) => match.choices.length) && (
        <details open={result.outcome !== 'complete'}>
          <summary>Catalogue matches and alternatives</summary>
          <div className="stack alternative-list">
            {groups.map(({ match, key }) => (
              <div key={key}>
                <h3>
                  {match.quantity} × {match.query}
                </h3>
                {!match.choices.some((product) => product.stock >= match.quantity) && (
                  <p>
                    {match.choices.some((product) => product.stock > 0)
                      ? 'No single model has the full requested quantity. You can combine models that are in stock.'
                      : match.choices.length
                        ? 'Matching products are out of stock.'
                        : 'No catalogue match for this item.'}
                  </p>
                )}
                <ProductTable products={match.choices} add={add} cart={cart} chooseQuantity />
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

function QuoteReview({
  quote,
  slug,
  close,
  retry,
}: {
  quote: Quote;
  slug: string;
  close: () => void;
  retry: (selection: Selection) => void;
}) {
  const me = useApi<Me>('/me');
  const [verified, setVerified] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const email = verified || (me.data?.user?.emailVerified ? me.data.user.email : '');
  async function send(fields: FormData) {
    setBusy(true);
    setError('');
    try {
      await api(`/store/${slug}/enquiries`, 'POST', {
        quoteId: quote.id,
        fullName: fields.get('fullName'),
        phone: fields.get('phone'),
        confirmed: fields.get('confirmed') === 'on',
      });
      setSent(true);
    } catch (failure) {
      setError(uiError(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel stack review" aria-label="Enquiry review" id="enquiry-review" tabIndex={-1}>
      <div className="spread">
        <h2>{sent ? 'Enquiry sent' : 'Review your enquiry'}</h2>
        <button className="button ghost small" type="button" onClick={close}>
          {sent ? 'Close' : 'Cancel'}
        </button>
      </div>
      <ul className="quote-lines">
        {quote.lines.map((line) => (
          <li key={line.id}>
            <span>
              {line.name} × {line.quantity}
            </span>
            <strong>{formatPrice(line.linePaise)}</strong>
          </li>
        ))}
      </ul>
      <strong className="large-total">{formatPrice(quote.totalPaise)} total</strong>
      {sent ? (
        <Link className="button" to="/customer/enquiries">
          Track your enquiry <ArrowRight size={16} />
        </Link>
      ) : !email ? (
        <div className="review-form">
          <p>Verify your email to continue. The seller receives your details after you confirm.</p>
          <EmailCode onVerified={setVerified} initialEmail={me.data?.user?.email} />
        </div>
      ) : (
        <form
          className="form review-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send(new FormData(event.currentTarget));
          }}
        >
          <p>
            Verified email <strong>{email}</strong>
          </p>
          <div className="fields">
            <label>
              Full name
              <input name="fullName" autoComplete="name" minLength={2} maxLength={120} required />
            </label>
            <label>
              Phone number
              <input name="phone" type="tel" autoComplete="tel" required />
            </label>
          </div>
          <label className="check">
            <input name="confirmed" type="checkbox" required /> I reviewed these items and agree to share my
            contact details with this supplier.
          </label>
          <Notice error>{error}</Notice>
          <div className="actions">
            <button type="submit" className="button" disabled={busy}>
              Send enquiry <ArrowRight size={16} />
            </button>
            {error && (
              <button
                className="button outline"
                type="button"
                onClick={() => retry(quote.lines.map(({ id, quantity }) => ({ id, quantity })))}
              >
                Refresh purchase list
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

export function Storefront() {
  const { slug = '' } = useParams();
  const { search: queryString } = useLocation();
  const openInChat = new URLSearchParams(queryString).get('assistant') === '1';
  const promptInput = useRef<HTMLInputElement>(null);
  const [page, setPage] = useState(0);
  const data = useApi<StorefrontData>(`/store/${slug}?page=${page}`);
  const catalogueReady = Boolean(data.data);
  const [mode, setMode] = useState<'search' | 'agent'>(openInChat ? 'agent' : 'search');
  const [prompt, setPrompt] = useState('');
  const [answer, setAnswer] = useState<AgentAnswer | null>(null);
  const [history, setHistory] = useState<{ id: string; prompt: string; answer: AgentAnswer }[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartNotice, setCartNotice] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  useEffect(() => {
    setThreadId(sessionStorage.getItem(`cm:${slug}:thread`));
    setHistory([]);
    setAnswer(null);
    setCart([]);
    setCartNotice('');
    setQuote(null);
    setPage(0);
  }, [slug]);
  useEffect(() => {
    if (openInChat && catalogueReady) promptInput.current?.focus();
  }, [openInChat, catalogueReady]);
  function openAssistant() {
    setMode('agent');
    setError('');
    promptInput.current?.focus();
  }
  function add(product: Product, quantity: number) {
    const selected = cart.find((item) => item.id === product.id);
    if (!selected && cart.length >= 8) {
      setCartNotice('Your list holds up to 8 products. Remove an item to add another.');
      return false;
    }
    const nextQuantity = (selected?.quantity ?? 0) + quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || nextQuantity > purchaseLimit(product)) {
      setCartNotice(`Check the quantity available for ${product.name}.`);
      return false;
    }
    setCart((previous) => {
      const next = { ...product, quantity: nextQuantity };
      return selected ? previous.map((item) => (item.id === product.id ? next : item)) : [...previous, next];
    });
    setCartNotice(`${product.name} added to your list.`);
    return true;
  }
  async function search(text: string) {
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<AgentAnswer>(`/store/${slug}/${mode}`, 'POST', {
        prompt: text,
        ...(mode === 'agent' && threadId ? { threadId } : {}),
      });
      if (mode === 'agent') {
        if (result.threadId) sessionStorage.setItem(`cm:${slug}:thread`, result.threadId);
        const id = crypto.randomUUID();
        setThreadId(result.threadId);
        setHistory((items) => [...items.slice(-5), { id, prompt: text, answer: result }]);
        setPrompt('');
      } else setAnswer(result);
    } catch (failure) {
      setError(uiError(failure));
    } finally {
      setBusy(false);
    }
  }
  async function select(products: Selection) {
    setBusy(true);
    setError('');
    try {
      const value = await api<{ quote: Quote }>(`/store/${slug}/quotes`, 'POST', { products });
      setQuote(value.quote);
      setTimeout(() => document.getElementById('enquiry-review')?.focus(), 50);
    } catch (failure) {
      setError(uiError(failure));
    } finally {
      setBusy(false);
    }
  }
  function renderAnswer(result: AgentAnswer) {
    return (
      <div className="stack">
        <div className="agent-caption">
          <Bot size={16} />
          {result.mode === 'simulated' ? 'Local simulation · rules-based' : 'Live model · verified catalogue data'}
        </div>
        {result.recommendation ? (
          <Recommendations result={result.recommendation} select={select} add={add} cart={cart} busy={busy} />
        ) : (
          <p>{result.message}</p>
        )}
        {result.products && <ProductTable products={result.products} add={add} cart={cart} chooseQuantity />}
        {result.validated && (
          <div className="panel">
            Verified total {formatPrice(result.validated.totalPaise)}
            {result.prepared && (
              <button
                className="button small"
                type="button"
                disabled={busy}
                onClick={() => result.prepared && select(result.prepared)}
              >
                Review selected items
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
  return (
    <>
      <Header>
        {!!cart.length && <a href="#purchase-list">Purchase list ({cart.length})</a>}
        <Link to="/customer/enquiries">My enquiries</Link>
        <AccountNav compact />
      </Header>
      <Page
        className="storefront"
        title={data.data?.store.name ?? 'Storefront'}
        description={data.data?.store.category}
        actions={
          data.data && (
            <span className="inventory-count">
              {data.data.store.productCount.toLocaleString('en-IN')} products
            </span>
          )
        }
      >
        <Notice error>{data.error}</Notice>
        {!data.data && !data.error && <Notice>Loading catalogue…</Notice>}
        {data.data && (
          <div className="store-layout">
            <section className="search-panel stack" aria-label="Find products">
              <div className="switcher">
                <button
                  type="button"
                  className={mode === 'search' ? 'active' : ''}
                  aria-pressed={mode === 'search'}
                  onClick={() => {
                    setMode('search');
                    setError('');
                  }}
                >
                  <Search size={16} /> Catalogue search
                </button>
                <button
                  type="button"
                  className={mode === 'agent' ? 'active' : ''}
                  aria-pressed={mode === 'agent'}
                  onClick={openAssistant}
                >
                  <Bot size={17} /> Shopping assistant
                </button>
              </div>
              <form
                className="search-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void search(prompt);
                }}
              >
                <label className="search-input">
                  <Search size={19} />
                  <input
                    ref={promptInput}
                    aria-label={mode === 'search' ? 'Search catalogue' : 'Message assistant'}
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                    required
                    maxLength={1200}
                    placeholder={mode === 'search' ? 'Product or SKU' : 'Tell the assistant what you want to buy'}
                  />
                </label>
                <button type="submit" className="button" disabled={busy}>
                  {busy ? 'Working…' : mode === 'search' ? 'Search' : 'Send message'} <ArrowRight size={16} />
                </button>
              </form>
              {(slug === 'sharma-electronics' || (mode === 'agent' && threadId)) && (
                <div className="actions search-examples">
                  {slug === 'sharma-electronics' && (
                    <>
                      <button
                        className="button outline small"
                        type="button"
                        onClick={() => setPrompt('laptop + mouse under ₹1,000')}
                      >
                        Laptop + mouse under ₹1,000
                      </button>
                      <button
                        className="button outline small"
                        type="button"
                        onClick={() =>
                          setPrompt(
                            'We want to buy 30 mice, 30 keyboards, 25 USB drives. Our monthly budget is ₹1,50,000.',
                          )
                        }
                      >
                        Plan a school computer lab
                      </button>
                    </>
                  )}
                  {mode === 'agent' && threadId && (
                    <button
                      className="button ghost small"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        sessionStorage.removeItem(`cm:${slug}:thread`);
                        setThreadId(null);
                        setHistory([]);
                        setError('');
                      }}
                    >
                      New conversation
                    </button>
                  )}
                </div>
              )}
              <Notice error>{error}</Notice>
            </section>
            <aside
              className={`purchase-rail ${cart.length ? 'has-items' : ''}`}
              aria-labelledby="purchase-heading"
              id="purchase-list"
            >
              <div className="spread">
                <h2 id="purchase-heading">Your purchase list</h2>
                <ShoppingBag size={19} aria-hidden="true" />
              </div>
              <span className="sr-only" role="status">
                {cartNotice}
              </span>
              {!cart.length ? (
                <p>Add products to review quantities and send an enquiry.</p>
              ) : (
                <>
                  <ul className="list purchase-lines">
                    {cart.map((item) => (
                      <li key={item.id}>
                        <strong>{item.name}</strong>
                        <div className="actions">
                          <input
                            aria-label={`Quantity for ${item.name}`}
                            className="quantity"
                            type="number"
                            step={1}
                            min={1}
                            max={purchaseLimit(item)}
                            value={item.quantity}
                            onChange={(event) => {
                              const quantity = Number(event.target.value);
                              if (Number.isInteger(quantity) && quantity >= 1 && quantity <= purchaseLimit(item))
                                setCart((items) =>
                                  items.map((entry) => (entry.id === item.id ? { ...entry, quantity } : entry)),
                                );
                            }}
                          />
                          <button
                            type="button"
                            className="button ghost small"
                            aria-label={`Remove ${item.name}`}
                            onClick={() => {
                              setCart((items) => items.filter((entry) => entry.id !== item.id));
                              setCartNotice(`${item.name} removed from your list.`);
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="spread purchase-total">
                    <span>Catalogue subtotal</span>
                    <strong>
                      {formatPrice(cart.reduce((sum, item) => sum + item.quantity * item.pricePaise, 0))}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="button"
                    onClick={() => select(cart.map(({ id, quantity }) => ({ id, quantity })))}
                    disabled={busy}
                  >
                    Review selected products
                  </button>
                </>
              )}
            </aside>
            <div className="store-content stack">
              {mode === 'agent' &&
                history.map((item) => (
                  <div className="chat-turn" key={item.id}>
                    <div className="user-bubble">{item.prompt}</div>
                    {renderAnswer(item.answer)}
                  </div>
                ))}
              {mode === 'search' && answer && renderAnswer(answer)}
              {quote && (
                <QuoteReview
                  key={quote.id}
                  quote={quote}
                  slug={slug}
                  close={() => setQuote(null)}
                  retry={select}
                />
              )}
              <section className="stack browse" aria-label="Browse catalogue">
                <h2>Browse catalogue</h2>
                {data.data.products.length ? (
                  <ProductTable products={data.data.products} add={add} cart={cart} />
                ) : (
                  <div className="panel empty">
                    <Package size={28} />
                    <h3>No products published yet</h3>
                  </div>
                )}
                {data.data.store.productCount > 24 && (
                  <div className="actions">
                    <button
                      type="button"
                      className="button outline small"
                      disabled={!page}
                      onClick={() => setPage(page - 1)}
                    >
                      Previous
                    </button>
                    <span>Page {page + 1}</span>
                    <button
                      type="button"
                      className="button outline small"
                      disabled={(page + 1) * 24 >= data.data.store.productCount}
                      onClick={() => setPage(page + 1)}
                    >
                      Next
                    </button>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </Page>
      {data.data && (
        <aside className="support-chat" aria-label="Storefront chat">
          <button type="button" className="button outline" onClick={openAssistant}>
            <MessageCircle size={17} aria-hidden="true" /> Chat with this storefront
          </button>
        </aside>
      )}
    </>
  );
}

export function CustomerEnquiries() {
  const [revision, setRevision] = useState(0);
  const state = useApi<{ enquiries: Enquiry[] }>('/customer/enquiries', revision);
  return (
    <>
      <Header />
      <Page title="My enquiries" description="Track enquiries and follow up after the supplier accepts.">
        {state.status === 401 ? (
          <div className="panel auth-panel">
            <EmailCode onVerified={() => setRevision((value) => value + 1)} />
          </div>
        ) : (
          <>
            <Notice error>{state.error}</Notice>
            {state.data && <EnquiryList entries={state.data.enquiries} />}
          </>
        )}
      </Page>
    </>
  );
}
