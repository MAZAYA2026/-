import { DeferredPaymentRecord, Invoice } from "../types";

export interface InvoiceDeferredSummary {
  originalDeferred: number;
  paidDeferred: number;
  remainingDeferred: number;
  paidTotal: number;
  hasUnpaidDeferred: boolean;
  isDeferredSettled: boolean;
  payments: DeferredPaymentRecord[];
  lastPayment: DeferredPaymentRecord | null;
}

export function getInvoiceDeferredSummary(inv: Invoice): InvoiceDeferredSummary {
  const originalDeferred = Math.max(0, Number(inv.deferredAmount) || 0);
  const payments: DeferredPaymentRecord[] = Array.isArray(inv.deferredPayments)
    ? inv.deferredPayments.filter((p) => p && Number(p.amount) > 0)
    : [];

  const paidFromHistory = payments.reduce((sum, p) => sum + Math.max(0, Number(p.amount) || 0), 0);
  const paidDeferred = Math.max(paidFromHistory, Math.max(0, Number(inv.deferredPaidAmount) || 0));

  const remainingDeferred =
    originalDeferred > 0
      ? Math.max(0, Number((originalDeferred - paidDeferred).toFixed(2)))
      : 0;

  const totalAmount = Math.max(0, Number(inv.totalAmount) || 0);
  const paidTotal = Math.max(0, Number((totalAmount - remainingDeferred).toFixed(2)));
  const hasUnpaidDeferred = remainingDeferred > 0.009;
  const isDeferredSettled = originalDeferred > 0.009 && !hasUnpaidDeferred;
  const lastPayment = payments.length > 0 ? payments[payments.length - 1] : null;

  return {
    originalDeferred,
    paidDeferred,
    remainingDeferred,
    paidTotal,
    hasUnpaidDeferred,
    isDeferredSettled,
    payments,
    lastPayment,
  };
}

export function countUnpaidDeferredInvoices(invoices: Invoice[]): number {
  return invoices.filter((inv) => getInvoiceDeferredSummary(inv).hasUnpaidDeferred).length;
}
