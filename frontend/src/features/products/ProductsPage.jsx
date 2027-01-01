import { Layers, Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useBusiness } from '../../app/businessContext.js';
import { usePeriod } from '../../shared/lib/usePeriod.js';
import { Button } from '../../shared/ui/Button.jsx';
import { PageHeader } from '../../shared/ui/Card.jsx';
import { Tabs } from '../../shared/ui/Tabs.jsx';
import { DefectiveProducts } from '../records/DefectiveProducts.jsx';
import { DownloadButton } from '../records/DownloadButton.jsx';
import { SoldProducts } from '../records/SoldProducts.jsx';
import { ProductList } from './ProductList.jsx';
import { CsvImportModal, VariantMatrixModal } from './ProductToolsModal.jsx';

const VIEWS = [
  { value: 'products', label: 'All products' },
  { value: 'sold', label: 'Sold' },
  { value: 'defective', label: 'Defective' },
];
const DESCRIPTIONS = {
  products: 'Your catalog, prices and stock.',
  sold: 'What sold in the period. Cancelled, returned and refunded orders are left out, as in Analytics.',
  defective:
    'Items that came back damaged or faulty, damage customers reported, and stock you removed in Inventory with a reason such as “Damaged”.',
};

export default function ProductsPage() {
  const { business, role } = useBusiness();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [variantModal, setVariantModal] = useState(false);
  const [csvModal, setCsvModal] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const period = usePeriod();
  const canWrite = ['owner', 'manager'].includes(role);
  const view = (canWrite && VIEWS.find((v) => v.value === params.get('view'))?.value) || 'products';
  const refresh = () => setReloadKey((k) => k + 1);
  return (
    <>
      <PageHeader
        title="Products"
        desc={DESCRIPTIONS[view]}
        actions={
          canWrite ? (
            <>
              {view === 'products' && (
                <>
                  <Button size="sm" icon={<Layers />} onClick={() => setVariantModal(true)}>
                    Variants
                  </Button>
                  <Button size="sm" icon={<Upload />} onClick={() => setCsvModal(true)}>
                    Import CSV
                  </Button>
                  <DownloadButton kind="products" />
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Plus />}
                    onClick={() => setAdding((v) => !v)}
                  >
                    Add product
                  </Button>
                </>
              )}
              {view === 'sold' && (
                <>
                  <DownloadButton kind="sold-products" range={period.range} />
                  <DownloadButton kind="sales" range={period.range}>
                    Download every sale
                  </DownloadButton>
                </>
              )}
              {view === 'defective' && <DownloadButton kind="defects" range={period.range} />}
            </>
          ) : null
        }
      />
      {canWrite && (
        <Tabs
          className="mb-4"
          label="Product lists"
          options={VIEWS}
          value={view}
          onChange={(value) => {
            // The period stays when moving between the two dated lists.
            const next = new URLSearchParams(value === 'products' ? '' : params);
            next.delete('page');
            if (value !== 'products') next.set('view', value);
            setParams(next);
          }}
        />
      )}
      {view === 'products' && (
        <ProductList adding={adding} onAdded={() => setAdding(false)} reloadKey={reloadKey} />
      )}
      {view === 'sold' && <SoldProducts period={period} />}
      {view === 'defective' && <DefectiveProducts period={period} />}
      {canWrite && (
        <>
          <VariantMatrixModal
            open={variantModal}
            onClose={() => setVariantModal(false)}
            businessId={business.id}
            onCreated={refresh}
          />
          <CsvImportModal
            open={csvModal}
            onClose={() => setCsvModal(false)}
            businessId={business.id}
            onImported={refresh}
          />
        </>
      )}
    </>
  );
}
