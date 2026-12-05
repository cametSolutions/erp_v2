import mongoose from "mongoose";
import { describe, expect, it } from "vitest";

import Sale from "../../Model/Sale.js";
import getNextTransactionSerialNumbers from "../../utils/getNextTransactionSerialNumbers.js";

const ids = {
  company: new mongoose.Types.ObjectId(),
  user: new mongoose.Types.ObjectId(),
  godown: new mongoose.Types.ObjectId(),
};

describe("Sale subtype foundation", () => {
  it("defaults normal Sales to sale with no document-level Godown", () => {
    const sale = new Sale({});

    expect(sale.voucher_type).toBe("sale");
    expect(sale.sale_type).toBe("sale");
    expect(sale.godown_id).toBeNull();
    expect(sale.validateSync(["godown_id"])).toBeUndefined();
  });

  it("requires a document-level Godown only for Van Sales", () => {
    const vanSale = new Sale({ sale_type: "van_sale" });

    expect(vanSale.validateSync(["godown_id"])?.errors.godown_id).toBeDefined();

    vanSale.godown_id = ids.godown;
    expect(vanSale.validateSync(["godown_id"])).toBeUndefined();
  });

  it("defines subtype-scoped serial indexes while preserving voucher and request identity indexes", () => {
    const indexes = Sale.schema.indexes();

    expect(indexes).toContainEqual([
      { cmp_id: 1, voucher_number: 1 },
      { unique: true },
    ]);
    expect(indexes).toContainEqual([
      { cmp_id: 1, request_id: 1 },
      {
        unique: true,
        partialFilterExpression: { request_id: { $type: "string" } },
      },
    ]);
    expect(indexes).toContainEqual([
      { cmp_id: 1, sale_type: 1, company_level_serial_number: 1 },
      { unique: true },
    ]);
    expect(indexes).toContainEqual([
      { cmp_id: 1, sale_type: 1, created_by: 1, user_level_serial_number: 1 },
      { unique: true },
    ]);
  });

  it("keeps sale and van_sale counter sequences independent", async () => {
    const saleSerials = await getNextTransactionSerialNumbers({
      cmpId: ids.company,
      transactionType: "sale",
      userId: ids.user,
    });
    const vanSaleSerials = await getNextTransactionSerialNumbers({
      cmpId: ids.company,
      transactionType: "van_sale",
      userId: ids.user,
    });
    const nextSaleSerials = await getNextTransactionSerialNumbers({
      cmpId: ids.company,
      transactionType: "sale",
      userId: ids.user,
    });

    expect(saleSerials).toEqual({ companyLevelSerialNumber: 1, userLevelSerialNumber: 1 });
    expect(vanSaleSerials).toEqual({ companyLevelSerialNumber: 1, userLevelSerialNumber: 1 });
    expect(nextSaleSerials).toEqual({ companyLevelSerialNumber: 2, userLevelSerialNumber: 2 });
  });
});
