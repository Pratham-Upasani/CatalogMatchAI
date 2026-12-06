import { Notice, Page, PublicHeader, useApi } from './ui';

export default function Contact() {
  const { data, error } = useApi<{ name: string; email: string; phone: string }>('/contact');
  return (
    <>
      <PublicHeader />
      <Page title="Contact us" description="Help with your account, catalogue, or storefront.">
        {data && (data.name || data.email || data.phone) ? (
          <dl className="support-directory">
            {data.name && (
              <div>
                <dt>Name</dt>
                <dd>{data.name}</dd>
              </div>
            )}
            {data.email && (
              <div>
                <dt>Email</dt>
                <dd>{data.email}</dd>
              </div>
            )}
            {data.phone && (
              <div>
                <dt>Phone</dt>
                <dd>{data.phone}</dd>
              </div>
            )}
          </dl>
        ) : (
          <Notice error={!!error}>
            {data || error ? 'Support contact details are currently unavailable.' : 'Loading contact details…'}
          </Notice>
        )}
      </Page>
    </>
  );
}
