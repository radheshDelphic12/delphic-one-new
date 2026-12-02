const { toBlocks } = require('../src/modules/letters/letters.html');
const { letterPdf } = require('../src/modules/letters/letters.pdf');

// Letter PDFs: a table in the letter stays a table (the salary break-up), a paragraph inside a numbered point keeps its number,
// and the footer has room for every office's full address.
describe('letter text to PDF blocks', () => {
  test('a table written as Word / the editor writes it (paragraphs inside cells) is one table block with its rows and cells', () => {
    const blocks = toBlocks('<p>Hi</p><table><tbody><tr><td><p><strong>Component Category</strong></p></td><td><p><strong>Amount Per Year</strong></p></td></tr>'
      + '<tr><td><p>Basic (a)</p></td><td><p>50% of CTC</p></td></tr><tr><td>HRA (b)<br>taxable</td><td>20% of CTC</td></tr></tbody></table><p>After</p>');
    expect(blocks.map((b) => b.kind)).toEqual(['text', 'table', 'text']);
    const rows = blocks[1].rows.map((r) => r.map((c) => c.runs.map((x) => x.text).join('')));
    expect(rows).toEqual([['Component Category', 'Amount Per Year'], ['Basic (a)', '50% of CTC'], ['HRA (b)\ntaxable', '20% of CTC']]);
    expect(blocks[1].rows[0][0].runs[0].bold).toBe(true);
  });

  test('a paragraph inside a list item keeps the item number', () => {
    const blocks = toBlocks('<ol><li><p><strong>Probation:</strong> three months.</p></li><li><p>Hours</p></li></ol>');
    const items = blocks.filter((b) => b.kind === 'text');
    expect(items.map((b) => b.list && b.list.n)).toEqual([1, 2]);
    expect(items[0].runs.map((r) => r.text).join('')).toBe('Probation: three months.');
  });
});

describe('letter PDF', () => {
  test('long office addresses and a table still make a valid PDF', async () => {
    const offices = Array.from({ length: 5 }, (_, i) => ({ id: `o${i}`, name: `Office ${i + 1}`, address: 'A very long address line, Building name, Street, Area, City, State 400001, Country '.repeat(2) }));
    const buf = await letterPdf({
      kind: 'appointment', serial_number: 'X/1', issued_on: '2026-12-02', status: 'issued', recipient_name: 'R',
      body: '<p>Hi</p><table><tr><th>A</th><th>B</th></tr>' + '<tr><td>row</td><td>value</td></tr>'.repeat(60) + '</table>',
      letterhead: { legal_name: 'Co Pvt Ltd', office: offices[0], offices },
    }, { companyName: 'Co' });
    expect(buf.slice(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(3000);
  });
});
