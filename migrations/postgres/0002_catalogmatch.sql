CREATE TABLE stores (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE REFERENCES "user"(id),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  category TEXT NOT NULL,
  gstin TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  product_limit INTEGER NOT NULL CHECK(product_limit >= 0),
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM CURRENT_TIMESTAMP))::bigint)
);
CREATE TABLE admins (user_id TEXT PRIMARY KEY REFERENCES "user"(id));
CREATE TABLE entitlement_audit (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  actor_id TEXT NOT NULL REFERENCES admins(user_id),
  old_plan TEXT NOT NULL,
  new_plan TEXT NOT NULL,
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM CURRENT_TIMESTAMP))::bigint)
);
CREATE TABLE catalogues (
  store_id TEXT NOT NULL REFERENCES stores(id),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  active_revision TEXT NOT NULL,
  generation INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, id)
);
CREATE TABLE imports (
  store_id TEXT NOT NULL,
  id TEXT NOT NULL,
  catalogue_id TEXT NOT NULL,
  base_generation INTEGER NOT NULL,
  expected_rows INTEGER NOT NULL CHECK(expected_rows BETWEEN 1 AND 20000),
  confirmed_mapping JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')),
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM CURRENT_TIMESTAMP))::bigint),
  PRIMARY KEY(store_id, id),
  FOREIGN KEY(store_id,catalogue_id) REFERENCES catalogues(store_id,id) ON DELETE CASCADE
);
CREATE TABLE products (
  store_id TEXT NOT NULL,
  id TEXT NOT NULL,
  catalogue_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  identity_key TEXT NOT NULL,
  name TEXT NOT NULL,
  variant TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  specs TEXT NOT NULL DEFAULT '',
  price_paise BIGINT NOT NULL CHECK(price_paise BETWEEN 1 AND 100000000000),
  stock INTEGER NOT NULL CHECK(stock BETWEEN 0 AND 1000000000),
  search_terms TEXT NOT NULL,
  search_document tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, search_terms)) STORED,
  row_number INTEGER,
  PRIMARY KEY(store_id,id),
  UNIQUE(store_id,catalogue_id,revision,identity_key),
  UNIQUE(store_id,catalogue_id,revision,row_number),
  FOREIGN KEY(store_id,catalogue_id) REFERENCES catalogues(store_id,id) ON DELETE CASCADE
);
CREATE INDEX products_identity ON products(store_id,identity_key);
CREATE INDEX products_search ON products USING gin(search_document);
CREATE VIEW published_products AS
  SELECT p.* FROM products p JOIN catalogues c
  ON p.store_id=c.store_id AND p.catalogue_id=c.id AND p.revision=c.active_revision;

CREATE TABLE buyer_profiles (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL
);
CREATE TABLE quotes (
  store_id TEXT NOT NULL REFERENCES stores(id),
  id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  lines JSONB NOT NULL,
  total_paise BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY(store_id,id)
);
CREATE TABLE enquiries (
  store_id TEXT NOT NULL REFERENCES stores(id),
  id TEXT NOT NULL,
  quote_id TEXT NOT NULL,
  buyer_id TEXT NOT NULL REFERENCES "user"(id),
  buyer_name TEXT NOT NULL,
  buyer_phone TEXT NOT NULL,
  buyer_email TEXT NOT NULL,
  lines JSONB NOT NULL,
  total_paise BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined')),
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM CURRENT_TIMESTAMP))::bigint),
  PRIMARY KEY(store_id,id),
  UNIQUE(store_id,quote_id)
);
CREATE INDEX enquiries_buyer ON enquiries(buyer_id,created_at DESC);
CREATE INDEX enquiries_store ON enquiries(store_id,created_at DESC);

CREATE TABLE agent_threads (
  store_id TEXT NOT NULL REFERENCES stores(id),
  id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  memory JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY(store_id,id)
);
CREATE TABLE ai_counters (
  counter_key TEXT PRIMARY KEY,
  used INTEGER NOT NULL CHECK(used>=0),
  expires_at BIGINT NOT NULL
);
CREATE INDEX ai_counters_expiry ON ai_counters(expires_at);
CREATE TABLE ai_usage (
  store_id TEXT NOT NULL REFERENCES stores(id),
  day TEXT NOT NULL,
  provider TEXT NOT NULL,
  turns INTEGER NOT NULL DEFAULT 0,
  model_calls INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(store_id,day,provider)
);
CREATE TABLE local_inbox (
  visitor_id TEXT NOT NULL,
  email TEXT NOT NULL,
  code TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY(visitor_id,email)
);
CREATE TABLE product_images (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  identity_key TEXT NOT NULL,
  image_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK(content_type IN ('image/jpeg','image/png','image/webp')),
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 524288),
  PRIMARY KEY (store_id, identity_key),
  UNIQUE (store_id, image_id)
);

-- The application takes this store lock before changes that compete for the
-- same product allowance. Triggers preserve the rule for other writers too.
CREATE FUNCTION check_published_product() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  maximum INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM catalogues WHERE store_id = NEW.store_id AND id = NEW.catalogue_id
      AND active_revision = NEW.revision
  ) THEN
    RETURN NEW;
  END IF;
  SELECT product_limit INTO maximum FROM stores WHERE id = NEW.store_id FOR UPDATE;
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM published_products WHERE store_id = NEW.store_id) >= maximum THEN
    RAISE EXCEPTION 'product_limit' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM published_products
    WHERE store_id = NEW.store_id AND identity_key = NEW.identity_key AND id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'duplicate_product' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_published_product
BEFORE INSERT OR UPDATE OF identity_key ON products FOR EACH ROW EXECUTE FUNCTION check_published_product();

CREATE FUNCTION check_published_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  maximum INTEGER;
BEGIN
  SELECT product_limit INTO maximum FROM stores WHERE id = NEW.store_id FOR UPDATE;
  IF (
    (SELECT count(*) FROM published_products WHERE store_id = NEW.store_id AND catalogue_id <> NEW.id) +
    (SELECT count(*) FROM products WHERE store_id = NEW.store_id AND catalogue_id = NEW.id AND revision = NEW.active_revision)
  ) > maximum THEN
    RAISE EXCEPTION 'product_limit' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM products draft JOIN published_products active
      ON active.store_id = draft.store_id AND active.identity_key = draft.identity_key
    WHERE draft.store_id = NEW.store_id AND draft.catalogue_id = NEW.id AND draft.revision = NEW.active_revision
      AND active.catalogue_id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'duplicate_product' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_published_revision
BEFORE UPDATE OF active_revision ON catalogues FOR EACH ROW
WHEN (OLD.active_revision IS DISTINCT FROM NEW.active_revision) EXECUTE FUNCTION check_published_revision();

CREATE FUNCTION check_plan_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.product_limit < (SELECT count(*) FROM published_products WHERE store_id = NEW.id) THEN
    RAISE EXCEPTION 'product_limit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_plan_change
BEFORE UPDATE OF product_limit ON stores FOR EACH ROW EXECUTE FUNCTION check_plan_change();
