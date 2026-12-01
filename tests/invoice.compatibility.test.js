'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const invoice = require('../lib/invoice');

function order(items, coupon = '') {
  return {
    id: 9201, date: '15/06/2026', customer: 'Synthetic Customer', customerId: 903,
    paymentMode: 'cash', status: 'completed', items, coupon,
    subtotal: 200, discount: 0, tax: 10, total: 210
  };
}

function item(overrides = {}) {
  return { id: 101, sku: 'SYN-101', name: 'Synthetic item', hsn: '1006', price: 100, qty: 2, ...overrides };
}

function money(result) {
  return { subtotal: result.subtotal, discount: result.discount, tax: result.tax, total: result.total };
}

test('Compatibility: calculation and rendering preserve frozen inputs and public fields', () => {
  const saved = order([item()]);
  const before = structuredClone(saved);
  Object.freeze(saved.items[0]);
  Object.freeze(saved.items);
  Object.freeze(saved);
  const result = invoice.computeInvoiceFigures(saved);
  assert.deepEqual(Object.keys(result).sort(), ['cgst', 'discount', 'rows', 'sgst', 'subtotal', 'tax', 'total']);
  assert.deepEqual(result.rows, [{
    name: 'Synthetic item', sku: 'SYN-101', hsn: '1006', qty: 2, price: 100,
    gstPercent: 5, line: 200, lineTax: 10
  }]);
  assert.deepEqual(money(result), { subtotal: 200, discount: 0, tax: 10, total: 210 });
  assert.match(invoice.render(saved), /Invoice Total<\/td><td class="r">₹210\.00<\/td>/);
  assert.deepEqual(saved, before);
});

test('Compatibility: explicit numeric percentage, decimal and zero GST override HSN', () => {
  for (const [gstRate, gstPercent, tax, total] of [[5, 5, 10, 210], [0.05, 5, 10, 210], [0, 0, 0, 200]]) {
    const result = invoice.computeInvoiceFigures(order([item({ hsn: '0902', gstRate })]));
    assert.deepEqual(money(result), { subtotal: 200, discount: 0, tax, total });
    assert.equal(result.rows[0].gstPercent, gstPercent);
    assert.equal(result.rows[0].lineTax, tax);
  }
});

test('Compatibility: unknown and absent HSN retain fallback GST and row placeholders', () => {
  for (const hsn of ['9999', undefined]) {
    const result = invoice.computeInvoiceFigures(order([item({ hsn, sku: undefined })]));
    assert.deepEqual(money(result), { subtotal: 200, discount: 0, tax: 36, total: 236 });
    assert.equal(result.rows[0].gstPercent, 18);
    assert.equal(result.rows[0].lineTax, 36);
    assert.equal(result.rows[0].hsn, hsn || '-');
    assert.equal(result.rows[0].sku, '-');
  }
});

test('Compatibility: discounted fractional amounts use checkout rounding and preserve gross', () => {
  // 19.99 × 3 = 59.97; WELCOME 5% = 3.00 rounded; taxable 56.97.
  // 56.97 × 12% = 6.84 rounded; total 63.81; split 3.42 / 3.42.
  const result = invoice.computeInvoiceFigures(order([item({ hsn: '0405', price: 19.99, qty: 3 })], 'WELCOME'));
  assert.deepEqual(money(result), { subtotal: 59.97, discount: 3, tax: 6.84, total: 63.81 });
  assert.deepEqual({ cgst: result.cgst, sgst: result.sgst }, { cgst: 3.42, sgst: 3.42 });
  assert.equal(result.rows[0].line, 59.97);
  assert.equal(result.rows[0].price, 19.99);
  assert.equal(result.rows[0].qty, 3);
  assert.equal(result.rows[0].lineTax, 6.84);
});

test('Compatibility: below-minimum, inactive and unknown coupons give no discount', () => {
  for (const [coupon, price, subtotal, tax, total] of [
    ['SAVE10', 100, 200, 10, 210],
    ['DIWALI20', 1000, 2000, 100, 2100],
    ['NOT-A-COUPON', 100, 200, 10, 210]
  ]) {
    const result = invoice.computeInvoiceFigures(order([item({ price })], coupon));
    assert.deepEqual(money(result), { subtotal, discount: 0, tax, total });
  }
});
