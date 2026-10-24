import { CodeError, type CodeValue as V } from "@killer-sb/domain/code";
import { LocalRepository } from "./index";
const invoiceKey = (
  repo: LocalRepository,
  bot: string,
  payload: string,
  currency: string,
  amount: number,
) =>
  repo.privateLookup(
    `invoice:${bot}:${JSON.stringify([payload, currency, amount])}`,
  );
export async function rememberCodeInvoice(
  repo: LocalRepository,
  botId: string,
  params: Record<string, V>,
): Promise<void> {
  if (!Array.isArray(params.prices) || !params.prices.length)
    throw new CodeError("Счёт должен содержать цены");
  let amount = 0;
  for (const row of params.prices) {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      !Number.isSafeInteger(row.amount)
    )
      throw new CodeError(
        "Цены Telegram задаются целыми минимальными единицами валюты",
      );
    amount += Number(row.amount);
  }
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new CodeError("Сумма счёта должна быть положительной");
  const payload = String(params.payload),
    currency = String(params.currency),
    id = invoiceKey(repo, botId, payload, currency, amount);
  await repo.db
    .prepare("INSERT OR IGNORE INTO telegram_invoices VALUES(?,?,?)")
    .run(
      id,
      botId,
      repo.encode({ payload, currency, amount }, `invoice:${id}`),
    );
}
export async function validCodeCheckout(
  repo: LocalRepository,
  botId: string,
  query: {
    invoice_payload?: unknown;
    currency?: unknown;
    total_amount?: unknown;
  },
): Promise<boolean> {
  if (
    typeof query.invoice_payload !== "string" ||
    typeof query.currency !== "string" ||
    typeof query.total_amount !== "number" ||
    !Number.isSafeInteger(query.total_amount) ||
    query.total_amount <= 0
  )
    return false;
  const id = invoiceKey(
    repo,
    botId,
    query.invoice_payload,
    query.currency,
    query.total_amount,
  );
  return Boolean(
    await repo.db
      .prepare(
        "SELECT 1 AS found FROM telegram_invoices WHERE id=? AND bot_id=?",
      )
      .get(id, botId),
  );
}
