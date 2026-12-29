export function outstandingBalance(total: number, amountPaid: number) {
  return Math.max(0, total - amountPaid);
}

export function hospitalityBarSalesTotal(barCash: number, barCashless: number, barExpenses: number, unpaidBar: number) {
  return barCash + barCashless + barExpenses + unpaidBar;
}

export function expectedCashAtClose(openingCash: number, cashPayments: number, cashExpenses: number) {
  return openingCash + cashPayments - cashExpenses;
}

export function closeoutVariance(declaredAmount: number | null, expectedAmount: number) {
  return declaredAmount === null ? null : declaredAmount - expectedAmount;
}
