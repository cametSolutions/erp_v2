import request from "supertest";
import mongoose from "mongoose";

import app from "../../app.js";
import Company from "../../Model/CompanySchema.js";
import Product from "../../Model/ProductSchema.js";
import { Brand } from "../../Model/ProductSubDetails.js";
import Party from "../../Model/partySchema.js";
import User from "../../Model/UserSchema.js";
import UserCompanyConfig from "../../Model/UserCompanyConfig.js";
import PrintConfiguration from "../../Model/PrintConfiguration.js";
import SaleOrder from "../../Model/SaleOrder.js";
import { buildCompanyPayload } from "../helpers/company.js";
import { createAccountGroup, createTestParty } from "../helpers/party.js";
import { loginAndGetAuthContext } from "../helpers/user.js";

async function createAdmin(number) {
  return loginAndGetAuthContext({ userOverrides: {
    userName: `Scoped Admin ${number}`,
    mobileNumber: `90300000${number}`,
    email: `scoped-admin-${number}@example.com`,
  } });
}

async function createStaff(owner, number) {
  const user = await User.create({
    userName: `Scoped Staff ${number}`,
    mobileNumber: `90400000${number}`,
    password: "Password123",
    role: "staff",
    owner,
  });
  const login = await request(app).post("/api/auth/Login").send({
    identifier: user.mobileNumber,
    password: "Password123",
  });
  return { user, token: login.body.token };
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

async function company(owner, name) {
  return Company.create({ ...buildCompanyPayload({ name }), owner });
}

const listPaths = [
  "/api/product",
  "/api/product/offline-master",
  "/api/product/brands",
  "/api/product/categories",
  "/api/product/subcategories",
  "/api/account-group",
  "/api/subgroup",
  "/api/price-levels",
  "/api/additional-charges",
];

describe("owner-scoped company APIs", () => {
  it("allows admins and allocated staff, but denies unallocated, revoked and cross-owner company lists", async () => {
    const admin = await createAdmin("11");
    const otherAdmin = await createAdmin("12");
    const staff = await createStaff(admin.user._id, "11");
    const first = await company(admin.user._id, "Scoped first");
    const second = await company(admin.user._id, "Scoped second");
    const foreign = await company(otherAdmin.user._id, "Scoped foreign");
    const firstGroup = await createAccountGroup({ cmp_id: first._id, Primary_user_id: admin.user._id, accountGroup: "First group", accountGroup_id: "scoped-first" });
    await createAccountGroup({ cmp_id: second._id, Primary_user_id: admin.user._id, accountGroup: "Second group", accountGroup_id: "scoped-second" });
    const firstBrand = await Brand.create({ cmp_id: first._id, Primary_user_id: admin.user._id, brand: "First brand", brand_id: "scoped-first" });
    await Brand.create({ cmp_id: second._id, Primary_user_id: admin.user._id, brand: "Second brand", brand_id: "scoped-second" });

    for (const path of listPaths) {
      expect((await request(app).get(path).query({ cmp_id: String(first._id) }).set(auth(admin.token))).status).toBe(200);
      expect((await request(app).get(path).query({ cmp_id: String(first._id) }).set(auth(staff.token))).status).toBe(403);
    }

    await UserCompanyConfig.create({ userId: staff.user._id, companyId: first._id });
    const groups = await request(app).get("/api/account-group").query({ cmp_id: String(first._id) }).set(auth(staff.token));
    const brands = await request(app).get("/api/product/brands").query({ cmp_id: String(first._id) }).set(auth(staff.token));
    expect(groups.body.map((item) => item._id)).toEqual([String(firstGroup._id)]);
    expect(brands.body.items.map((item) => item._id)).toEqual([String(firstBrand._id)]);
    for (const path of listPaths) {
      expect((await request(app).get(path).query({ cmp_id: String(first._id) }).set(auth(staff.token))).status).toBe(200);
      expect((await request(app).get(path).query({ cmp_id: String(second._id) }).set(auth(staff.token))).status).toBe(403);
      expect((await request(app).get(path).query({ cmp_id: String(foreign._id) }).set(auth(staff.token))).status).toBe(403);
    }

    // A malformed allocation must not override the company's real owner.
    await UserCompanyConfig.create({ userId: staff.user._id, companyId: foreign._id });
    expect((await request(app).get("/api/product/brands").query({ cmp_id: String(foreign._id) }).set(auth(staff.token))).status).toBe(403);

    await UserCompanyConfig.deleteOne({ userId: staff.user._id, companyId: first._id });
    for (const path of listPaths) {
      expect((await request(app).get(path).query({ cmp_id: String(first._id) }).set(auth(staff.token))).status).toBe(403);
    }
  });

  it("checks stored company IDs for product details and party detail, update and delete", async () => {
    const admin = await createAdmin("13");
    const staff = await createStaff(admin.user._id, "13");
    const first = await company(admin.user._id, "Record first");
    const second = await company(admin.user._id, "Record second");
    const foreignAdmin = await createAdmin("14");
    const foreign = await company(foreignAdmin.user._id, "Record foreign");
    await UserCompanyConfig.create({ userId: staff.user._id, companyId: first._id });

    const group = await createAccountGroup({ cmp_id: second._id, Primary_user_id: admin.user._id });
    const party = await createTestParty({ cmp_id: second._id, Primary_user_id: admin.user._id, accountGroup: group._id });
    const product = await Product.create({
      cmp_id: second._id, Primary_user_id: admin.user._id,
      product_name: "Second company product", product_master_id: "record-second-product", base_unit: "Nos",
    });
    const foreignProduct = await Product.create({
      cmp_id: foreign._id, Primary_user_id: foreignAdmin.user._id,
      product_name: "Foreign product", product_master_id: "record-foreign-product", base_unit: "Nos",
    });

    const productDetail = (token, id, cmpId) => request(app).get(`/api/product/${id}`).query({ cmp_id: String(cmpId) }).set(auth(token));
    expect((await productDetail(staff.token, product._id, first._id)).status).toBe(403);
    expect((await productDetail(admin.token, product._id, first._id)).status).toBe(400);
    expect((await productDetail(admin.token, product._id, second._id)).status).toBe(200);
    expect((await productDetail(admin.token, foreignProduct._id, first._id)).status).toBe(404);

    expect((await request(app).get(`/api/party/${party._id}`).set(auth(staff.token))).status).toBe(403);
    expect((await request(app).delete(`/api/party/${party._id}`).set(auth(staff.token))).status).toBe(403);
    expect((await request(app).put(`/api/party/${party._id}`).query({ cmp_id: String(first._id) }).set(auth(staff.token))
      .send({ partyName: "Changed", accountGroup: String(group._id) })).status).toBe(403);
    expect((await request(app).put(`/api/party/${party._id}`).query({ cmp_id: String(first._id) }).set(auth(admin.token))
      .send({ partyName: "Changed", accountGroup: String(group._id) })).status).toBe(400);
    expect((await Party.findById(party._id)).partyName).toBe(party.partyName);
    expect((await request(app).get(`/api/party/${party._id}`).set(auth(admin.token))).status).toBe(200);
    expect((await request(app).get(`/api/party/${party._id}`).query({ cmp_id: String(first._id) }).set(auth(admin.token))).status).toBe(400);
    expect((await request(app).delete(`/api/party/${party._id}`).query({ cmp_id: String(first._id) }).set(auth(admin.token))).status).toBe(400);
    expect((await request(app).get(`/api/party/${party._id}`).set(auth(foreignAdmin.token))).status).toBe(404);

    await UserCompanyConfig.create({ userId: staff.user._id, companyId: second._id });
    expect((await productDetail(staff.token, product._id, second._id)).status).toBe(200);
    expect((await request(app).get(`/api/party/${party._id}`).set(auth(staff.token))).status).toBe(200);
    await UserCompanyConfig.deleteOne({ userId: staff.user._id, companyId: second._id });
    expect((await request(app).get(`/api/party/${party._id}`).set(auth(staff.token))).status).toBe(403);
  });

  it("protects print configuration reads and writes, including conflicting company IDs", async () => {
    const admin = await createAdmin("15");
    const staff = await createStaff(admin.user._id, "15");
    const first = await company(admin.user._id, "Print first");
    const second = await company(admin.user._id, "Print second");
    const path = `/api/print-config/${first._id}/sale_order`;

    expect((await request(app).get(path).set(auth(staff.token))).status).toBe(403);
    expect((await request(app).patch(path).set(auth(staff.token)).send({ print_title: "Blocked" })).status).toBe(403);
    expect((await request(app).get(path).set(auth(admin.token))).status).toBe(200);
    expect((await request(app).get(path).query({ cmp_id: String(second._id) }).set(auth(admin.token))).status).toBe(400);
    await UserCompanyConfig.create({ userId: staff.user._id, companyId: first._id });
    const update = await request(app).patch(path).set(auth(staff.token)).send({ print_title: "Allocated" });
    expect(update.status).toBe(200);
    expect((await request(app).get(path).set(auth(staff.token))).body.config.print_title).toBe("Allocated");
    expect((await PrintConfiguration.findOne({ cmp_id: first._id, voucher_type: "sale_order" })).config.print_title).toBe("Allocated");
    expect((await request(app).patch(`/api/print-config/${second._id}/sale_order`).set(auth(staff.token)).send({ print_title: "Blocked" })).status).toBe(403);
    await UserCompanyConfig.deleteOne({ userId: staff.user._id, companyId: first._id });
    expect((await request(app).get(path).set(auth(staff.token))).status).toBe(403);
  });

  it("keeps pricing history inside allocated companies and staff-created transactions", async () => {
    const admin = await createAdmin("16");
    const foreignAdmin = await createAdmin("17");
    const staff = await createStaff(admin.user._id, "16");
    const first = await company(admin.user._id, "Price first");
    const second = await company(admin.user._id, "Price second");
    const foreign = await company(foreignAdmin.user._id, "Price foreign");
    const productId = new mongoose.Types.ObjectId();
    const partyId = new mongoose.Types.ObjectId();

    // Insert only the fields used by the historical price aggregation.
    await SaleOrder.collection.insertMany([
      { cmp_id: first._id, voucher_number: "PRICE-1", company_level_serial_number: 1, created_by: staff.user._id, status: "open", party_id: partyId, items: [{ item_id: productId, rate: 50 }] },
      { cmp_id: first._id, voucher_number: "PRICE-2", company_level_serial_number: 2, created_by: admin.user._id, status: "open", party_id: partyId, items: [{ item_id: productId, rate: 60 }] },
      { cmp_id: second._id, voucher_number: "PRICE-3", company_level_serial_number: 1, created_by: admin.user._id, status: "open", party_id: partyId, items: [{ item_id: productId, rate: 70 }] },
      { cmp_id: foreign._id, voucher_number: "PRICE-4", company_level_serial_number: 1, created_by: foreignAdmin.user._id, status: "open", party_id: partyId, items: [{ item_id: productId, rate: 90 }] },
    ]);

    const globalPrice = (token) => request(app).get("/api/pricing/lsp/global").query({ productId: String(productId) }).set(auth(token));
    const partyPrice = (token) => request(app).get("/api/pricing/lsp").query({ productId: String(productId), partyId: String(partyId) }).set(auth(token));
    expect((await globalPrice(admin.token)).body.price).toBe(70);
    expect((await globalPrice(staff.token)).body.price).toBeNull();
    await UserCompanyConfig.create({ userId: staff.user._id, companyId: first._id });
    expect((await globalPrice(staff.token)).body.price).toBe(50);
    expect((await partyPrice(staff.token)).body.price).toBe(50);
    await UserCompanyConfig.deleteOne({ userId: staff.user._id, companyId: first._id });
    expect((await globalPrice(staff.token)).body.price).toBeNull();
    expect((await partyPrice(staff.token)).body.price).toBeNull();
  });
});
