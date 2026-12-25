// Customer charges in paise. Internal AC costs are entered manually.
module.exports = function bookingPayable(b) {
  const electricity = b.startReading != null && b.endReading != null
    ? Math.max(0, b.endReading - b.startReading) * 20 : 0;
  const total = (b.amount || 0) + electricity + (b.acHours || 0) * 3500 +
    (b.decorCost || 0) + (b.extraBenefits || []).reduce((s, x) => s + x.amount, 0);
  return Math.max(0, Math.round((total - (b.discount || 0)) * 100));
};
