import { FileSpreadsheet, UploadCloud } from 'lucide-react';
import { useRef, useState } from 'react';
import { mappingSchema, normalizeProduct, type ProductField, productFields } from '../shared/domain';
import { suggestMapping } from '../shared/imports';
import { api, ApiError, type Catalogue, uiError } from './api';
import { Notice } from './ui';

type Sheet = { name: string; data: unknown[][] };
const labels: Record<ProductField, string> = {
  name: 'Product name',
  sku: 'SKU',
  price: 'Unit price (INR)',
  stock: 'Stock',
  category: 'Category',
  variant: 'Variant',
  specs: 'Specifications',
};
const text = (value: unknown) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : value == null ? '' : String(value);

export function Importer({ catalogues, changed }: { catalogues: Catalogue[]; changed: () => void }) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheet, setSheet] = useState(0);
  const [mapping, setMapping] = useState<Partial<Record<ProductField, number>>>({});
  const [target, setTarget] = useState('new');
  const [catalogueName, setCatalogueName] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [draft, setDraft] = useState<{ id: string } | null>(null);
  const [suggestionMode, setSuggestionMode] = useState('');
  const selectionVersion = useRef(0);
  const selected = sheets[sheet];
  const header = selected?.data[0]?.map(text) ?? [];
  const rows = selected?.data.slice(1) ?? [];
  const columns = header.map((name, position) => ({
    name: name || `Column ${position + 1}`,
    position,
    key: `${sheet}:column:${position}`,
  }));
  const preview = rows.slice(0, 3).map((row, position) => ({ row, key: `${sheet}:row:${position + 2}` }));
  function reset() {
    setDraft(null);
    setConfirmed(false);
    setError('');
    setStatus('');
  }
  async function selectSheet(list: Sheet[], index: number) {
    const selectedVersion = ++selectionVersion.current;
    reset();
    setSheet(index);
    const headers = list[index]?.data[0]?.map(text) ?? [];
    setMapping(suggestMapping(headers));
    setSuggestionMode('Header matching');
    if (!headers.length || headers.length > 100 || list[index].data.length > 20_001) {
      setError('Choose a sheet with headers, at most 100 columns and at most 20,000 products.');
      return;
    }
    try {
      const suggestion = await api<{ mapping: Partial<Record<ProductField, number>>; mode: string }>(
        '/seller/import-mapping',
        'POST',
        { headers: headers.map((value) => value.slice(0, 120)) },
      );
      if (selectionVersion.current === selectedVersion) {
        setMapping(suggestion.mapping);
        setSuggestionMode(suggestion.mode);
      }
    } catch {
      /* Header matching remains available offline. */
    }
  }
  function chooseFile(file?: File) {
    if (!file) return;
    selectionVersion.current++;
    reset();
    setSheets([]);
    setBusy(true);
    setCatalogueName(file.name.replace(/\.(csv|xlsx)$/i, ''));
    const worker = new Worker(new URL('./file.worker.ts', import.meta.url), { type: 'module' });
    const timer = window.setTimeout(() => {
      worker.terminate();
      setBusy(false);
      setError('File parsing timed out. Try a smaller file.');
    }, 20_000);
    worker.onmessage = (event: MessageEvent<{ sheets?: Sheet[]; error?: string }>) => {
      window.clearTimeout(timer);
      worker.terminate();
      setBusy(false);
      if (!event.data.sheets?.length) {
        setError(event.data.error ?? 'No sheets found.');
        return;
      }
      setSheets(event.data.sheets);
      void selectSheet(event.data.sheets, 0);
    };
    worker.onerror = () => {
      window.clearTimeout(timer);
      worker.terminate();
      setBusy(false);
      setError('File parsing failed.');
    };
    worker.postMessage(file);
  }
  async function publish() {
    setError('');
    setStatus('');
    const mapped = mappingSchema.safeParse(mapping);
    if (!confirmed || !mapped.success || !rows.length || header.length > 100 || rows.length > 20_000) {
      setError('Choose and confirm the product name, price and stock columns on a valid sheet.');
      return;
    }
    setBusy(true);
    try {
      const identities = new Set<string>();
      const problems: string[] = [];
      const values = rows.map((row, index) => {
        const value = Object.fromEntries(
          Object.entries(mapped.data).map(([field, col]) => [field, text(row[col])]),
        );
        try {
          const product = normalizeProduct(value);
          if (identities.has(product.identity)) throw new Error('Duplicate product SKU or name and variant.');
          identities.add(product.identity);
        } catch (failure) {
          if (problems.length < 12) problems.push(`Row ${index + 2}. ${uiError(failure)}`);
        }
        return value;
      });
      if (problems.length) throw new Error(problems.join('\n'));
      let upload = draft;
      if (!upload) {
        const catalogueId =
          target === 'new'
            ? (await api<{ id: string }>('/seller/catalogues', 'POST', { name: catalogueName })).id
            : target;
        if (target === 'new') {
          setTarget(catalogueId);
          changed();
        }
        upload = await api<{ id: string }>('/seller/imports', 'POST', {
          catalogueId,
          expected: values.length,
          mapping: mapped.data,
          confirmed: true,
        });
        setDraft(upload);
      }
      for (let offset = 0; offset < values.length; offset += 40) {
        setStatus(
          `Uploading ${Math.min(offset + 40, values.length).toLocaleString()} of ${values.length.toLocaleString()} products…`,
        );
        await api(`/seller/imports/${upload.id}/rows`, 'PUT', { offset, rows: values.slice(offset, offset + 40) });
      }
      await api(`/seller/imports/${upload.id}/publish`, 'POST', {});
      reset();
      setSheets([]);
      setTarget('new');
      setStatus(`${values.length.toLocaleString()} ${values.length === 1 ? 'product' : 'products'} published.`);
      changed();
    } catch (failure) {
      const details =
        failure instanceof ApiError && Array.isArray(failure.details)
          ? failure.details.map((detail) => `Row ${detail.row}. ${detail.message}`).join('\n')
          : '';
      setError([uiError(failure), details].filter(Boolean).join('\n'));
      setStatus('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel stack catalogue-import">
      <div className="section-title">
        <FileSpreadsheet size={22} />
        <h2>Import a catalogue</h2>
      </div>
      <label className="upload">
        <UploadCloud size={22} /> Select Excel or CSV
        <input
          type="file"
          accept=".xlsx,.csv"
          disabled={busy}
          onChange={(event) => chooseFile(event.target.files?.[0])}
        />
      </label>
      {selected && (
        <>
          <div className="fields">
            {sheets.length > 1 && (
              <label>
                Worksheet
                <select
                  value={sheet}
                  onChange={(event) => {
                    void selectSheet(sheets, Number(event.target.value));
                  }}
                >
                  {sheets.map((item, index) => (
                    <option value={index} key={item.name}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Import destination
              <select
                disabled={busy}
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
                  reset();
                }}
              >
                <option value="new">Create a catalogue</option>
                {catalogues.map((item) => (
                  <option key={item.id} value={item.id}>
                    Replace {item.name}
                  </option>
                ))}
              </select>
            </label>
            {target === 'new' && (
              <label>
                Catalogue name
                <input
                  value={catalogueName}
                  maxLength={100}
                  onChange={(event) => setCatalogueName(event.target.value)}
                />
              </label>
            )}
          </div>
          <div>
            <h3>Confirm column mappings</h3>
            <p className="compact">
              {suggestionMode} suggested columns for {rows.length.toLocaleString()} product rows. Use the dropdowns
              to change a suggestion or select a missing column.
            </p>
          </div>
          <div className="fields map">
            {productFields.map((field) => (
              <label key={field}>
                {labels[field]}
                <select
                  disabled={busy}
                  value={mapping[field] ?? ''}
                  onChange={(event) => {
                    selectionVersion.current++;
                    setMapping({
                      ...mapping,
                      [field]: event.target.value === '' ? undefined : Number(event.target.value),
                    });
                    reset();
                  }}
                >
                  <option value="">Select column</option>
                  {columns.map((column) => (
                    <option value={column.position} key={column.key}>
                      {column.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {preview.length > 0 && (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {columns.slice(0, 8).map((column) => (
                      <th key={column.key}>{column.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.map(({ row, key }) => (
                    <tr key={key}>
                      {columns.slice(0, 8).map((column) => (
                        <td key={column.key}>{text(row[column.position])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(event) => {
                selectionVersion.current++;
                setConfirmed(event.target.checked);
              }}
            />{' '}
            I reviewed the mappings and want to publish these rows.
          </label>
          <button type="button" className="button" disabled={busy || !confirmed} onClick={publish}>
            Publish catalogue
          </button>
        </>
      )}
      <Notice error>{error}</Notice>
      <Notice>{status}</Notice>
    </section>
  );
}
