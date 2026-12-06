import { ArrowUpRight, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { formatPrice, plans } from '../shared/catalogue-display';
import type { Plan } from '../shared/domain';
import { SignOut } from './accounts';
import {
  api,
  type Catalogue,
  type Enquiry,
  type Me,
  type SellerProduct,
  type SellerSummary,
  uiError,
} from './api';
import { EnquiryList } from './enquiries';
import { ProductThumbnail } from './product-thumbnail';
import { Header, Notice, Page, useApi } from './ui';

const Importer = lazy(() => import('./importer').then(({ Importer }) => ({ default: Importer })));
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const maxImageBytes = 512 * 1024;

function ProductPhoto({ product, changed }: { product: SellerProduct; changed: () => void }) {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/seller/products/${product.id}/image`;

  async function changePhoto(file?: File) {
    setError('');
    setNotice('');
    if (file && !imageTypes.includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP image.');
      return;
    }
    if (file && file.size > maxImageBytes) {
      setError('Choose a photo no larger than 512 KiB.');
      return;
    }
    setBusy(true);
    try {
      await api(path, file ? 'PUT' : 'DELETE', file);
      changed();
      setNotice(file ? 'Product photo saved.' : 'Product photo removed.');
    } catch (failure) {
      setError(uiError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="photo-editor">
      <div className="actions">
        <ProductThumbnail imageUrl={product.imageUrl} />
        <label>
          Product photo
          <input
            type="file"
            accept={imageTypes.join(',')}
            disabled={busy}
            aria-describedby="product-photo-help"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void changePhoto(file);
            }}
          />
        </label>
        {product.imageUrl && (
          <button type="button" className="button ghost small" disabled={busy} onClick={() => void changePhoto()}>
            Remove photo
          </button>
        )}
      </div>
      <small id="product-photo-help">
        JPEG, PNG or WebP, up to 512 KiB. Photo changes are applied when uploaded.
      </small>
      <Notice error>{error}</Notice>
      <Notice>{busy ? 'Updating product photo…' : notice}</Notice>
    </div>
  );
}

function ProductEditor({
  product,
  catalogues,
  done,
  changed,
}: {
  product?: SellerProduct;
  catalogues: Catalogue[];
  done: () => void;
  changed: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const { catalogueId, ...fields } = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (product) await api(`/seller/products/${product.id}`, 'PATCH', fields);
      else await api('/seller/products', 'POST', { catalogueId, product: fields });
      done();
    } catch (failure) {
      setError(uiError(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel form" onSubmit={submit}>
      <h2 ref={heading} tabIndex={-1}>
        {product ? 'Edit product' : 'Add a product'}
      </h2>
      <div className="fields">
        <label>
          Product name
          <input name="name" required maxLength={180} defaultValue={product?.name} />
        </label>
        {!product && (
          <label>
            Catalogue
            <select name="catalogueId" required>
              {catalogues.map((catalogue) => (
                <option value={catalogue.id} key={catalogue.id}>
                  {catalogue.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          SKU
          <input name="sku" maxLength={80} defaultValue={product?.sku} />
        </label>
        <label>
          Unit price (INR)
          <input
            name="price"
            required
            inputMode="decimal"
            defaultValue={product ? product.pricePaise / 100 : ''}
          />
        </label>
        <label>
          Stock
          <input name="stock" required type="number" min={0} step={1} defaultValue={product?.stock} />
        </label>
        <label>
          Category
          <input name="category" maxLength={80} defaultValue={product?.category} />
        </label>
        <label>
          Variant
          <input name="variant" maxLength={100} defaultValue={product?.variant} />
        </label>
        <label>
          Specifications
          <input name="specs" maxLength={500} defaultValue={product?.specs} />
        </label>
      </div>
      {product && <ProductPhoto product={product} changed={changed} />}
      <Notice error>{error}</Notice>
      <div className="actions">
        <button type="submit" className="button" disabled={busy}>
          Save product
        </button>
        <button className="button ghost" type="button" onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Seller() {
  const navigate = useNavigate();
  const location = useLocation();
  const isEnquiries = location.pathname.endsWith('/enquiries');
  const [version, setVersion] = useState(0);
  const [edit, setEdit] = useState<SellerProduct | 'new' | null>(null);
  const [view, setView] = useState<'products' | 'import'>('products');
  const [importOpened, setImportOpened] = useState(false);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [newCatalogue, setNewCatalogue] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [linkNotice, setLinkNotice] = useState('');
  const summary = useApi<SellerSummary>('/seller/store', version);
  const id = summary.data?.store.id;
  const catalogues =
    useApi<{ catalogues: Catalogue[] }>(id && !isEnquiries ? '/seller/catalogues' : null, version).data
      ?.catalogues ?? [];
  const products =
    useApi<{ products: SellerProduct[] }>(
      id && !isEnquiries ? `/seller/products?page=${page}${filter ? `&catalogue=${filter}` : ''}` : null,
      version,
    ).data?.products ?? [];
  const enquiries = useApi<{ enquiries: Enquiry[] }>(id && isEnquiries ? '/seller/enquiries' : null, version);
  const changed = () => setVersion((value) => value + 1);
  async function mutate(operation: () => Promise<unknown>, message?: string) {
    setError('');
    setNotice('');
    try {
      await operation();
      changed();
      if (message) setNotice(message);
    } catch (failure) {
      setError(uiError(failure));
    }
  }
  if (summary.status === 401) return <Navigate to="/login" replace />;
  if (summary.status === 403) return <Navigate to="/seller/onboard" replace />;
  const data = summary.data;
  const share = data ? new URL(`/store/${data.store.slug}`, window.location.origin).href : '';
  return (
    <>
      <Header>
        <NavLink to="/seller" end>
          Dashboard
        </NavLink>
        <NavLink to="/seller/enquiries">Enquiries{data?.pending ? ` (${data.pending})` : ''}</NavLink>
        <SignOut onDone={() => navigate('/login')} />
      </Header>
      <Page
        className="workspace"
        title={isEnquiries ? 'Enquiries' : (data?.store.name ?? 'Business dashboard')}
        description={
          isEnquiries
            ? 'Review purchase requests from your storefront.'
            : data
              ? `${data.store.category} · ${data.store.owner_name}`
              : undefined
        }
      >
        <Notice error>{summary.error ?? error}</Notice>
        <Notice>{notice}</Notice>
        {!data && !summary.error && <Notice>Loading dashboard…</Notice>}
        {data &&
          (isEnquiries ? (
            <>
              <Notice error>{enquiries.error}</Notice>
              {enquiries.data && (
                <EnquiryList
                  entries={enquiries.data.enquiries}
                  review={(enquiryId, status) =>
                    mutate(() => api(`/seller/enquiries/${enquiryId}`, 'PATCH', { status }), `Enquiry ${status}.`)
                  }
                />
              )}
            </>
          ) : (
            <>
              <div className="workspace-summary">
                <div>
                  <span>Products published</span>
                  <strong>
                    {data.productCount.toLocaleString()} / {data.store.product_limit.toLocaleString()}
                  </strong>
                  <small>
                    {plans[data.store.plan].name} plan · <Link to="/plans">Compare plans</Link>
                  </small>
                </div>
                <div>
                  <span>Storefront link</span>
                  <Link className="store-link" to={`/store/${data.store.slug}`}>
                    {`/store/${data.store.slug}`} <ArrowUpRight size={15} />
                  </Link>
                  <button
                    type="button"
                    className="button outline small"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(share);
                        setLinkNotice('Storefront link copied.');
                      } catch {
                        setLinkNotice(share);
                      }
                    }}
                  >
                    <Copy size={15} /> Copy link
                  </button>
                  <Notice>{linkNotice}</Notice>
                </div>
              </div>
              <details className="panel details">
                <summary>Business details and today’s AI usage</summary>
                <p>
                  {data.store.phone}
                  {data.store.gstin && ` · GSTIN ${data.store.gstin}`}
                </p>
                <p>
                  {data.aiUsage.reduce((total, row) => total + row.turns, 0)} / {data.plan.dailyTurns} turns ·{' '}
                  {data.aiUsage
                    .reduce((total, row) => total + row.input_tokens + row.output_tokens, 0)
                    .toLocaleString()}{' '}
                  / {data.plan.dailyTokens.toLocaleString()} tokens
                </p>
                {data.aiUsage.map((row) => (
                  <p key={row.provider}>
                    {row.provider} · {row.model_calls} model calls · {row.estimated_calls} estimated usage records
                  </p>
                ))}
              </details>
              <div className="switcher">
                <button
                  type="button"
                  className={view === 'products' ? 'active' : ''}
                  aria-pressed={view === 'products'}
                  onClick={() => setView('products')}
                >
                  Catalogues & products
                </button>
                <button
                  type="button"
                  className={view === 'import' ? 'active' : ''}
                  aria-pressed={view === 'import'}
                  onClick={() => {
                    setImportOpened(true);
                    setView('import');
                  }}
                >
                  Import Excel or CSV
                </button>
              </div>
              {importOpened && (
                <div hidden={view !== 'import'}>
                  <Suspense fallback={<Notice>Loading importer…</Notice>}>
                    <Importer catalogues={catalogues} changed={changed} />
                  </Suspense>
                </div>
              )}
              {view === 'products' && (
                <div className="stack">
                  <section className="workspace-section stack">
                    <div className="spread">
                      <h2>Catalogues</h2>
                      <form
                        className="inline-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void mutate(async () => {
                            await api('/seller/catalogues', 'POST', { name: newCatalogue });
                            setNewCatalogue('');
                          }, 'Catalogue created.');
                        }}
                      >
                        <input
                          aria-label="New catalogue name"
                          placeholder="New catalogue name"
                          value={newCatalogue}
                          required
                          maxLength={100}
                          onChange={(event) => setNewCatalogue(event.target.value)}
                        />
                        <button type="submit" className="button small">
                          <Plus size={17} /> Create
                        </button>
                      </form>
                    </div>
                    {catalogues.length ? (
                      <ul className="list">
                        {catalogues.map((entry) => (
                          <li key={entry.id}>
                            <div>
                              <strong>{entry.name}</strong> <small>· {entry.productCount} products</small>
                            </div>
                            <div className="actions">
                              <button
                                type="button"
                                className="button ghost small"
                                aria-label={`Rename ${entry.name}`}
                                onClick={() => {
                                  const name = window.prompt('New catalogue name', entry.name);
                                  if (name?.trim())
                                    void mutate(() => api(`/seller/catalogues/${entry.id}`, 'PATCH', { name }));
                                }}
                              >
                                <Pencil size={16} />
                              </button>
                              <button
                                type="button"
                                className="button ghost small"
                                aria-label={`Delete ${entry.name}`}
                                onClick={() => {
                                  if (window.confirm(`Permanently delete ${entry.name} and its products?`)) {
                                    if (filter === entry.id) setFilter('');
                                    void mutate(() => api(`/seller/catalogues/${entry.id}`, 'DELETE'));
                                  }
                                }}
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>Create a catalogue or import a file to publish your first products.</p>
                    )}
                  </section>
                  {edit && (
                    <ProductEditor
                      key={edit === 'new' ? 'new' : edit.id}
                      product={
                        edit === 'new' ? undefined : (products.find((product) => product.id === edit.id) ?? edit)
                      }
                      catalogues={catalogues}
                      changed={changed}
                      done={() => {
                        setEdit(null);
                        changed();
                      }}
                    />
                  )}
                  <section className="workspace-section stack">
                    <div className="spread">
                      <h2>Products</h2>
                      <div className="actions">
                        <select
                          aria-label="Filter products by catalogue"
                          value={filter}
                          onChange={(event) => {
                            setFilter(event.target.value);
                            setPage(0);
                          }}
                        >
                          <option value="">All catalogues</option>
                          {catalogues.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="button small"
                          disabled={!catalogues.length}
                          onClick={() => setEdit('new')}
                        >
                          <Plus size={16} /> Add product
                        </button>
                      </div>
                    </div>
                    <div className="table-scroll">
                      <table className="workspace-table seller-products">
                        <thead>
                          <tr>
                            <th>Product</th>
                            <th>SKU</th>
                            <th>Unit price</th>
                            <th>Stock</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {products.map((product) => (
                            <tr key={product.id}>
                              <th scope="row">
                                <div className="product-identity">
                                  <ProductThumbnail imageUrl={product.imageUrl} />
                                  <div>
                                    <strong>{product.name}</strong>
                                    {product.variant && <small>{product.variant}</small>}
                                  </div>
                                </div>
                              </th>
                              <td className="sku">{product.sku || '—'}</td>
                              <td className="numeric">{formatPrice(product.pricePaise)}</td>
                              <td className={`numeric ${product.stock ? '' : 'out-of-stock'}`}>{product.stock}</td>
                              <td>
                                <div className="actions">
                                  <button
                                    type="button"
                                    className="button ghost small"
                                    aria-label={`Edit ${product.name}`}
                                    onClick={() => setEdit(product)}
                                  >
                                    <Pencil size={16} />
                                  </button>
                                  <button
                                    type="button"
                                    className="button ghost small"
                                    aria-label={`Delete ${product.name}`}
                                    onClick={() => {
                                      if (window.confirm(`Permanently delete ${product.name}?`))
                                        void mutate(() => api(`/seller/products/${product.id}`, 'DELETE'));
                                    }}
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {!products.length && <p>No products on this page.</p>}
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
                        disabled={products.length < 24}
                        onClick={() => setPage(page + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </section>
                </div>
              )}
            </>
          ))}
      </Page>
    </>
  );
}

type AdminStore = {
  id: string;
  slug: string;
  name: string;
  category: string;
  plan: Plan;
  product_count: number;
  product_limit: number;
  ai_turns: number;
  ai_tokens: number;
};
export function Admin() {
  const navigate = useNavigate();
  const me = useApi<Me>('/me');
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<{ id: string; error?: string }>();
  const [busy, setBusy] = useState<string | null>(null);
  const state = useApi<{ stores: AdminStore[] }>(me.data?.admin ? '/admin/stores' : null, revision);
  if (me.data && !me.data.user) return <Navigate to="/login" replace />;
  async function change(id: string, plan: Plan) {
    setBusy(id);
    setFeedback(undefined);
    try {
      await api(`/admin/stores/${id}/plan`, 'PATCH', { plan });
      setRevision((value) => value + 1);
      setFeedback({ id });
    } catch (failure) {
      setFeedback({ id, error: uiError(failure) });
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
      <Header>
        <SignOut onDone={() => navigate('/login', { replace: true })} />
      </Header>
      <Page
        title="Admin dashboard"
        description="Manage storefront plans and view today’s AI usage."
        className="workspace"
      >
        <Notice error>
          {(me.data && !me.data.admin && 'This account does not have admin access.') || me.error || state.error}
        </Notice>
        {((!me.data && !me.error) || (me.data?.admin && !state.data && !state.error)) && (
          <Notice>Loading storefronts…</Notice>
        )}
        {state.data && (
          <section className="workspace-section stack" aria-labelledby="admin-stores">
            <h2 id="admin-stores">Storefronts</h2>
            <Notice>Prototype plan assignments · payment collection is disabled</Notice>
            <div className="table-scroll">
              <table className="workspace-table admin-stores">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Products</th>
                    <th>AI turns</th>
                    <th>AI tokens</th>
                    <th>Assigned plan</th>
                  </tr>
                </thead>
                <tbody>
                  {state.data.stores.map((store) => (
                    <tr key={store.id}>
                      <th scope="row">
                        <Link to={`/store/${store.slug}`}>{store.name}</Link>
                        <small>{store.category}</small>
                      </th>
                      <td className="numeric">
                        {store.product_count} / {store.product_limit.toLocaleString()}
                      </td>
                      <td className="numeric">{store.ai_turns}</td>
                      <td className="numeric">{store.ai_tokens.toLocaleString()}</td>
                      <td>
                        <select
                          aria-label={`Plan for ${store.name}`}
                          value={store.plan}
                          disabled={busy !== null}
                          onChange={(event) => change(store.id, event.target.value as Plan)}
                        >
                          {Object.entries(plans).map(([key, plan]) => (
                            <option key={key} value={key}>
                              {plan.name}
                              {plan.price > 0 ? ` · ${formatPrice(plan.price * 100)}/mo` : ''}
                            </option>
                          ))}
                        </select>
                        {feedback?.id === store.id && (
                          <Notice error={!!feedback.error}>{feedback.error ?? 'Plan updated.'}</Notice>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {state.data.stores.length === 0 && <p>No storefronts have been created yet.</p>}
          </section>
        )}
      </Page>
    </>
  );
}
