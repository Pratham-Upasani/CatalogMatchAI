import { strToU8, zipSync } from 'fflate';

const packageNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
const documentNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const spreadsheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export function twoSheetWorkbook() {
  const worksheet = (sku: string, title: string) => `<worksheet xmlns="${spreadsheetNamespace}"><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Item Code</t></is></c><c r="B1" t="inlineStr"><is><t>Item Name</t></is></c><c r="C1" t="inlineStr"><is><t>Unit Price</t></is></c><c r="D1" t="inlineStr"><is><t>Quantity</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>${sku}</t></is></c><c r="B2" t="inlineStr"><is><t>${title}</t></is></c><c r="C2"><v>135.50</v></c><c r="D2"><v>70</v></c></row>
    </sheetData></worksheet>`;
  const files = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': `<Relationships xmlns="${packageNamespace}"><Relationship Id="rId1" Type="${documentNamespace}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheetNamespace}" xmlns:r="${documentNamespace}"><sheets><sheet name="Ignore first" sheetId="1" r:id="rId1"/><sheet name="Published sheet" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageNamespace}"><Relationship Id="rId1" Type="${documentNamespace}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${documentNamespace}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': worksheet('INACTIVE', 'Do not publish'),
    'xl/worksheets/sheet2.xml': worksheet('XLSX-1', 'Excel Test Pack'),
  };
  return Buffer.from(
    zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(content)]))),
  );
}
