import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import request from "supertest";

import app from "../../app.js";
import ItemLedger from "../../Model/ItemLedger.js";
import Outstanding from "../../Model/outstandingShcema.js";
import PartyLedger from "../../Model/PartyLedger.js";
import Product from "../../Model/ProductSchema.js";
import { Godown } from "../../Model/ProductSubDetails.js";
import Sale from "../../Model/Sale.js";
import TransactionCounter from "../../Model/TransactionCounter.js";
import UserCompanyConfig from "../../Model/UserCompanyConfig.js";
import User from "../../Model/UserSchema.js";
import VoucherSeries from "../../Model/VoucherSeriesSchema.js";
import VoucherTimeline from "../../Model/VoucherTimeline.js";
import { cancelSale, createSale, getSaleById, updateSale } from "../../services/sale.service.js";
import { createTestCompany } from "../helpers/company.js";
import { createAccountGroup, createTestParty, setupIntegrationTestContext } from "../helpers/party.js";
import { loginAndGetAuthContext } from "../helpers/user.js";

async function setupVanSaleContext({ sameVoucherNumber = false } = {}) {
  const context = await setupIntegrationTestContext({
    loginAndGetAuthContext,
    createTestCompany,
    userOverrides: {
      userName: `Van Sale ${new mongoose.Types.ObjectId()}`,
      mobileNumber: `9${String(Date.now()).slice(-9)}`,
      email: `van-sale-${new mongoose.Types.ObjectId()}@example.com`,
    },
    companyOverrides: { state: "Kerala" },
  });
  const cmp_id = context.company._id;
  const accountGroup = await createAccountGroup({
    cmp_id,
    Primary_user_id: context.user._id,
    accountGroup_id: `van-sale-group-${new mongoose.Types.ObjectId()}`,
  });
  const party = await createTestParty({
    cmp_id,
    Primary_user_id: context.user._id,
    accountGroup: accountGroup._id,
    state: "Kerala",
  });
  const vanGodown = await Godown.create({
    godown: "Van One", godown_id: `van-${new mongoose.Types.ObjectId()}`,
    cmp_id, Primary_user_id: context.user._id,
  });
  const otherGodown = await Godown.create({
    godown: "Main Store", godown_id: `main-${new mongoose.Types.ObjectId()}`,
    cmp_id, Primary_user_id: context.user._id,
  });
  const vanRowId = new mongoose.Types.ObjectId();
  const otherRowId = new mongoose.Types.ObjectId();
  const product = await Product.create({
    product_name: "Van Sale Product",
    cmp_id,
    Primary_user_id: context.user._id,
    base_unit: "NOS",
    cgst: 9,
    sgst: 9,
    igst: 18,
    GodownList: [
      { _id: vanRowId, godown: vanGodown._id, balance_stock: 10 },
      { _id: otherRowId, godown: otherGodown._id, balance_stock: 10 },
    ],
  });
  const saleSeriesId = new mongoose.Types.ObjectId();
  const vanSaleSeriesId = new mongoose.Types.ObjectId();
  await VoucherSeries.updateOne(
    { cmp_id, voucherType: "sales" },
    { $push: { series: {
      _id: saleSeriesId, seriesName: "Sale", prefix: sameVoucherNumber ? "" : "SALE",
      widthOfNumericalPart: 3, currentNumber: 1,
    } } },
  );
  await VoucherSeries.updateOne(
    { cmp_id, voucherType: "vanSale" },
    { $push: { series: {
      _id: vanSaleSeriesId, seriesName: "Van Sale", prefix: sameVoucherNumber ? "" : "VAN",
      widthOfNumericalPart: 3, currentNumber: 1,
    } } },
  );
  return {
    context, party, product, vanGodown, otherGodown, vanRowId, otherRowId,
    saleSeriesId, vanSaleSeriesId,
  };
}

function requestBody(setup, { saleType = "sale", requestId = "sale-request", itemGodown, itemRow, documentGodown } = {}) {
  const isVanSale = saleType === "van_sale";
  return {
    request_id: requestId,
    sale_type: saleType,
    ...(isVanSale ? { godownId: String(documentGodown || setup.vanGodown._id) } : {}),
    selectedSeries: {
      _id: String(isVanSale ? setup.vanSaleSeriesId : setup.saleSeriesId),
    },
    transactionDate: "2026-10-15",
    partyId: String(setup.party._id),
    items: [{
      itemId: String(setup.product._id),
      godownId: String(itemGodown || setup.vanGodown._id),
      godownStockRowId: String(itemRow || setup.vanRowId),
      selectedUnit: "NOS",
      actualQty: 2,
      billedQty: 2,
      rate: 100,
      taxInclusive: false,
      discountType: "amount",
      discountValue: 0,
    }],
    additionalCharges: [],
  };
}

function requestContext(setup) {
  return { companyId: String(setup.context.company._id), user: setup.context.user };
}

async function assignVanGodown(setup) {
  await UserCompanyConfig.create({
    userId: setup.context.user._id,
    companyId: setup.context.company._id,
    vanGodownId: setup.vanGodown._id,
  });
}

async function createVanStaff(setup, suffix) {
  const staff = await User.create({
    userName: `Van Staff ${suffix}`,
    mobileNumber: `93100000${suffix}`,
    email: `van-staff-${suffix}@example.com`,
    password: "Password123",
    role: "staff",
    owner: setup.context.user._id,
  });
  await UserCompanyConfig.create({
    userId: staff._id,
    companyId: setup.context.company._id,
    vanGodownId: setup.vanGodown._id,
  });
  return {
    companyId: String(setup.context.company._id),
    user: {
      id: String(staff._id),
      role: "staff",
      owner: String(setup.context.user._id),
    },
    staff,
  };
}

function updateBody(setup, sale, overrides = {}) {
  return {
    transactionDate: "2026-10-16",
    partyId: String(setup.party._id),
    items: [{
      itemId: String(setup.product._id),
      godownId: String(setup.vanGodown._id),
      godownStockRowId: String(setup.vanRowId),
      _id: String(sale.items[0]._id),
      selectedUnit: "NOS",
      actualQty: 3,
      billedQty: 3,
      rate: 100,
      taxInclusive: false,
      discountType: "amount",
      discountValue: 0,
    }],
    additionalCharges: [],
    ...overrides,
  };
}

function saleApi(setup) {
  const authorization = `Bearer ${setup.context.token}`;
  return {
    get: (path) => request(app).get(path).set("Authorization", authorization),
    post: (path) => request(app).post(path).set("Authorization", authorization),
  };
}

describe("createSale Van Sale foundation", () => {
  it("requires the authenticated user's assigned Van Godown and matching document Godown", async () => {
    const setup = await setupVanSaleContext();
    const vanRequest = requestBody(setup, { saleType: "van_sale" });

    await expect(createSale(vanRequest, requestContext(setup))).rejects.toMatchObject({ statusCode: 403 });
    await assignVanGodown(setup);
    await expect(createSale(
      requestBody(setup, { saleType: "van_sale", documentGodown: setup.otherGodown._id }),
      requestContext(setup),
    )).rejects.toThrow("godownId must match the assigned Van Godown");
    expect(await Sale.countDocuments()).toBe(0);
  });

  it("rejects an item stock row outside the assigned Van without posting", async () => {
    const setup = await setupVanSaleContext();
    await assignVanGodown(setup);

    await expect(createSale(
      requestBody(setup, {
        saleType: "van_sale",
        itemGodown: setup.otherGodown._id,
        itemRow: setup.otherRowId,
      }),
      requestContext(setup),
    )).rejects.toThrow("Every Van Sale item must use the assigned Van Godown");
    await expect(createSale(
      requestBody(setup, {
        saleType: "van_sale",
        itemGodown: setup.vanGodown._id,
        itemRow: setup.otherRowId,
      }),
      requestContext(setup),
    )).rejects.toThrow("Stock row godown does not match godownId");
    expect(await Sale.countDocuments()).toBe(0);
    expect(await ItemLedger.countDocuments()).toBe(0);
    expect((await Product.findById(setup.product._id).lean()).GodownList[1].balance_stock).toBe(10);
  });

  it("posts Van Sales through the existing Sale flow with independent serial counters", async () => {
    const setup = await setupVanSaleContext();
    await assignVanGodown(setup);

    const normalSale = await createSale(
      requestBody(setup, { requestId: "normal-and-van-normal" }),
      requestContext(setup),
    );
    const vanSale = await createSale(
      requestBody(setup, { saleType: "van_sale", requestId: "normal-and-van-van" }),
      requestContext(setup),
    );

    expect(normalSale).toMatchObject({ voucher_type: "sale", sale_type: "sale", godown_id: null, company_level_serial_number: 1 });
    expect(vanSale).toMatchObject({ voucher_type: "sale", sale_type: "van_sale", company_level_serial_number: 1 });
    expect(String(vanSale.godown_id)).toBe(String(setup.vanGodown._id));
    expect(vanSale.items.every((item) => String(item.godown_id) === String(setup.vanGodown._id))).toBe(true);
    expect(await TransactionCounter.countDocuments({ cmp_id: setup.context.company._id, transaction_type: "sale" })).toBe(2);
    expect(await TransactionCounter.countDocuments({ cmp_id: setup.context.company._id, transaction_type: "van_sale" })).toBe(2);
    const timelines = await VoucherTimeline.find({
      voucher_id: { $in: [normalSale._id, vanSale._id] },
    }).lean();
    expect(timelines).toEqual(expect.arrayContaining([
      expect.objectContaining({ voucher_id: normalSale._id, voucher_type: "sale", sale_type: "sale" }),
      expect.objectContaining({ voucher_id: vanSale._id, voucher_type: "sale", sale_type: "van_sale" }),
    ]));
  });

  it("replays matching Van Sales and rejects request ID reuse across subtypes", async () => {
    const setup = await setupVanSaleContext();
    await assignVanGodown(setup);
    const requestId = "van-replay-request";
    const first = await createSale(
      requestBody(setup, { saleType: "van_sale", requestId }),
      requestContext(setup),
    );
    const replay = await createSale(
      requestBody(setup, { saleType: "van_sale", requestId }),
      requestContext(setup),
    );

    expect(String(replay._id)).toBe(String(first._id));
    expect(replay.idempotent_replay).toBe(true);
    await expect(createSale(
      requestBody(setup, { saleType: "sale", requestId }),
      requestContext(setup),
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(await Sale.countDocuments()).toBe(1);
  });

  it("recovers a committed Van Sale after reassignment without reposting stock or accounting", async () => {
    const setup = await setupVanSaleContext();
    await assignVanGodown(setup);
    const payload = requestBody(setup, { saleType: "van_sale", requestId: "van-lost-response" });
    const created = await createSale(payload, requestContext(setup));
    await UserCompanyConfig.updateOne(
      { userId: setup.context.user._id, companyId: setup.context.company._id },
      { $set: { vanGodownId: setup.otherGodown._id } },
    );

    const replay = await createSale(payload, requestContext(setup));
    const replayResponse = await saleApi(setup)
      .post("/api/sales")
      .query({ cmp_id: String(setup.context.company._id) })
      .send(payload);
    const lookup = await saleApi(setup)
      .get(`/api/sales/by-request-id/${payload.request_id}`)
      .query({ cmp_id: String(setup.context.company._id) });
    const verification = await saleApi(setup)
      .post(`/api/sales/by-request-id/${payload.request_id}/verify`)
      .query({ cmp_id: String(setup.context.company._id) })
      .send({ payload });

    expect(String(replay._id)).toBe(String(created._id));
    expect(replay.idempotent_replay).toBe(true);
    expect(replayResponse.status).toBe(200);
    expect(replayResponse.body).toMatchObject({
      idempotent_replay: true,
      data: { sale: { _id: String(created._id), sale_type: "van_sale" } },
    });
    expect(lookup.status).toBe(200);
    expect(lookup.body.data).toMatchObject({ transaction_type: "van_sale", sale_type: "van_sale" });
    expect(verification.status).toBe(200);
    expect(verification.body.data).toMatchObject({ outcome: "match", transaction_type: "van_sale", sale_type: "van_sale" });
    expect(await Sale.countDocuments()).toBe(1);
    expect(await ItemLedger.countDocuments()).toBe(1);
    expect((await Product.findById(setup.product._id).lean()).GodownList[0].balance_stock).toBe(8);

    await expect(createSale(
      requestBody(setup, { saleType: "van_sale", requestId: "van-new-after-reassignment" }),
      requestContext(setup),
    )).rejects.toThrow("godownId must match the assigned Van Godown");
  });

  it("treats changed Van subtype or document Godown as recovery conflicts", async () => {
    const setup = await setupVanSaleContext();
    await assignVanGodown(setup);
    const payload = requestBody(setup, { saleType: "van_sale", requestId: "van-fingerprint-fields" });
    await createSale(payload, requestContext(setup));

    const changedSubtype = await saleApi(setup)
      .post(`/api/sales/by-request-id/${payload.request_id}/verify`)
      .query({ cmp_id: String(setup.context.company._id) })
      .send({ payload: { ...payload, sale_type: "sale" } });
    const changedGodown = await saleApi(setup)
      .post(`/api/sales/by-request-id/${payload.request_id}/verify`)
      .query({ cmp_id: String(setup.context.company._id) })
      .send({ payload: { ...payload, godownId: String(setup.otherGodown._id) } });

    expect(changedSubtype.body.data.outcome).toBe("conflict");
    expect(changedGodown.body.data.outcome).toBe("conflict");
  });

  it("commits one posting for concurrent identical Van Sale requests", async () => {
    const setup = await setupVanSaleContext();
    await assignVanGodown(setup);
    const payload = requestBody(setup, { saleType: "van_sale", requestId: "van-concurrent-replay" });
    const [first, second] = await Promise.all([
      createSale(payload, requestContext(setup)),
      createSale(payload, requestContext(setup)),
    ]);

    expect(String(first._id)).toBe(String(second._id));
    expect(await Sale.countDocuments()).toBe(1);
    expect(await ItemLedger.countDocuments()).toBe(1);
    expect((await Product.findById(setup.product._id).lean()).GodownList[0].balance_stock).toBe(8);
  });

  it("rolls back the Van series and counter when company-wide voucher numbers collide", async () => {
    const setup = await setupVanSaleContext({ sameVoucherNumber: true });
    await assignVanGodown(setup);
    await createSale(requestBody(setup, { requestId: "collision-normal" }), requestContext(setup));

    await expect(createSale(
      requestBody(setup, { saleType: "van_sale", requestId: "collision-van" }),
      requestContext(setup),
    )).rejects.toMatchObject({ code: 11000 });

    const vanSeries = await VoucherSeries.findOne({ cmp_id: setup.context.company._id, voucherType: "vanSale" }).lean();
    const configuredSeries = vanSeries.series.find((series) => String(series._id) === String(setup.vanSaleSeriesId));
    expect(configuredSeries.currentNumber).toBe(1);
    expect(await TransactionCounter.countDocuments({ cmp_id: setup.context.company._id, transaction_type: "van_sale" })).toBe(0);
    expect(await Sale.countDocuments()).toBe(1);
  });

  it("uses the original Van Godown when staff edits and cancels after reassignment", async () => {
    const setup = await setupVanSaleContext();
    const staffRequest = await createVanStaff(setup, "01");
    const sale = await createSale(
      requestBody(setup, { saleType: "van_sale", requestId: "staff-reassignment" }),
      staffRequest,
    );
    await UserCompanyConfig.updateOne(
      { userId: staffRequest.staff._id, companyId: setup.context.company._id },
      { $set: { vanGodownId: setup.otherGodown._id } },
    );

    const detail = await getSaleById(
      sale._id,
      { cmp_id: setup.context.company._id },
      staffRequest,
    );
    expect(detail).toMatchObject({ sale_type: "van_sale", godown_name: "Van One" });

    const corrected = await updateSale(sale._id, updateBody(setup, sale), staffRequest);
    expect(String(corrected.godown_id)).toBe(String(setup.vanGodown._id));
    expect((await Product.findById(setup.product._id).lean()).GodownList[0].balance_stock).toBe(7);

    const cancelled = await cancelSale(sale._id, {}, staffRequest);
    expect(cancelled.status).toBe("cancelled");
    expect((await Product.findById(setup.product._id).lean()).GodownList[0].balance_stock).toBe(10);
    expect((await Product.findById(setup.product._id).lean()).GodownList[1].balance_stock).toBe(10);
    expect((await VoucherTimeline.findOne({ voucher_id: sale._id }).lean())
      .sale_type).toBe("van_sale");

    await UserCompanyConfig.updateOne(
      { userId: staffRequest.staff._id, companyId: setup.context.company._id },
      { $set: { vanGodownId: null } },
    );
    expect((await Sale.findById(sale._id).lean()).status).toBe("cancelled");
  });

  it("loads historical Van product stock rows after a Van allocation is reassigned", async () => {
    const setup = await setupVanSaleContext();
    await assignVanGodown(setup);
    const sale = await createSale(
      requestBody(setup, { saleType: "van_sale", requestId: "van-edit-products" }),
      requestContext(setup),
    );
    await UserCompanyConfig.updateOne(
      { userId: setup.context.user._id, companyId: setup.context.company._id },
      { $set: { vanGodownId: setup.otherGodown._id } },
    );

    const currentAllocation = await saleApi(setup)
      .get("/api/product")
      .query({
        cmp_id: String(setup.context.company._id),
        for_sale: "true",
        sale_type: "van_sale",
      })
      .expect(200);
    expect(currentAllocation.body.items[0].GodownList.map((row) => String(row._id)))
      .toEqual([String(setup.otherRowId)]);

    const historicalEdit = await saleApi(setup)
      .get("/api/product")
      .query({
        cmp_id: String(setup.context.company._id),
        for_sale: "true",
        sale_type: "van_sale",
        sale_id: String(sale._id),
      })
      .expect(200);
    expect(historicalEdit.body.items[0].GodownList.map((row) => String(row._id)))
      .toEqual([String(setup.vanRowId)]);

    const productDetail = await saleApi(setup)
      .get(`/api/product/${setup.product._id}`)
      .query({
        cmp_id: String(setup.context.company._id),
        sale_type: "van_sale",
        sale_id: String(sale._id),
      })
      .expect(200);
    expect(productDetail.body.GodownList.map((row) => String(row.godown)))
      .toEqual([String(setup.vanGodown._id)]);
  });

  it("rejects changed document or item Godowns and rolls back the attempted Van edit", async () => {
    const setup = await setupVanSaleContext();
    const staffRequest = await createVanStaff(setup, "02");
    const sale = await createSale(
      requestBody(setup, { saleType: "van_sale", requestId: "van-edit-godown" }),
      staffRequest,
    );

    await expect(updateSale(
      sale._id,
      updateBody(setup, sale, { godownId: String(setup.otherGodown._id) }),
      staffRequest,
    )).rejects.toThrow("Van Sale document Godown cannot be changed");
    await expect(updateSale(
      sale._id,
      updateBody(setup, sale, {
        items: [{ ...updateBody(setup, sale).items[0], godownId: String(setup.otherGodown._id), godownStockRowId: String(setup.otherRowId) }],
      }),
      staffRequest,
    )).rejects.toThrow("Every Van Sale item must use the original Van Godown");

    const persisted = await Sale.findById(sale._id).lean();
    expect(String(persisted.godown_id)).toBe(String(setup.vanGodown._id));
    expect(String(persisted.items[0].godown_id)).toBe(String(setup.vanGodown._id));
    expect((await Product.findById(setup.product._id).lean()).GodownList[0].balance_stock).toBe(8);
    expect((await ItemLedger.findOne({ voucher_id: sale._id }).lean()).status).toBe("active");
  });

  it("allows an admin to correct and cancel a staff Van Sale against its original Godown", async () => {
    const setup = await setupVanSaleContext();
    const staffRequest = await createVanStaff(setup, "03");
    const sale = await createSale(
      requestBody(setup, { saleType: "van_sale", requestId: "van-admin-correction" }),
      staffRequest,
    );
    await UserCompanyConfig.updateOne(
      { userId: staffRequest.staff._id, companyId: setup.context.company._id },
      { $set: { vanGodownId: setup.otherGodown._id } },
    );

    const corrected = await updateSale(sale._id, updateBody(setup, sale), requestContext(setup));
    expect(corrected).toMatchObject({ sale_type: "van_sale", voucher_type: "sale" });
    expect(String(corrected.godown_id)).toBe(String(setup.vanGodown._id));
    expect(String(corrected.series_id)).toBe(String(sale.series_id));
    expect(corrected.company_level_serial_number).toBe(sale.company_level_serial_number);
    expect(corrected.user_level_serial_number).toBe(sale.user_level_serial_number);
    expect((await Product.findById(setup.product._id).lean()).GodownList[0].balance_stock).toBe(7);
    expect((await PartyLedger.findOne({ voucher_id: sale._id, status: "active" }).lean()).amount)
      .toBe(corrected.totals.final_amount);
    expect(await VoucherTimeline.findOne({ voucher_id: sale._id }).lean())
      .toMatchObject({ voucher_type: "sale", sale_type: "van_sale", status: "active" });

    const cancelled = await cancelSale(corrected._id, {}, requestContext(setup));
    expect(cancelled.status).toBe("cancelled");
    expect((await Product.findById(setup.product._id).lean()).GodownList[0].balance_stock).toBe(10);
    expect((await ItemLedger.findOne({ voucher_id: sale._id }).lean()).status).toBe("cancelled");
    expect((await PartyLedger.findOne({ voucher_id: sale._id }).lean()).status).toBe("cancelled");
    expect((await Outstanding.findOne({ billId: String(sale._id) }).lean()).isCancelled).toBe(true);
    expect(await VoucherTimeline.findOne({ voucher_id: sale._id }).lean())
      .toMatchObject({ voucher_type: "sale", sale_type: "van_sale", status: "cancelled" });
  });
});
