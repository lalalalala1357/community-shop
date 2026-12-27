import test from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp, GeoPoint } from 'firebase-admin/firestore';
import { cartInput, distributeDiscount, refundableMinor, couponDiscount, cashOnly, profileInput, profileReady, cartTotal } from '../../functions/src/retail-core.js';
import { pack, unpack } from '../../functions/src/backup-codec.js';
const fail = fn => assert.throws(fn);
test('cash-only validates money, cart quantities and duplicates', () => {
  assert.equal(cashOnly(), '現金'); fail(() => cashOnly('card'));
  for (const lines of [[], [{productId:'p',quantity:0}], [{productId:'p',quantity:1},{productId:'p',quantity:2}], [{productId:'../p',quantity:1}]]) fail(() => cartInput({lines}));
});
test('proportional coupons and sequential partial refunds conserve every cent', () => {
  for (let n=1;n<100;n++) {
    const rows = distributeDiscount([{subtotalMinor:n,quantity:3},{subtotalMinor:n*2,quantity:7}],n);
    assert.equal(rows.reduce((s,r)=>s+r.discountMinor,0),n);
    for (const row of rows) { let refunded=0; for(let i=0;i<row.quantity;i++) refunded+=refundableMinor(row,i,1); assert.equal(refunded,row.totalMinor); }
  }
  const free=distributeDiscount([{subtotalMinor:0}],0);assert.equal(free[0].totalMinor,0);
  fail(()=>refundableMinor({quantity:1,totalMinor:10},1,1));
});
test('member coupons require a verified email and enforce validity and caps', () => {
  const at=new Date('2026-12-26'), coupon={enabled:true,memberOnly:true,kind:'percent',value:2500,expiresAt:'2027-01-01',usageLimit:1,usedCount:0};
  fail(()=>couponDiscount(coupon,101,at,{uid:'m',token:{}}));
  assert.equal(couponDiscount(coupon,101,at,{uid:'m',token:{email_verified:true}}),25);
  fail(()=>couponDiscount({...coupon,usedCount:1},101,at,{uid:'m',token:{email_verified:true}}));
});
test('store settings reject active links and retain fixed cash policy', () => {
  for(const contactUrl of ['javascript:alert(1)','https://','https://user:pass@example.test','tel:alert(1)']) fail(()=>profileInput({contactUrl}));
  assert.equal(profileReady(profileInput({})),false);
  assert.match(profileInput({contactUrl:'https://example.test',paymentPolicy:'card'}).paymentPolicy,/現金/);
});
test('cart totals reject inconsistent stored financial data', () => {
  const order={totalAmount:0.03,items:[{quantity:3,unitPriceMinor:2,subtotalMinor:6,discountMinor:3,totalMinor:3}]};
  assert.equal(cartTotal(order),0.03);fail(()=>cartTotal({...order,totalAmount:0.04}));
});
test('backup codec preserves nanoseconds, reference targets, maps, bytes and geography', () => {
  const ref={path:'products/p',firestore:{},isEqual(){}};
  const value={time:new Timestamp(1700000000,123456789),bytes:Buffer.from([0,255]),point:new GeoPoint(25,121),ref, nested:[null,true,NaN,Infinity,{tag:['map']} ]};
  const copy=unpack(pack(value),{doc:path=>({target:true,path})});
  assert.equal(copy.time.nanoseconds,123456789);assert.deepEqual(copy.bytes,value.bytes);assert.equal(copy.point.latitude,25);assert.deepEqual(copy.ref,{target:true,path:'products/p'});assert.ok(Number.isNaN(copy.nested[2]));
  fail(()=>unpack(['map',[['__proto__',['value','pollution']]]],{}));
});
