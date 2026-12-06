import Papa from 'papaparse';
import readXlsx from 'read-excel-file/web-worker';

self.addEventListener('message', async (event: MessageEvent<File>) => {
  try {
    const file = event.data;
    if (file.size > 10 * 1024 * 1024) throw new Error('Choose a file under 10 MB.');
    if (/\.csv$/i.test(file.name)) {
      const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: 'greedy' });
      const error = parsed.errors.find((issue) => issue.code !== 'UndetectableDelimiter');
      if (error) throw new Error(`CSV row ${error.row ?? 0}: ${error.message}`);
      self.postMessage({ sheets: [{ name: file.name, data: parsed.data }] });
    } else if (/\.xlsx$/i.test(file.name)) {
      const workbook = await readXlsx(file);
      self.postMessage({ sheets: workbook.map(({ sheet, data }) => ({ name: sheet, data })) });
    } else throw new Error('Choose an Excel .xlsx or .csv file.');
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not read that file.' });
  }
});
