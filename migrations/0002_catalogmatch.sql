CREATE TABLE stores (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE REFERENCES user(id),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  category TEXT NOT NULL,
  gstin TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  product_limit INTEGER NOT NULL CHECK(product_limit >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE admins (user_id TEXT PRIMARY KEY REFERENCES user(id));
CREATE TABLE entitlement_audit (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  actor_id TEXT NOT NULL REFERENCES admins(user_id),
  old_plan TEXT NOT NULL,
  new_plan TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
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
  confirmed_mapping TEXT NOT NULL CHECK(json_valid(confirmed_mapping)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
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
  price_paise INTEGER NOT NULL CHECK(price_paise BETWEEN 1 AND 100000000000),
  stock INTEGER NOT NULL CHECK(stock BETWEEN 0 AND 1000000000),
  search_terms TEXT NOT NULL,
  row_number INTEGER,
  PRIMARY KEY(store_id,id),
  UNIQUE(store_id,catalogue_id,revision,identity_key),
  UNIQUE(store_id,catalogue_id,revision,row_number),
  FOREIGN KEY(store_id,catalogue_id) REFERENCES catalogues(store_id,id) ON DELETE CASCADE
);
CREATE INDEX products_identity ON products(store_id,identity_key);
CREATE VIEW published_products AS
  SELECT p.* FROM products p JOIN catalogues c
  ON p.store_id=c.store_id AND p.catalogue_id=c.id AND p.revision=c.active_revision;

-- Tenant token is indexed as well as the descriptive terms. The relational join still
-- applies a store predicate and only exposes the currently published revision.
CREATE VIRTUAL TABLE product_search USING fts5(tenant, terms, product_id UNINDEXED);
CREATE TRIGGER product_index_insert AFTER INSERT ON products BEGIN
  INSERT INTO product_search(rowid,tenant,terms,product_id) VALUES (new.rowid,replace(new.store_id,'-',''),new.search_terms,new.id);
END;
CREATE TRIGGER product_index_delete AFTER DELETE ON products BEGIN
  DELETE FROM product_search WHERE rowid=old.rowid;
END;
CREATE TRIGGER product_index_update AFTER UPDATE OF search_terms ON products
WHEN old.search_terms <> new.search_terms BEGIN
  UPDATE product_search SET terms=new.search_terms WHERE rowid=old.rowid;
END;

CREATE TRIGGER check_product_insert BEFORE INSERT ON products
WHEN EXISTS (SELECT 1 FROM catalogues WHERE store_id=new.store_id AND id=new.catalogue_id AND active_revision=new.revision)
BEGIN
  SELECT RAISE(ABORT,'product_limit') WHERE
    (SELECT COUNT(*) FROM published_products WHERE store_id=new.store_id) >=
    (SELECT product_limit FROM stores WHERE id=new.store_id);
  SELECT RAISE(ABORT,'duplicate_product') WHERE EXISTS (
    SELECT 1 FROM published_products WHERE store_id=new.store_id AND identity_key=new.identity_key
  );
END;
CREATE TRIGGER check_product_update BEFORE UPDATE OF identity_key ON products
WHEN old.identity_key <> new.identity_key AND EXISTS (
  SELECT 1 FROM catalogues WHERE store_id=new.store_id AND id=new.catalogue_id AND active_revision=new.revision
) BEGIN
  SELECT RAISE(ABORT,'duplicate_product') WHERE EXISTS (
    SELECT 1 FROM published_products WHERE store_id=new.store_id AND identity_key=new.identity_key AND id<>new.id
  );
END;
CREATE TRIGGER check_revision_publish BEFORE UPDATE OF active_revision ON catalogues
WHEN new.active_revision <> old.active_revision BEGIN
  SELECT RAISE(ABORT,'product_limit') WHERE
    (SELECT COUNT(*) FROM published_products WHERE store_id=new.store_id AND catalogue_id<>new.id) +
    (SELECT COUNT(*) FROM products WHERE store_id=new.store_id AND catalogue_id=new.id AND revision=new.active_revision) >
    (SELECT product_limit FROM stores WHERE id=new.store_id);
  SELECT RAISE(ABORT,'duplicate_product') WHERE EXISTS (
    SELECT 1 FROM products draft JOIN published_products active
    ON active.store_id=draft.store_id AND active.identity_key=draft.identity_key
    WHERE draft.store_id=new.store_id AND draft.catalogue_id=new.id AND draft.revision=new.active_revision
    AND active.catalogue_id<>new.id
  );
END;
CREATE TRIGGER check_plan_change BEFORE UPDATE OF product_limit ON stores BEGIN
  SELECT RAISE(ABORT,'product_limit') WHERE new.product_limit <
    (SELECT COUNT(*) FROM published_products WHERE store_id=new.id);
END;

CREATE TABLE buyer_profiles (
  user_id TEXT PRIMARY KEY REFERENCES user(id),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL
);
CREATE TABLE quotes (
  store_id TEXT NOT NULL REFERENCES stores(id),
  id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  lines TEXT NOT NULL CHECK(json_valid(lines)),
  total_paise INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(store_id,id)
);
CREATE TABLE enquiries (
  store_id TEXT NOT NULL REFERENCES stores(id),
  id TEXT NOT NULL,
  quote_id TEXT NOT NULL,
  buyer_id TEXT NOT NULL REFERENCES user(id),
  buyer_name TEXT NOT NULL,
  buyer_phone TEXT NOT NULL,
  buyer_email TEXT NOT NULL,
  lines TEXT NOT NULL CHECK(json_valid(lines)),
  total_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY(store_id,id),
  UNIQUE(store_id,quote_id)
);
CREATE INDEX enquiries_buyer ON enquiries(buyer_id,created_at DESC);
CREATE INDEX enquiries_store ON enquiries(store_id,created_at DESC);

CREATE TABLE agent_threads (
  store_id TEXT NOT NULL REFERENCES stores(id),
  id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  memory TEXT NOT NULL CHECK(json_valid(memory)),
  version INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(store_id,id)
);
CREATE TABLE ai_counters (
  counter_key TEXT PRIMARY KEY,
  used INTEGER NOT NULL CHECK(used>=0),
  expires_at INTEGER NOT NULL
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
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(visitor_id,email)
);
