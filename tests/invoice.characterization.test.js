'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../lib/pricing');
const invoice = require('../lib/invoice');

// Synthetic route-shaped line items: routes/orders.js:47–54 stores HSN, not gstRate.
// Only calculation/rendering modules are imported; no store, router, server or disk fixtures.
function item(id, hsn, price, qty) {
  return { id, sku: `TEST-${id}`, name: `Synthetic item ${id}`, hsn, price, qty };
}

function order(items, coupon, money) {
  return {
    id: 9001,
    date: '15/06/2026',
    customer: 'Synthetic Customer',
    customerId: 901,
    paymentMode: 'cash',
    status: 'completed',
    items,
    coupon,
    ...money
  };
}

// Expectations are independent literal amounts, with hand calculations below each case.
function assertMoney(actual, expected) {
  assert.deepEqual({
    subtotal: actual.subtotal,
    discount: actual.discount,
    tax: actual.tax,
    total: actual.total
  }, expected);
}

function assertSplit(actual, cgst, sgst) {
  assert.equal(actual.cgst, cgst);
  assert.equal(actual.sgst, sgst);
}

for (const { hsn, percent, gst, total } of [
  { hsn: '1006', percent: 5, gst: 10, total: 210 },
  { hsn: '0405', percent: 12, gst: 24, total: 224 },
  { hsn: '0902', percent: 18, gst: 36, total: 236 }
]) {
  test(`Checkout uses ${percent}% HSN GST without a coupon`, () => {
    // 100 × 2 = 200; GST = 200 × 5% / 12% / 18% = 10 / 24 / 36.
    const result = pricing.computeTotals([item(101, hsn, 100, 2)], '');
    assertMoney(result, { subtotal: 200, discount: 0, tax: gst, total });
    assert.equal(result.taxable, 200);
    assert.equal(result.lines.length, 1);
    assert.equal(result.lines[0].gstPercent, percent);
    assert.equal(result.lines[0].tax, gst);
  });
}

test('Checkout applies SAVE10 percentage discount before GST', () => {
  // 250 × 4 = 1000; discount 100; taxable 900; 18% GST 162; total 1062.
  const result = pricing.computeTotals([item(101, '0902', 250, 4)], 'SAVE10');
  assertMoney(result, { subtotal: 1000, discount: 100, tax: 162, total: 1062 });
  assert.equal(result.taxable, 900);
  assert.equal(result.lines[0].discount, 100);
  assert.equal(result.lines[0].taxable, 900);
  assertSplit(result, 81, 81);
});

test('Checkout caps SAVE10 at Rs. 150 before calculating GST', () => {
  // 1000 × 2 = 2000; raw discount 200 capped at 150; 1850 × 5% = 92.50.
  const result = pricing.computeTotals([item(101, '1006', 1000, 2)], 'SAVE10');
  assertMoney(result, { subtotal: 2000, discount: 150, tax: 92.5, total: 1942.5 });
  assert.equal(result.taxable, 1850);
  assertSplit(result, 46.25, 46.25);
});

test('Checkout applies FLAT50 before GST', () => {
  // 125 × 4 = 500; discount 50; 450 × 18% = 81; total 531.
  const result = pricing.computeTotals([item(101, '0902', 125, 4)], 'FLAT50');
  assertMoney(result, { subtotal: 500, discount: 50, tax: 81, total: 531 });
  assert.equal(result.taxable, 450);
  assertSplit(result, 40.5, 40.5);
});

function mixedItems() {
  return [item(101, '1006', 100, 2), item(102, '0405', 200, 1), item(103, '0902', 150, 4)];
}

test('Checkout apportions a percentage discount across mixed GST slabs', () => {
  // Gross 200 + 200 + 600 = 1000; 10% discounts 20 + 20 + 60 = 100.
  // Taxable 180 / 180 / 540; GST 9 + 21.60 + 97.20 = 127.80; total 1027.80.
  const result = pricing.computeTotals(mixedItems(), 'SAVE10');
  assertMoney(result, { subtotal: 1000, discount: 100, tax: 127.8, total: 1027.8 });
  assert.equal(result.taxable, 900);
  assert.deepEqual(result.lines.map(line => ({
    gstPercent: line.gstPercent, gross: line.gross, discount: line.discount,
    taxable: line.taxable, tax: line.tax, net: line.net
  })), [
    { gstPercent: 5, gross: 200, discount: 20, taxable: 180, tax: 9, net: 189 },
    { gstPercent: 12, gross: 200, discount: 20, taxable: 180, tax: 21.6, net: 201.6 },
    { gstPercent: 18, gross: 600, discount: 60, taxable: 540, tax: 97.2, net: 637.2 }
  ]);
  assertSplit(result, 63.9, 63.9);
});

for (const { hsn, percent, gst, total } of [
  { hsn: '1006', percent: 5, gst: 10, total: 210 },
  { hsn: '0405', percent: 12, gst: 24, total: 224 }
]) {
  test(`Invoice uses HSN ${hsn} without gstRate consistently with checkout`, () => {
    // Gross 200; HSN GST is 10 at 5% or 24 at 12%, not the fallback 18%.
    const items = [item(101, hsn, 100, 2)];
    assert.equal(Object.hasOwn(items[0], 'gstRate'), false);
    const saved = order(items, '', { subtotal: 200, discount: 0, tax: gst, total });
    assertMoney(pricing.computeTotals(items, ''), { subtotal: 200, discount: 0, tax: gst, total });
    const result = invoice.computeInvoiceFigures(saved);
    assertMoney(result, { subtotal: 200, discount: 0, tax: gst, total });
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].gstPercent, percent);
    assert.equal(result.rows[0].lineTax, gst);
    assertSplit(result, gst / 2, gst / 2);
  });
}

test('Invoice applies a flat discount before GST consistently with checkout', () => {
  // 500 - 50 = 450; 450 × 18% = 81; total 531.
  const items = [item(101, '0902', 125, 4)];
  const saved = order(items, 'FLAT50', { subtotal: 500, discount: 50, tax: 81, total: 531 });
  assertMoney(pricing.computeTotals(items, 'FLAT50'), { subtotal: 500, discount: 50, tax: 81, total: 531 });
  const result = invoice.computeInvoiceFigures(saved);
  assertMoney(result, { subtotal: 500, discount: 50, tax: 81, total: 531 });
  assertSplit(result, 40.5, 40.5);
});

test('Invoice enforces the SAVE10 cap and taxes the discounted subtotal', () => {
  // 2000 - capped discount 150 = 1850; 1850 × 18% = 333; total 2183.
  const items = [item(101, '0902', 1000, 2)];
  const saved = order(items, 'SAVE10', { subtotal: 2000, discount: 150, tax: 333, total: 2183 });
  assertMoney(pricing.computeTotals(items, 'SAVE10'), { subtotal: 2000, discount: 150, tax: 333, total: 2183 });
  const result = invoice.computeInvoiceFigures(saved);
  assertMoney(result, { subtotal: 2000, discount: 150, tax: 333, total: 2183 });
  assertSplit(result, 166.5, 166.5);
});

test('Mixed-rate stored checkout and invoice figures agree without a false notice', () => {
  // Discounted taxable values 180 / 180 / 540; GST 9 + 21.60 + 97.20 = 127.80.
  const saved = order(mixedItems(), 'SAVE10', {
    subtotal: 1000, discount: 100, tax: 127.8, total: 1027.8
  });
  assertMoney(pricing.computeTotals(saved.items, saved.coupon), {
    subtotal: 1000, discount: 100, tax: 127.8, total: 1027.8
  });
  const result = invoice.computeInvoiceFigures(saved);
  assertMoney(result, { subtotal: 1000, discount: 100, tax: 127.8, total: 1027.8 });
  assert.deepEqual(result.rows.map(row => row.lineTax), [9, 21.6, 97.2]);
  assertSplit(result, 63.9, 63.9);
  const html = invoice.render(saved);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice:/);
  assert.match(html, /Invoice Total<\/td><td class="r">₹1027\.80<\/td>/);
});

test('Control: checkout and invoice agree for 18% HSN with no coupon', () => {
  // 125 × 4 = 500; no discount; 500 × 18% = 90; both totals 590.
  const items = [item(101, '0902', 125, 4)];
  const saved = order(items, '', { subtotal: 500, discount: 0, tax: 90, total: 590 });
  const checkout = pricing.computeTotals(items, '');
  const printed = invoice.computeInvoiceFigures(saved);
  assertMoney(checkout, { subtotal: 500, discount: 0, tax: 90, total: 590 });
  assertMoney(printed, { subtotal: 500, discount: 0, tax: 90, total: 590 });
  assertSplit(checkout, 45, 45);
  assertSplit(printed, 45, 45);
  assert.doesNotMatch(invoice.render(saved), /Accountant Reconciliation Notice:/);
});
