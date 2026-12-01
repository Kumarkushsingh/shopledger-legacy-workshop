'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const invoice = require('../lib/invoice');

// Stored line schema from routes/orders.js:47–54: HSN is present, gstRate is absent.
function item(id, hsn, price, qty) {
  return { id, sku: `REG-${id}`, name: `Synthetic item ${id}`, hsn, price, qty };
}

function order(items, coupon, money) {
  return {
    id: 9101, date: '15/06/2026', customer: 'Synthetic Customer', customerId: 902,
    paymentMode: 'cash', status: 'completed', items, coupon, ...money
  };
}

function monetaryFields(result) {
  return {
    subtotal: result.subtotal, discount: result.discount,
    tax: result.tax, total: result.total
  };
}

// Independent literal expectations; no pricing calls or persisted fixtures.
const cases = [
  { name: '5% HSN without gstRate', hsn: '1006', price: 100, qty: 2, coupon: '',
    expected: { subtotal: 200, discount: 0, tax: 10, total: 210 } },
  { name: '12% HSN without gstRate', hsn: '0405', price: 100, qty: 2, coupon: '',
    expected: { subtotal: 200, discount: 0, tax: 24, total: 224 } },
  // 1000 - 100 = 900; 900 × 18% = 162; total 1062.
  { name: 'SAVE10 before GST (discount and tax independently checked)',
    hsn: '0902', price: 250, qty: 4, coupon: 'SAVE10',
    expected: { subtotal: 1000, discount: 100, tax: 162, total: 1062 } },
  // min(2000 × 10%, 150) = 150; 1850 × 18% = 333; total 2183.
  { name: 'SAVE10 maximum discount of Rs. 150',
    hsn: '0902', price: 1000, qty: 2, coupon: 'SAVE10',
    expected: { subtotal: 2000, discount: 150, tax: 333, total: 2183 } },
  // 500 - 50 = 450; 450 × 18% = 81; total 531.
  { name: 'FLAT50 before GST', hsn: '0902', price: 125, qty: 4, coupon: 'FLAT50',
    expected: { subtotal: 500, discount: 50, tax: 81, total: 531 } }
];

for (const fixture of cases) {
  test(`Invoice calculates ${fixture.name}`, () => {
    const items = [item(101, fixture.hsn, fixture.price, fixture.qty)];
    assert.equal(Object.hasOwn(items[0], 'gstRate'), false);
    const saved = order(items, fixture.coupon, fixture.expected);
    // The object assertion checks discount and GST as separate monetary fields,
    // so a coincidentally correct grand total cannot hide either defect.
    assert.deepEqual(monetaryFields(invoice.computeInvoiceFigures(saved)), fixture.expected);
  });
}

function mixedOrder() {
  // Gross 200 / 200 / 600; discounts 20 / 20 / 60; taxable 180 / 180 / 540.
  // GST 9 + 21.60 + 97.20 = 127.80; total 900 + 127.80 = 1027.80.
  return order([
    item(101, '1006', 100, 2), item(102, '0405', 200, 1), item(103, '0902', 150, 4)
  ], 'SAVE10', { subtotal: 1000, discount: 100, tax: 127.8, total: 1027.8 });
}

test('Invoice calculates discounted mixed-rate aggregate amounts', () => {
  assert.deepEqual(monetaryFields(invoice.computeInvoiceFigures(mixedOrder())), {
    subtotal: 1000, discount: 100, tax: 127.8, total: 1027.8
  });
});

test('Invoice rows retain their HSN GST rates and post-discount line taxes', () => {
  // Existing public row fields are hsn, gstPercent, line (gross) and lineTax.
  const rows = invoice.computeInvoiceFigures(mixedOrder()).rows;
  assert.deepEqual(rows.map(row => ({
    hsn: row.hsn, gstPercent: row.gstPercent, line: row.line, lineTax: row.lineTax
  })), [
    { hsn: '1006', gstPercent: 5, line: 200, lineTax: 9 },
    { hsn: '0405', gstPercent: 12, line: 200, lineTax: 21.6 },
    { hsn: '0902', gstPercent: 18, line: 600, lineTax: 97.2 }
  ]);
});

test('Invoice splits discounted mixed-rate GST into CGST and SGST', () => {
  // 127.80 / 2 = 63.90 each.
  const result = invoice.computeInvoiceFigures(mixedOrder());
  assert.deepEqual({ cgst: result.cgst, sgst: result.sgst }, { cgst: 63.9, sgst: 63.9 });
});

function renderedMoney(html) {
  // Extract amounts using existing totals-table labels and cell structure.
  function amount(label) {
    const match = html.match(new RegExp(label + '</td><td[^>]*>-?₹([0-9.]+)'));
    assert.ok(match, `Rendered invoice must contain ${label}`);
    return Number(match[1]);
  }
  return {
    subtotal: amount('Gross Subtotal'), discount: amount('Coupon Discount \\(SAVE10\\)'),
    tax: amount('CGST \\+ SGST \\(Total GST\\)'), total: amount('Invoice Total')
  };
}

test('Rendered mixed-rate invoice displays correct monetary figures', () => {
  assert.deepEqual(renderedMoney(invoice.render(mixedOrder())), {
    subtotal: 1000, discount: 100, tax: 127.8, total: 1027.8
  });
});

test('Rendered consistent mixed-rate order has no false reconciliation notice', () => {
  const html = invoice.render(mixedOrder());
  assert.equal(html.includes('Accountant Reconciliation Notice:'), false,
    'Correctly stored total 1027.80 must not trigger a reconciliation warning');
});

function controlOrder() {
  // 125 × 4 = 500; no coupon; 500 × 18% = 90; total 590.
  return order([item(101, '0902', 125, 4)], '', {
    subtotal: 500, discount: 0, tax: 90, total: 590
  });
}

test('Rendered genuinely inconsistent stored order retains reconciliation notice', () => {
  const saved = controlOrder();
  saved.total = 600; // Deliberately wrong by Rs. 10; correct invoice total is 590.
  const html = invoice.render(saved);
  assert.equal(html.includes('Accountant Reconciliation Notice:'), true);
  assert.equal(html.includes('Invoice computed total (₹590.00)'), true);
  assert.equal(html.includes('Order Ledger recorded total (₹600.00)'), true);
  assert.equal(html.includes('by -₹10.00'), true);
});

test('Control: 18% HSN without a coupon retains matching totals and no notice', () => {
  const saved = controlOrder();
  const result = invoice.computeInvoiceFigures(saved);
  assert.deepEqual(monetaryFields(result), { subtotal: 500, discount: 0, tax: 90, total: 590 });
  assert.deepEqual({ cgst: result.cgst, sgst: result.sgst }, { cgst: 45, sgst: 45 });
  assert.deepEqual(result.rows.map(row => ({ gstPercent: row.gstPercent, lineTax: row.lineTax })), [
    { gstPercent: 18, lineTax: 90 }
  ]);
  assert.equal(invoice.render(saved).includes('Accountant Reconciliation Notice:'), false);
});
