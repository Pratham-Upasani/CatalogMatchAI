import { ArrowRight } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api, type Me, uiError } from './api';

export function useApi<T>(path: string | null, revision = 0) {
  const [state, setState] = useState<{ path?: string; data?: T; error?: string; status?: number }>({});
  useEffect(() => {
    if (!path) return;
    let active = true;
    void api<T>(path).then(
      (data) => {
        if (active) setState({ path, data });
      },
      (error) => {
        if (active) setState({ path, error: uiError(error), status: error.status });
      },
    );
    return () => {
      active = false;
    };
  }, [path, revision]);
  return state.path === path ? state : {};
}

export function Brand() {
  return (
    <Link className="brand" to="/" aria-label="CatalogMatchAI home">
      <img className="brand-mark" src="/catalogmatch-mark.svg" alt="" width={32} height={32} />
      <span>
        CatalogMatch<strong>AI</strong>
      </span>
    </Link>
  );
}
export function accountDestination(account: Me) {
  if (account.admin) return '/admin';
  if (account.store) return '/seller';
  return account.businessAccount ? '/seller/onboard' : null;
}

type AccountState = ReturnType<typeof useApi<Me>>;

export function AccountNav({ compact = false, session }: { compact?: boolean; session?: AccountState }) {
  const fetched = useApi<Me>(session ? null : '/me');
  const account = session ?? fetched;
  const destination = account.data && accountDestination(account.data);
  if (destination) {
    return <Link to={destination}>{destination === '/seller/onboard' ? 'Finish setup' : 'Dashboard'}</Link>;
  }
  if (!account.data && !account.error) return null;
  return (
    <>
      <Link to="/login">Login</Link>
      {!compact && (
        <Link className="button small" to="/register">
          Create a storefront <ArrowRight size={16} />
        </Link>
      )}
    </>
  );
}

export function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="top">
      <div className="top-inner">
        <Brand />
        <nav aria-label="Main navigation">{children ?? <AccountNav />}</nav>
      </div>
    </header>
  );
}

export function PublicHeader({ session }: { session?: AccountState }) {
  return (
    <Header>
      <NavLink to="/plans">Plans</NavLink>
      <NavLink to="/contact">Contact</NavLink>
      <AccountNav compact session={session} />
    </Header>
  );
}
export function Notice({ children, error = false }: { children?: ReactNode; error?: boolean }) {
  return children ? (
    <div role={error ? 'alert' : 'status'} className={`notice ${error ? 'error' : ''}`}>
      {children}
    </div>
  ) : null;
}
export function Page({
  children,
  title,
  description,
  actions,
  className = '',
}: {
  children: ReactNode;
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <main className={`shell ${className}`}>
      <div className="page-title">
        <div>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </main>
  );
}
export function Footer() {
  return (
    <footer className="footer">
      <Brand />
      <nav aria-label="Footer navigation">
        <Link to="/plans">Plans</Link>
        <Link to="/contact">Contact us</Link>
      </nav>
    </footer>
  );
}

export function Landing() {
  const account = useApi<Me>('/me');
  const store = account.data?.store;
  return (
    <>
      <PublicHeader session={account} />
      <main className="landing">
        {store ? (
          <div className="hero">
            <h1>Manage your storefront</h1>
            <dl className="storefront-overview">
              <div>
                <dt>Owner</dt>
                <dd>{store.ownerName}</dd>
              </div>
              <div>
                <dt>Business name</dt>
                <dd>{store.name}</dd>
              </div>
              <div>
                <dt>Catalogues</dt>
                <dd>{store.catalogueCount.toLocaleString('en-IN')}</dd>
              </div>
            </dl>
            <Link className="button hero-action" to="/seller">
              Manage storefront <ArrowRight size={17} />
            </Link>
          </div>
        ) : account.data ? (
          <>
            <div className="hero">
              <h1>Browse your supplier’s catalogue</h1>
              <p>
                Open the link your supplier shares to browse products and check stock without an account. Share
                your details when you send an enquiry.
              </p>
            </div>
            <section className="supplier-note" aria-labelledby="supplier-note-title">
              <h2 id="supplier-note-title">For suppliers</h2>
              <div>
                <p>Turn your Excel or CSV price list into a storefront you can share with buyers.</p>
                <Link className="button hero-action" to="/register">
                  Create a storefront <ArrowRight size={17} />
                </Link>
              </div>
            </section>
          </>
        ) : (
          <div className="hero">
            <Notice error={Boolean(account.error)}>
              {account.error ? 'Could not load your account. Refresh to try again.' : 'Loading…'}
            </Notice>
          </div>
        )}
      </main>
    </>
  );
}
