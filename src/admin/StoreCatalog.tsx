import { AdminFilters } from './AdminFilters';
import { useState } from 'preact/hooks';
import { AdminLoading, AdminReadError } from './AdminReadState';
import type { AdminSession } from './api';
import type { StoreCategory, StoreProduct } from './storeCatalogTypes';
import { useAdminResource } from './useAdminResource';
import './store-catalog.css';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const categories: StoreCategory[] = ['Classes', 'Rentals', 'Uniforms & gear'];
type CatalogFilter = '' | 'in-stock' | 'unavailable' | 'needs-review';

function matchesAvailability({ pending, priceCents, stock }: StoreProduct, filter: CatalogFilter) {
  switch (filter) {
    case 'in-stock':
      return !pending && stock?.status === 'checked' && stock.available > 0;
    case 'unavailable':
      return !pending && stock?.status === 'checked' && stock.available === 0;
    case 'needs-review':
      return pending || priceCents === null || (stock !== null && stock.status !== 'checked');
    default:
      return true;
  }
}

function stockLabel({ stock }: StoreProduct) {
  if (!stock) return 'No Square listing';
  if (stock.status === 'checked') return stock.available ? `${stock.available} in stock` : 'Unavailable online';
  if (stock.status === 'unconfigured') return 'Square check off';
  if (stock.status === 'untracked') return 'Stock unknown';
  return 'Square stock unavailable';
}

export function StoreCatalog({ session, onUnauthorized }: { session: AdminSession; onUnauthorized: () => void }) {
  const [refresh, setRefresh] = useState(0);
  const [category, setCategory] = useState('');
  const [availability, setAvailability] = useState<CatalogFilter>('');
  const [search, setSearch] = useState('');
  const { data, failed, errorStatus } = useAdminResource<StoreProduct[]>('store-catalog', session, refresh, onUnauthorized, true);
  const retry = () => setRefresh((value) => value + 1);
  const query = search.trim().toLowerCase();
  const products = data?.filter((product) => (!category || category === product.category) &&
    product.name.toLowerCase().includes(query) && matchesAvailability(product, availability));
  return (
    <section aria-labelledby="admin-store-heading">
      <div class="mima-admin-section-heading">
        <h2 id="admin-store-heading">Square store catalog</h2>
        <button type="button" onClick={retry}>Refresh</button>
      </div>
      {failed && <AdminReadError label="store catalog" status={errorStatus} onRetry={retry} />}
      {products ? <>
        <AdminFilters active={Number(!!category) + Number(!!availability)} search={<label>Find a product <input type="search" value={search} onInput={(event) => setSearch(event.currentTarget.value)} /></label>}>
          <div class="mima-admin-filter-fields">
            <label>Category <select value={category} onChange={(event) => setCategory(event.currentTarget.value)}>
              <option value="">All products</option>
              {categories.map((item) => <option key={item}>{item}</option>)}
            </select></label>
            <label>Availability <select value={availability} onChange={(event) => setAvailability(event.currentTarget.value as CatalogFilter)}>
              <option value="">All availability</option>
              <option value="in-stock">In stock</option>
              <option value="unavailable">Unavailable online</option>
              <option value="needs-review">Needs review</option>
            </select></label>
          </div>
        </AdminFilters>
        {products.length ? <>
          <p role="status">{products.length} {products.length === 1 ? 'product' : 'products'}</p>
          <div class="mima-admin-store-grid">
            {products.map((product) => (
              <article class="mima-admin-panel" key={product.key} aria-label={product.name}>
                <h3>{product.name}</h3>
                <p>{product.category}</p>
                {product.pending ? <p>Pending setup</p> : <>
                  <p>{product.priceCents === null ? 'Price unavailable' : dollars.format(product.priceCents / 100)}
                    {product.priceSource === 'studio' && ' · Studio price'}</p>
                  <p>{stockLabel(product)}</p>
                </>}
              </article>
            ))}
          </div>
        </> : <p class="mima-admin-empty" role="status">No products match these filters.</p>}
      </> : !failed && <AdminLoading label="store catalog" />}
    </section>
  );
}
