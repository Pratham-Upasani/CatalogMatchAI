import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { Footer, Header, Landing, Page } from './ui';
import './styles.css';

const Accounts = lazy(() => import('./accounts').then(({ Accounts }) => ({ default: Accounts })));
const Seller = lazy(() => import('./dashboard').then(({ Seller }) => ({ default: Seller })));
const Admin = lazy(() => import('./dashboard').then(({ Admin }) => ({ default: Admin })));
const Contact = lazy(() => import('./contact'));
const Plans = lazy(() => import('./plans'));
const SupportChat = lazy(() => import('./support-chat'));
const Storefront = lazy(() => import('./storefront').then(({ Storefront }) => ({ default: Storefront })));
const CustomerEnquiries = lazy(() =>
  import('./storefront').then(({ CustomerEnquiries }) => ({ default: CustomerEnquiries })),
);

const root = document.getElementById('root');
if (!root) throw new Error('Page root is missing.');
createRoot(root).render(
  <BrowserRouter>
    <Suspense
      fallback={
        <>
          <Header />
          <main className="shell" role="status">
            Loading page…
          </main>
        </>
      }
    >
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/plans" element={<Plans />} />
        <Route path="/register" element={<Accounts key="signup" mode="signup" />} />
        <Route path="/login" element={<Accounts key="login" mode="login" />} />
        <Route path="/seller/onboard" element={<Accounts key="onboard" mode="onboard" />} />
        <Route path="/seller/*" element={<Seller />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/store/:slug" element={<Storefront />} />
        <Route path="/customer/enquiries" element={<CustomerEnquiries />} />
        <Route
          path="*"
          element={
            <>
              <Header />
              <Page title="Page not found">
                <Link className="button" to="/">
                  Back to home
                </Link>
              </Page>
            </>
          }
        />
      </Routes>
    </Suspense>
    <Suspense fallback={null}>
      <SupportChat />
    </Suspense>
    <Footer />
  </BrowserRouter>,
);
