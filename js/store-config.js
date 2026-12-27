// Only confirmed business information belongs here. Empty values are not published.
export const storeConfig = Object.freeze({
  name: '社區團購站',
  contactLabel: '',
  contactUrl: '',
  openingHours: '',
  pickupLocation: '',
  pickupPolicy: '',
  paymentPolicy: '網站預訂不需線上付款，請於到店取貨時支付現金。',
  changeAndCancellationPolicy: '',
  privacyNotice: '',
  faqs: []
});

export function missingStoreInformation() {
  const labels = { contactUrl: '客服聯絡方式', openingHours: '營業時間', pickupLocation: '取貨地點', pickupPolicy: '取貨說明', paymentPolicy: '付款說明', changeAndCancellationPolicy: '修改與取消規則', privacyNotice: '隱私與個資告知' };
  return Object.entries(labels).filter(([key]) => !storeConfig[key]).map(([, label]) => label);
}
